import type { LucideIcon } from 'lucide-react';
import {
  Home,
  Sparkles,
  MessageCircle,
  GraduationCap,
  BookOpen,
} from 'lucide-react';

export type DockItem = {
  id: string;
  tab: string;
  icon: LucideIcon;
  labelZh: string;
  labelEn: string;
  labelAr: string;
  group?: string;
};

// Unified 4 core pillars matching HomeBottomNav exactly (ONE AI · 通讯 · 语言中心 · 图书馆)
export const CORE_PILLAR_NAV: DockItem[] = [
  { id: 'aihub', tab: 'aihub', icon: Sparkles, labelZh: 'ONE AI', labelEn: 'ONE AI', labelAr: 'الذكاء', group: 'core' },
  { id: 'messages', tab: 'chat', icon: MessageCircle, labelZh: '通讯', labelEn: 'Connect', labelAr: 'التواصل', group: 'core' },
  { id: 'learning', tab: 'arabic-learning', icon: GraduationCap, labelZh: '语言中心', labelEn: 'Language', labelAr: 'اللغات', group: 'core' },
  { id: 'library', tab: 'library', icon: BookOpen, labelZh: '图书馆', labelEn: 'Library', labelAr: 'المكتبة', group: 'core' },
];

// Mobile subpage dock: Home + the exact same 4 core pillars
export const DOCK_ITEMS: DockItem[] = [
  { id: 'home', tab: 'globe', icon: Home, labelZh: '主页', labelEn: 'Home', labelAr: 'الرئيسية', group: 'core' },
  ...CORE_PILLAR_NAV,
];

export const MORE_ITEMS: DockItem[] = [];

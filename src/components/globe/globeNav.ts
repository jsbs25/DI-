import type { LucideIcon } from 'lucide-react';
import {
  Home,
  BookOpen,
  Music2,
  GraduationCap,
  Sparkles,
  Phone,
} from 'lucide-react';

export type DockItem = { id: string; tab: string; icon: LucideIcon; labelZh: string; labelEn: string; group?: string };

// Unified streamlined navigation: Home + five core portals
export const DOCK_ITEMS: DockItem[] = [
  { id: 'home', tab: 'globe', icon: Home, labelZh: '首页', labelEn: 'Home', group: 'core' },
  { id: 'library', tab: 'library', icon: BookOpen, labelZh: '图书馆', labelEn: 'Library', group: 'core' },
  { id: 'music', tab: 'venus', icon: Music2, labelZh: '音乐馆', labelEn: 'Music', group: 'core' },
  { id: 'learning', tab: 'arabic-learning', icon: GraduationCap, labelZh: '语言中心', labelEn: 'Language', group: 'core' },
  { id: 'aihub', tab: 'aihub', icon: Sparkles, labelZh: 'AI 中心', labelEn: 'ONE AI', group: 'core' },
  { id: 'messages', tab: 'chat', icon: Phone, labelZh: '通讯', labelEn: 'Messages', group: 'core' },
];

export const MORE_ITEMS: DockItem[] = [];

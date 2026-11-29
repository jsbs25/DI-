import React, { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { Search, Home, MessageSquare, BookOpen, GraduationCap, Music2, Clapperboard } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSearch: (q: string) => void;
  lang: Language;
  // 002 专属模块名（只改她看到的入口文字）
  wifeNames?: boolean;
};

const ITEMS = [
  { tab: 'globe', zh: 'EARTH ONE · 首页', en: 'EARTH ONE · Home', icon: Home },
  { tab: 'library', zh: '图书馆', en: 'Library', icon: BookOpen },
  { tab: 'arabic-learning', zh: '语言学习中心', en: 'Language Learning Center', icon: GraduationCap },
  { tab: 'chat', zh: '通讯中心', en: 'Communications Center', icon: MessageSquare },
  { tab: 'venus', zh: '音乐中心', en: 'Music Center', icon: Music2 },
  { tab: 'video', zh: '视频中心', en: 'Video Center', icon: Clapperboard },
];

export const CommandPalette: React.FC<Props> = ({ open, onOpenChange, onSelectTab, lang, wifeNames = false }) => {
  const [value, setValue] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  const filtered = useMemo(() => ITEMS, []);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-[#030916]/58" onClick={() => onOpenChange(false)} />
      <Command className="i2-scale-in relative w-full max-w-[540px] overflow-hidden rounded-[26px] border border-sky-900/15 dark:border-sky-300/22 bg-[#f4f9ff]/84 dark:bg-[#081326]/82 shadow-[0_24px_70px_rgba(2,8,23,0.48)] backdrop-blur-2xl" shouldFilter>
        <div className="flex items-center gap-3 border-b border-sky-900/12 dark:border-sky-300/14 px-4 py-3.5">
          <span className="dark:hidden shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="light" />
          </span>
          <span className="hidden dark:inline-flex shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="dark" />
          </span>
          <Search className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
          <Command.Input
            autoFocus
            value={value}
            onValueChange={setValue}
            placeholder={lang === 'zh' ? '快速切换图书馆、语言学习中心、通讯中心或音乐中心…' : 'Jump to Library, Language Center, Communications, or Music…'}
            className="flex-1 bg-transparent text-[14px] text-slate-900 dark:text-sky-50 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center rounded-md border border-sky-900/15 dark:border-sky-300/20 bg-white/60 dark:bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">ESC</kbd>
        </div>
        <Command.List className="max-h-[52vh] overflow-y-auto p-2.5">
          <Command.Empty className="px-3 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {lang === 'zh' ? '无匹配入口' : 'No matching destination'}
          </Command.Empty>
          <Command.Group heading={lang === 'zh' ? '核心入口' : 'Core Portals'} className="mt-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-slate-500 dark:[&_[cmdk-group-heading]]:text-sky-300/70">
            {filtered.map(item => {
              const Icon = item.icon;
              const wifeZh: Record<string, string> = { library: '晓晓的书库', 'arabic-learning': '晓晓的语言中心', chat: '晓晓的电话厅', venus: '晓晓的音乐馆', video: '晓晓的影视馆' };
              const label = lang === 'zh' ? (wifeNames && wifeZh[item.tab] ? wifeZh[item.tab] : item.zh) : item.en;
              return (
                <Command.Item
                  key={item.tab}
                  value={`${label} ${item.tab} ${item.en} ${item.zh}`}
                  onSelect={() => { onSelectTab(item.tab); onOpenChange(false); }}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-slate-800 dark:text-sky-50 aria-selected:bg-sky-500/14 dark:aria-selected:bg-sky-400/18 transition-colors"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/12 dark:bg-sky-400/12 border border-sky-400/20 text-sky-600 dark:text-sky-300"><Icon className="w-4 h-4" /></span>
                  <span className="truncate">{label}</span>
                </Command.Item>
              );
            })}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
};

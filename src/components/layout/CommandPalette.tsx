import React, { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { Search, Home, MessageSquare, BookOpen, GraduationCap, Music2, Clapperboard, Sparkles, Loader2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import {
  MediaQuickSuggestItem,
  MediaQuickSuggestList,
  MovieQuickActionInput,
  toMovieQuickActionInput,
  useMediaQuickSuggest,
} from '../search/MediaQuickSuggest.tsx';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSearch: (q: string) => void;
  onOpenMedia?: (action: MovieQuickActionInput) => void;
  lang: Language;
  // 002 专属模块名（只改她看到的入口文字）
  wifeNames?: boolean;
};

const ITEMS = [
  { tab: 'globe', zh: 'ONE 独一 · 首页', en: 'ONE · Home', icon: Home },
  { tab: 'library', zh: '图书馆', en: 'Library', icon: BookOpen },
  { tab: 'arabic-learning', zh: '语言学习中心', en: 'Language Learning Center', icon: GraduationCap },
  { tab: 'chat', zh: '通讯中心', en: 'Communications Center', icon: MessageSquare },
  { tab: 'venus', zh: '音乐中心', en: 'Music Center', icon: Music2 },
  { tab: 'video', zh: '视频中心', en: 'Video Center', icon: Clapperboard },
];

export const CommandPalette: React.FC<Props> = ({ open, onOpenChange, onSelectTab, onOpenMedia, lang, wifeNames = false }) => {
  const [value, setValue] = useState('');
  const { items: quickItems, loading: quickLoading, active: quickActive } = useMediaQuickSuggest(value, lang, open);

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

  const handleSelectQuickSuggest = (item: MediaQuickSuggestItem) => {
    const action = toMovieQuickActionInput(item);
    onOpenChange(false);
    setValue('');
    if (action && onOpenMedia) {
      onOpenMedia(action);
      return;
    }
    onSelectTab('video');
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-[rgba(33,29,23,0.38)]" onClick={() => onOpenChange(false)} />
      <Command className="i2-glass-strong i2-scale-in relative w-full max-w-[540px] overflow-hidden rounded-[26px] border text-[var(--i2-text)]" shouldFilter>
        <div className="flex items-center gap-3 border-b border-[var(--i2-separator)] px-4 py-3.5">
          <span className="dark:hidden shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="light" />
          </span>
          <span className="hidden dark:inline-flex shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="dark" />
          </span>
          <Search className="w-4 h-4 text-[var(--i2-brand)] shrink-0" />
          <Command.Input
            autoFocus
            value={value}
            onValueChange={setValue}
            placeholder={lang === 'zh' ? '输入影视片名（>3字实时直达）或快速切换入口…' : 'Search movies/TV (>3 chars) or jump to a portal…'}
            className="flex-1 bg-transparent text-[14px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center rounded-md border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--i2-text-secondary)]">ESC</kbd>
        </div>
        {quickActive && (
          <div className="border-b border-[var(--i2-separator)] bg-[var(--i2-surface)]">
            <div className="flex items-center justify-between border-b border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-3.5 py-2 text-[11px] font-medium text-[var(--i2-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                <span>{lang === 'zh' ? 'TMDB 实时匹配（前 3 条）' : 'TMDB Live Matches (Top 3)'}</span>
              </span>
              {quickLoading && <Loader2 className="h-3 w-3 animate-spin text-[var(--i2-brand)]" />}
            </div>
            <MediaQuickSuggestList
              items={quickItems}
              loading={quickLoading}
              lang={lang}
              onSelect={handleSelectQuickSuggest}
            />
          </div>
        )}
        <Command.List className="max-h-[52vh] overflow-y-auto overscroll-contain p-2.5">
          {!quickActive && (
            <Command.Empty className="px-3 py-8 text-center text-sm text-[var(--i2-text-tertiary)]">
              {lang === 'zh' ? '无匹配入口' : 'No matching destination'}
            </Command.Empty>
          )}
          <Command.Group heading={lang === 'zh' ? '核心入口' : 'Core Portals'} className="mt-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--i2-text-tertiary)]">
            {filtered.map(item => {
              const Icon = item.icon;
              const wifeZh: Record<string, string> = { library: '晓晓的书库', 'arabic-learning': '晓晓的语言中心', chat: '晓晓的电话厅', venus: '晓晓的音乐馆', video: '晓晓的影视馆' };
              const label = lang === 'zh' ? (wifeNames && wifeZh[item.tab] ? wifeZh[item.tab] : item.zh) : item.en;
              return (
                <Command.Item
                  key={item.tab}
                  value={`${label} ${item.tab} ${item.en} ${item.zh}`}
                  onSelect={() => { onSelectTab(item.tab); onOpenChange(false); }}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--i2-brand-soft)] border border-[var(--i2-border)] text-[var(--i2-brand)]"><Icon className="w-4 h-4" /></span>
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


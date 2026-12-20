import React, { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import { Search, Sparkles, Loader2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import {
  MediaQuickSuggestItem,
  MediaQuickSuggestList,
  MovieQuickActionInput,
  toMovieQuickActionInput,
  useMediaQuickSuggest,
} from '../search/MediaQuickSuggest.tsx';
import { ACCOUNT_NAV, NAV_GROUPS, isNavItemVisible, navLabel } from './navConfig.ts';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSearch: (q: string) => void;
  onOpenMedia?: (action: MovieQuickActionInput) => void;
  lang: Language;
  wifeNames?: boolean;
  hideCommunication?: boolean;
  hideBrowser?: boolean;
};

export const CommandPalette: React.FC<Props> = ({
  open,
  onOpenChange,
  onSelectTab,
  onOpenMedia,
  lang,
  wifeNames = false,
  hideCommunication = false,
  hideBrowser = false,
}) => {
  const [value, setValue] = useState('');
  const { items: quickItems, loading: quickLoading, active: quickActive } = useMediaQuickSuggest(value, lang, false);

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

  if (!open) return null;

  const handleSelectQuickSuggest = (item: MediaQuickSuggestItem) => {
    const action = toMovieQuickActionInput(item);
    onOpenChange(false);
    setValue('');
    if (action && onOpenMedia) {
      onOpenMedia(action);
      return;
    }
    onSelectTab('globe');
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-[rgba(33,29,23,0.38)]" onClick={() => onOpenChange(false)} />
      <Command className="i2-glass-strong i2-scale-in relative w-full max-w-[540px] overflow-hidden rounded-[24px] border border-[var(--i2-border)] text-[var(--i2-text)]" shouldFilter>
        <div className="flex items-center gap-3 border-b border-[var(--i2-separator)] px-4 py-3.5">
          <span className="dark:hidden shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="light" />
          </span>
          <span className="hidden dark:inline-flex shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="dark" />
          </span>
          <Search className="w-4 h-4 text-[var(--i2-seal,var(--i2-brand))] shrink-0" />
          <Command.Input
            autoFocus
            value={value}
            onValueChange={setValue}
            placeholder={lang === 'zh' ? '搜索全部工作台入口（AI / 翻译 / 书库 / 语言…）' : 'Jump to any space (AI / Translate / Library…)'}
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
            <MediaQuickSuggestList items={quickItems} loading={quickLoading} lang={lang} onSelect={handleSelectQuickSuggest} />
          </div>
        )}

        <Command.List className="max-h-[54vh] overflow-y-auto overscroll-contain p-2.5 space-y-1">
          {!quickActive && (
            <Command.Empty className="px-3 py-8 text-center text-sm text-[var(--i2-text-tertiary)]">
              {lang === 'zh' ? '无匹配入口' : 'No matching destination'}
            </Command.Empty>
          )}
          {NAV_GROUPS.map((group) => {
            const items = group.items.filter((i) => isNavItemVisible(i, { hideCommunication, hideBrowser }));
            if (items.length === 0) return null;
            return (
              <Command.Group
                key={group.id}
                heading={navLabel(group, lang)}
                className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-[var(--i2-text-tertiary)]"
              >
                {items.map((item) => {
                  const Icon = item.icon;
                  const wifeZh: Record<string, string> = { library: '图书馆', 'arabic-learning': '语言中心', chat: '通讯中心' };
                  const label = lang === 'zh' && wifeNames && wifeZh[item.tab] ? wifeZh[item.tab] : navLabel(item, lang);
                  return (
                    <Command.Item
                      key={item.tab}
                      value={`${label} ${item.tab} ${item.label.en} ${item.label.zh} ${item.label.ar}`}
                      onSelect={() => {
                        onSelectTab(item.tab);
                        onOpenChange(false);
                      }}
                      className="flex min-h-[42px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-fill-secondary)] transition-colors"
                    >
                      <Icon className="w-4 h-4 text-[var(--i2-text-secondary)] shrink-0" />
                      <span className="truncate">{label}</span>
                    </Command.Item>
                  );
                })}
              </Command.Group>
            );
          })}
          <Command.Group
            heading={lang === 'ar' ? 'الحساب' : lang === 'en' ? 'Account' : '账号与设置'}
            className="pt-1 border-t border-[var(--i2-separator)] [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-[var(--i2-text-tertiary)]"
          >
            {ACCOUNT_NAV.map((item) => {
              const Icon = item.icon;
              const label = navLabel(item, lang);
              return (
                <Command.Item
                  key={item.tab}
                  value={`${label} ${item.tab} ${item.label.en} ${item.label.zh} ${item.label.ar}`}
                  onSelect={() => {
                    onSelectTab(item.tab);
                    onOpenChange(false);
                  }}
                  className="flex min-h-[42px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-fill-secondary)] transition-colors"
                >
                  <Icon className="w-4 h-4 text-[var(--i2-text-secondary)] shrink-0" />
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

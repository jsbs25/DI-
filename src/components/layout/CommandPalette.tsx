import React, { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import {
  Search,
  Home,
  MessageSquare,
  BookOpen,
  GraduationCap,
  Sparkles,
  Cpu,
  Languages,
  Compass,
  PlayCircle,
  CheckSquare,
  FileText,
  Loader2,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';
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
  onOpenBook?: (bookId: string) => void;
  onOpenMedia?: (action: MovieQuickActionInput) => void;
  lang: Language;
  wifeNames?: boolean;
  hideCommunication?: boolean;
};

interface UnifiedSearchHit {
  id: string;
  kind: 'book' | 'vocab' | 'research' | 'task' | 'note' | 'translation' | 'message';
  title: string;
  subtitle?: string;
  targetTab: string;
  bookId?: string;
}

const ITEMS = [
  { tab: 'globe', zh: 'ONE 独一 · 个人主页', en: 'ONE · Personal OS Home', ar: 'الرئيسية ONE', icon: Home },
  { tab: 'aihub', zh: 'ONE AI 智能中心', en: 'ONE AI Center', ar: 'مركز الذكاء ONE AI', icon: Sparkles },
  { tab: 'interpreter', zh: '流式实时翻译', en: 'Live Streaming Translation', ar: 'الترجمة الفورية', icon: Languages },
  { tab: 'arabic-learning', zh: '语言学习中心', en: 'Language Learning Center', ar: 'مركز اللغات', icon: GraduationCap },
  { tab: 'library', zh: '图书馆与知识库', en: 'Library & Knowledge Graph', ar: 'المكتبة', icon: BookOpen },
  { tab: 'research', zh: '研究中心（网页检索与报告）', en: 'Research Studio', ar: 'مركز البحث', icon: Compass },
  { tab: 'media', zh: '媒体空间（音乐与影音）', en: 'Media Space', ar: 'الوسائط', icon: PlayCircle },
  { tab: 'chat', zh: '通讯中心', en: 'Communications Center', ar: 'مركز التواصل', icon: MessageSquare },
];

export const CommandPalette: React.FC<Props> = ({
  open,
  onOpenChange,
  onSelectTab,
  onOpenBook,
  onOpenMedia,
  lang,
  wifeNames = false,
  hideCommunication = false,
}) => {
  const [value, setValue] = useState('');
  const [unifiedHits, setUnifiedHits] = useState<UnifiedSearchHit[]>([]);
  const [unifiedLoading, setUnifiedLoading] = useState(false);
  const [unifiedElapsedMs, setUnifiedElapsedMs] = useState<number | null>(null);
  const { items: quickItems, loading: quickLoading, active: quickActive } = useMediaQuickSuggest(value, lang, false);
  const visibleItems = hideCommunication ? ITEMS.filter((item) => item.tab !== 'chat') : ITEMS;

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

  useEffect(() => {
    if (!open) return;
    const q = value.trim();
    if (q.length < 1) {
      setUnifiedHits([]);
      setUnifiedElapsedMs(null);
      setUnifiedLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setUnifiedLoading(true);
      try {
        const res = await fetch(apiUrl(`/api/unified/search?q=${encodeURIComponent(q)}&limit=12`), {
          credentials: 'include',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) {
          setUnifiedHits(Array.isArray(data?.hits) ? data.hits : []);
          setUnifiedElapsedMs(typeof data?.elapsedMs === 'number' ? data.elapsedMs : null);
        }
      } catch {
        if (!cancelled) {
          setUnifiedHits([]);
          setUnifiedElapsedMs(null);
        }
      } finally {
        if (!cancelled) setUnifiedLoading(false);
      }
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, value]);

  const filtered = useMemo(() => visibleItems, [visibleItems]);
  if (!open) return null;

  const handleSelectQuickSuggest = (item: MediaQuickSuggestItem) => {
    const action = toMovieQuickActionInput(item);
    onOpenChange(false);
    setValue('');
    if (action && onOpenMedia) {
      onOpenMedia(action);
      return;
    }
    onSelectTab('media');
  };

  const handleSelectUnifiedHit = (hit: UnifiedSearchHit) => {
    onOpenChange(false);
    setValue('');
    if (hit.kind === 'book' && hit.bookId && onOpenBook) {
      onOpenBook(hit.bookId);
      return;
    }
    onSelectTab(hit.targetTab || 'globe');
  };

  const kindLabel = (kind: UnifiedSearchHit['kind']) => {
    const map: Record<UnifiedSearchHit['kind'], { zh: string; en: string; ar: string }> = {
      book: { zh: '书库', en: 'Book', ar: 'كتاب' },
      vocab: { zh: '生词', en: 'Vocab', ar: 'مفردات' },
      research: { zh: '研究', en: 'Research', ar: 'بحث' },
      task: { zh: '任务', en: 'Task', ar: 'مهمة' },
      note: { zh: '批注', en: 'Note', ar: 'ملاحظة' },
      translation: { zh: '翻译', en: 'Translation', ar: 'ترجمة' },
      message: { zh: '消息', en: 'Message', ar: 'رسالة' },
    };
    const entry = map[kind];
    if (lang === 'ar') return entry.ar;
    if (lang === 'en') return entry.en;
    return entry.zh;
  };

  const kindIcon = (kind: UnifiedSearchHit['kind']) => {
    if (kind === 'book') return BookOpen;
    if (kind === 'vocab') return GraduationCap;
    if (kind === 'research') return Compass;
    if (kind === 'task') return CheckSquare;
    if (kind === 'translation') return Languages;
    if (kind === 'message') return MessageSquare;
    return FileText;
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-[rgba(33,29,23,0.38)]" onClick={() => onOpenChange(false)} />
      <Command className="qi-card i2-glass-strong i2-scale-in relative w-full max-w-[560px] overflow-hidden rounded-xl border text-[var(--i2-text)]" shouldFilter>
        <div className="flex items-center gap-3 border-b border-[var(--i2-separator)] px-4 py-3.5">
          <span className="dark:hidden shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={24} surface="light" />
          </span>
          <span className="hidden dark:inline-flex shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={24} surface="dark" />
          </span>
          <Search className="w-4 h-4 text-[var(--i2-brand)] shrink-0" />
          <Command.Input
            autoFocus
            value={value}
            onValueChange={setValue}
            placeholder={
              lang === 'ar'
                ? 'ابحث في الكتب، المفردات، الأبحاث، المهام أو انتقل إلى وحدة…'
                : lang === 'en'
                  ? 'Search books, vocabulary, research, tasks, or jump to a space…'
                  : '搜索书库、生词、研究报告、任务或快速直达八大空间…'
            }
            className="flex-1 bg-transparent text-[14px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
          />
          {unifiedLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)] shrink-0" />}
          <kbd className="hidden sm:inline-flex items-center rounded border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--i2-text-secondary)]">
            ESC
          </kbd>
        </div>

        {unifiedHits.length > 0 && (
          <div className="border-b border-[var(--i2-separator)]">
            <div className="flex items-center justify-between px-4 py-2 text-[11px] text-[var(--i2-text-secondary)]">
              <span>{lang === 'ar' ? 'نتائج البحث الموحد' : lang === 'en' ? 'Unified Search Results' : '全站智能检索结果'}</span>
              {unifiedElapsedMs !== null && (
                <span className="font-mono qi-tabular text-[10px] text-[var(--i2-text-tertiary)]">
                  {unifiedHits.length} · {unifiedElapsedMs}ms
                </span>
              )}
            </div>
            <div className="max-h-[30vh] overflow-y-auto px-2 pb-2 space-y-0.5">
              {unifiedHits.map((hit) => {
                const Icon = kindIcon(hit.kind);
                return (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onClick={() => handleSelectUnifiedHit(hit)}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] transition-colors cursor-pointer"
                  >
                    <Icon className="h-4 w-4 text-[var(--i2-brand)] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{hit.title}</div>
                      {hit.subtitle && (
                        <div className="truncate text-[11px] text-[var(--i2-text-secondary)]">{hit.subtitle}</div>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] text-[var(--i2-text-tertiary)]">
                      {kindLabel(hit.kind)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {quickActive && (
          <div className="border-b border-[var(--i2-separator)] bg-[var(--i2-surface)]">
            <div className="flex items-center justify-between border-b border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-3.5 py-2 text-[11px] font-medium text-[var(--i2-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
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

        <Command.List className="max-h-[44vh] overflow-y-auto overscroll-contain p-2.5">
          {!quickActive && unifiedHits.length === 0 && (
            <Command.Empty className="px-3 py-6 text-center text-sm text-[var(--i2-text-tertiary)]">
              {lang === 'ar' ? 'لا توجد نتائج مطابقة' : lang === 'zh' ? '无匹配入口' : 'No matching destination'}
            </Command.Empty>
          )}
          <Command.Group
            heading={lang === 'ar' ? 'مساحات ONE' : lang === 'zh' ? 'ONE 生态空间' : 'ONE Ecosystem Spaces'}
            className="mt-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--i2-text-tertiary)]"
          >
            {filtered.map((item) => {
              const Icon = item.icon;
              const wifeZh: Record<string, string> = {
                library: '书库',
                'arabic-learning': '语言学习中心',
                chat: '通讯中心',
                media: '媒体空间',
              };
              const label =
                lang === 'ar'
                  ? item.ar
                  : lang === 'zh'
                    ? (wifeNames && wifeZh[item.tab] ? wifeZh[item.tab] : item.zh)
                    : item.en;
              return (
                <Command.Item
                  key={item.tab}
                  value={`${label} ${item.tab} ${item.en} ${item.zh} ${item.ar}`}
                  onSelect={() => {
                    onSelectTab(item.tab);
                    onOpenChange(false);
                  }}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]">
                    <Icon className="w-4 h-4" />
                  </span>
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

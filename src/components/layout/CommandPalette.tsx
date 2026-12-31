import React, { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import {
  Search,
  Home,
  MessageSquare,
  BookOpen,
  GraduationCap,
  Cpu,
  Languages,
  Compass,
  CheckSquare,
  FileText,
  Loader2,
  ArrowUpRight,
  CalendarCheck2,
  Globe2,
  Layers,
  Mic,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSearch: (q: string) => void;
  onOpenBook?: (bookId: string) => void;
  onOpenPersonalOs?: () => void;
  onSelectLang?: (lang: Language) => void;
  onAskAi?: (prompt: string) => void;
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
  { tab: 'globe', zh: 'ONE 首页', en: 'ONE Home', ar: 'الرئيسية ONE', icon: Home },
  { tab: 'aihub', zh: 'AI 中心', en: 'AI Center', ar: 'مركز الذكاء ONE AI', icon: Cpu },
  { tab: 'interpreter', zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية', icon: Languages },
  { tab: 'arabic-learning', zh: '语言中心', en: 'Language Center', ar: 'مركز اللغات', icon: GraduationCap },
  { tab: 'library', zh: '数字图书馆', en: 'Digital Library', ar: 'المكتبة الرقمية', icon: BookOpen },
  { tab: 'one-web', zh: '真浏览器 · Google & GitHub', en: 'True Browser · Google & GitHub', ar: 'المتصفح', icon: Globe2 },
  { tab: 'chat', zh: '通讯中心', en: 'Messages', ar: 'مركز التواصل', icon: MessageSquare },
];

function normalizeSearchHits(data: any): UnifiedSearchHit[] {
  const rawList: any[] = Array.isArray(data?.results)
    ? data.results
    : Array.isArray(data?.hits)
      ? data.hits
      : [];
  return rawList
    .filter((item) => item && typeof item === 'object')
    .map((item): UnifiedSearchHit => {
      const rawType = String(item.type || item.kind || 'note');
      const kind: UnifiedSearchHit['kind'] =
        rawType === 'book'
          ? 'book'
          : rawType === 'vocab'
            ? 'vocab'
            : rawType === 'research'
              ? 'research'
              : rawType === 'task' || rawType === 'reminder' || rawType === 'event'
                ? 'task'
                : rawType === 'translation'
                  ? 'translation'
                  : rawType === 'message'
                    ? 'message'
                    : 'note';
      const rawModule = String(item.module || item.targetTab || 'globe');
      const targetTab =
        rawModule === 'personal-os'
          ? 'personal-os'
          : rawModule === 'research' || rawModule === 'media'
            ? 'globe'
            : rawModule;
      return {
        id: String(item.id || `${kind}-${Math.random().toString(36).slice(2, 7)}`),
        kind,
        title: String(item.title || item.word || 'Untitled'),
        subtitle: item.subtitle || item.snippet || undefined,
        targetTab,
        bookId: item.bookId || (kind === 'book' ? item.targetId || item.id : undefined),
      };
    });
}

export const CommandPalette: React.FC<Props> = ({
  open,
  onOpenChange,
  onSelectTab,
  onSearch,
  onOpenBook,
  onOpenPersonalOs,
  onSelectLang,
  onAskAi,
  lang,
  wifeNames = false,
  hideCommunication = false,
}) => {
  const [value, setValue] = useState('');
  const [unifiedHits, setUnifiedHits] = useState<UnifiedSearchHit[]>([]);
  const [unifiedLoading, setUnifiedLoading] = useState(false);
  const [unifiedElapsedMs, setUnifiedElapsedMs] = useState<number | null>(null);
  const visibleItems = hideCommunication ? ITEMS.filter((item) => item.tab !== 'chat') : ITEMS;

  // Cmd/Ctrl+K toggling is owned centrally in App.tsx to prevent double-toggle races.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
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
          setUnifiedHits(normalizeSearchHits(data));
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
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, value]);

  const filtered = useMemo(() => visibleItems, [visibleItems]);
  if (!open) return null;

  const trimmedQuery = value.trim();

  const handleSelectUnifiedHit = (hit: UnifiedSearchHit) => {
    onOpenChange(false);
    setValue('');
    if (hit.kind === 'book' && hit.bookId && onOpenBook) {
      onOpenBook(hit.bookId);
      return;
    }
    if (hit.targetTab === 'personal-os' && onOpenPersonalOs) {
      onOpenPersonalOs();
      return;
    }
    onSelectTab(hit.targetTab || 'globe');
  };

  const triggerAskAi = (prompt: string) => {
    const clean = prompt.trim();
    onOpenChange(false);
    setValue('');
    if (clean) {
      onSearch(clean);
      if (onAskAi) {
        onAskAi(clean);
        return;
      }
      onSelectTab('aihub');
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('one:ai:quick-prompt', { detail: { prompt: clean } }));
      }, 120);
    } else {
      onSelectTab('aihub');
    }
  };

  const kindLabel = (kind: UnifiedSearchHit['kind']) => {
    const map: Record<UnifiedSearchHit['kind'], { zh: string; en: string; ar: string }> = {
      book: { zh: '书库', en: 'Book', ar: 'كتاب' },
      vocab: { zh: '生词', en: 'Vocab', ar: 'مفردات' },
      research: { zh: '研究', en: 'Research', ar: 'بحث' },
      task: { zh: '日程', en: 'Task', ar: 'مهمة' },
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
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="fixed inset-0 z-[80] flex items-start justify-center pt-[9vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-black/45 backdrop-blur-[10px]" onClick={() => onOpenChange(false)} />
      <Command className="liquid-glass-panel relative w-full max-w-[620px] overflow-hidden rounded-[26px] text-[var(--ink-primary)]" shouldFilter>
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
                ? 'ابحث في الكتب والمفردات، أو اسأل ONE AI مباشرة…'
                : lang === 'en'
                  ? 'Search books, vocab, tasks, or ask ONE AI directly…'
                  : '搜索书库、生词、日程，或直接向 ONE AI 提问…'
            }
            className="flex-1 bg-transparent text-[14px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
          />
          {unifiedLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)] shrink-0" />}
          <kbd className="hidden sm:inline-flex items-center rounded border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--i2-text-secondary)]">
            ESC
          </kbd>
        </div>

        {trimmedQuery.length > 0 && (
          <div className="border-b border-[var(--i2-separator)] bg-[var(--bg-console)]/70 px-2.5 py-2">
            <button
              type="button"
              onClick={() => triggerAskAi(trimmedQuery)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px] text-[var(--ink-primary)] hover:bg-[var(--i2-fill)] transition-colors cursor-pointer"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] shrink-0">
                <ArrowUpRight className="w-4 h-4" />
              </span>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">
                  {lang === 'ar' ? 'اسأل ONE AI: ' : lang === 'en' ? 'Ask ONE AI: ' : '直接问 ONE AI：'}
                </span>
                <span className="text-[var(--ink-stone)]">“{trimmedQuery}”</span>
              </span>
              <kbd className="hidden sm:inline-flex rounded border border-[var(--hairline-strong)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-archive)]">
                AI 中心
              </kbd>
            </button>
          </div>
        )}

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
            <div className="max-h-[28vh] overflow-y-auto px-2 pb-2 space-y-0.5">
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
                    <span className="shrink-0 rounded-full bg-[#141413]/[0.05] px-2 py-0.5 text-[10.5px] text-[var(--ink-stone)]">
                      {kindLabel(hit.kind)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <Command.List className="max-h-[44vh] overflow-y-auto overscroll-contain p-2.5">
          {unifiedHits.length === 0 && trimmedQuery.length === 0 && (
            <Command.Empty className="px-3 py-6 text-center text-sm text-[var(--ink-archive)]">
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
                    setValue('');
                  }}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="truncate">{label}</span>
                </Command.Item>
              );
            })}
          </Command.Group>

          <Command.Group
            heading={lang === 'ar' ? 'إجراءات سريعة' : lang === 'zh' ? '快捷指令' : 'Quick Actions'}
            className="mt-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--i2-text-tertiary)]"
          >
            <Command.Item
              value="flashcards srs review 复习 闪卡 词卡 مراجعة"
              onSelect={() => {
                onSelectTab('arabic-learning');
                onOpenChange(false);
                setValue('');
                window.setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('one:language-intent', { detail: { tab: 'flashcards' } }));
                }, 80);
              }}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#141413]/[0.05] text-[var(--ink-primary)]">
                <Layers className="w-4 h-4" />
              </span>
              <span className="truncate">
                {lang === 'ar' ? 'مراجعة بطاقات FSRS اليوم' : lang === 'en' ? 'Review Due FSRS Flashcards' : '立即复习 FSRS 记忆闪卡'}
              </span>
            </Command.Item>

            <Command.Item
              value="live translate interpreter mic 同声传译 实时翻译 麦克风 ترجمة"
              onSelect={() => {
                onSelectTab('interpreter');
                onOpenChange(false);
                setValue('');
              }}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#141413]/[0.05] text-[var(--ink-primary)]">
                <Mic className="w-4 h-4" />
              </span>
              <span className="truncate">
                {lang === 'ar' ? 'فتح استوديو الترجمة الفورية' : lang === 'en' ? 'Open Live Translation Studio' : '进入实时同声传译工作台'}
              </span>
            </Command.Item>

            {onOpenPersonalOs && (
              <Command.Item
                value="schedule calendar tasks personal os 日程 任务 待办 个人日程 جدول"
                onSelect={() => {
                  onOpenPersonalOs();
                  onOpenChange(false);
                  setValue('');
                }}
                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#141413]/[0.05] text-[var(--ink-primary)]">
                  <CalendarCheck2 className="w-4 h-4" />
                </span>
                <span className="truncate">
                  {lang === 'ar' ? 'فتح الجدول والمهام' : lang === 'en' ? 'Open Schedule & Tasks' : '打开日程与个人任务板'}
                </span>
              </Command.Item>
            )}

            {onSelectLang && (
              <Command.Item
                value="switch language 切换语言 中文 english arabic العربية"
                onSelect={() => {
                  const next: Language = lang === 'zh' ? 'en' : lang === 'en' ? 'ar' : 'zh';
                  onSelectLang(next);
                  onOpenChange(false);
                  setValue('');
                }}
                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--i2-text)] aria-selected:bg-[var(--i2-brand-soft)] transition-colors"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#141413]/[0.05] text-[var(--ink-primary)]">
                  <Globe2 className="w-4 h-4" />
                </span>
                <span className="truncate">
                  {lang === 'ar' ? 'تبديل لغة الواجهة (AR → ZH)' : lang === 'en' ? 'Cycle Interface Language (EN → AR)' : '切换界面语言（中文 → English）'}
                </span>
              </Command.Item>
            )}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
};

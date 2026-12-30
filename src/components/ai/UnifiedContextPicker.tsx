import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Check,
  Globe,
  Languages,
  Layers,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';
import {
  fetchUnifiedContext,
  getCapturedVocabBuffer,
  type CapturedVocabEntry,
  type UnifiedContextSnapshot,
  type UnifiedSearchResultItem,
} from '../../core/unifiedCore.ts';

export type UnifiedContextSource = 'library' | 'vocab' | 'translation' | 'schedule' | 'workspace';

export interface UnifiedContextChip {
  id: string;
  source: UnifiedContextSource;
  title: string;
  subtitle?: string;
  contextText: string;
}

export function buildUnifiedContextPromptPrefix(chips: UnifiedContextChip[]): string {
  if (!chips || chips.length === 0) return '';
  const blocks = chips.map((chip, idx) => {
    const tag =
      chip.source === 'library'
        ? '@Library'
        : chip.source === 'vocab'
          ? '@Language'
          : chip.source === 'translation'
            ? '@Translation'
            : chip.source === 'schedule'
              ? '@Schedule'
              : '@Workspace';
    return `[${idx + 1}] ${tag} — ${chip.title}${chip.subtitle ? ` (${chip.subtitle})` : ''}\n${chip.contextText}`;
  });
  return `<unified_context>\n${blocks.join('\n\n')}\n</unified_context>\n\n`;
}

export function getContextSourceLabel(source: UnifiedContextSource, isZh: boolean): string {
  switch (source) {
    case 'library':
      return isZh ? '@书库' : '@Library';
    case 'vocab':
      return isZh ? '@生词' : '@Language';
    case 'translation':
      return isZh ? '@翻译' : '@Translation';
    case 'schedule':
      return isZh ? '@日程' : '@Schedule';
    default:
      return isZh ? '@全站' : '@Workspace';
  }
}

interface UnifiedContextPickerProps {
  lang: Language;
  open: boolean;
  initialQuery?: string;
  attachedIds: Set<string>;
  onToggleChip: (chip: UnifiedContextChip) => void;
  onClose: () => void;
}

type FilterTab = 'all' | 'library' | 'vocab' | 'workspace';

export const UnifiedContextPicker: React.FC<UnifiedContextPickerProps> = ({
  lang,
  open,
  initialQuery = '',
  attachedIds,
  onToggleChip,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<FilterTab>('all');
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [vocabItems, setVocabItems] = useState<CapturedVocabEntry[]>([]);
  const [workspaceCtx, setWorkspaceCtx] = useState<UnifiedContextSnapshot | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setVocabItems(getCapturedVocabBuffer());
    window.requestAnimationFrame(() => searchInputRef.current?.focus());

    let alive = true;
    setCtxLoading(true);
    fetchUnifiedContext()
      .then((snap) => {
        if (alive && snap) setWorkspaceCtx(snap);
      })
      .finally(() => {
        if (alive) setCtxLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [open, initialQuery]);

  // Live debounced search against /api/unified/search
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const qParam = trimmed || 'a';
        const res = await fetch(
          apiUrl(`/api/unified/search?q=${encodeURIComponent(qParam)}&limit=10`),
          { credentials: 'include', signal: controller.signal }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data?.results)) {
          setSearchResults(data.results as UnifiedSearchResultItem[]);
        }
      } catch {
        // Ignore aborts / offline search errors gracefully
      } finally {
        setSearching(false);
      }
    }, trimmed ? 180 : 40);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const workspaceSummaryChip = useMemo<UnifiedContextChip | null>(() => {
    if (!workspaceCtx) return null;
    const lines: string[] = [];
    const { counts, observatory, recentHistory } = workspaceCtx;
    lines.push(
      `Workspace Overview: ${counts.books} library books, ${counts.openTasks} open tasks, ${counts.activeReminders} reminders, ${counts.upcomingEvents} upcoming events, ${counts.researchReports} research reports.`
    );
    if (observatory?.library?.latestBook) {
      const b = observatory.library.latestBook;
      lines.push(`Latest book in Library: "${b.title}" by ${b.author} (${b.category}).`);
    }
    if (observatory?.language) {
      lines.push(`Language SRS Deck: ${observatory.language.totalCards} cards total, ${observatory.language.dueCards} due for review.`);
    }
    if (observatory?.translation?.latestTitle) {
      lines.push(`Latest Translation Session: "${observatory.translation.latestTitle}" (${observatory.translation.latestTimestamp || 'recent'}).`);
    }
    if (recentHistory && recentHistory.length > 0) {
      lines.push(
        `Recent Activity:\n${recentHistory
          .slice(0, 6)
          .map((h) => `- [${h.module}] ${h.action}: ${h.title}`)
          .join('\n')}`
      );
    }
    return {
      id: 'ctx_workspace_summary',
      source: 'workspace',
      title: isZh ? '全站工作区实时摘要' : 'Full Workspace Snapshot',
      subtitle: isZh
        ? `${counts.books} 本藏书 · ${counts.openTasks} 待办 · ${counts.upcomingEvents} 日程`
        : `${counts.books} books · ${counts.openTasks} tasks · ${counts.upcomingEvents} events`,
      contextText: lines.join('\n'),
    };
  }, [workspaceCtx, isZh]);

  const recentTranslationChip = useMemo<UnifiedContextChip | null>(() => {
    const trTitle = workspaceCtx?.observatory?.translation?.latestTitle;
    const trHistory = (workspaceCtx?.recentHistory || []).filter((h) => h.module === 'interpreter');
    if (!trTitle && trHistory.length === 0) return null;
    const text = [
      trTitle ? `Latest Translation Session: ${trTitle}` : '',
      ...trHistory.slice(0, 5).map((h) => `- ${h.action}: ${h.title} (${h.timestamp})`),
    ]
      .filter(Boolean)
      .join('\n');
    return {
      id: 'ctx_recent_translation',
      source: 'translation',
      title: trTitle || (isZh ? '近期翻译记录' : 'Recent Translation Sessions'),
      subtitle: isZh ? '同传与翻译中心' : 'Interpreter & Translation',
      contextText: text,
    };
  }, [workspaceCtx, isZh]);

  const recentVocabBundleChip = useMemo<UnifiedContextChip | null>(() => {
    if (vocabItems.length === 0) return null;
    const slice = vocabItems.slice(0, 15);
    return {
      id: 'ctx_vocab_bundle',
      source: 'vocab',
      title: isZh ? `近期生词本 (${slice.length} 词)` : `Recent Captured Vocab (${slice.length})`,
      subtitle: slice
        .slice(0, 4)
        .map((v) => v.word)
        .join(' · '),
      contextText: slice
        .map(
          (v) =>
            `- ${v.word}${v.meaning ? `: ${v.meaning}` : ''}${v.root ? ` [root: ${v.root}]` : ''}${v.dialect ? ` (${v.dialect})` : ''}`
        )
        .join('\n'),
    };
  }, [vocabItems, isZh]);

  const filteredVocab = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return vocabItems.slice(0, 8);
    return vocabItems
      .filter(
        (v) =>
          v.word.toLowerCase().includes(q) ||
          (v.meaning || '').toLowerCase().includes(q) ||
          (v.root || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [vocabItems, query]);

  const librarySearchChips = useMemo<UnifiedContextChip[]>(() => {
    return searchResults
      .filter((r) => {
        if (tab === 'library') return r.type === 'book' || r.type === 'annotation' || r.type === 'research';
        return true;
      })
      .map((r) => {
        const source: UnifiedContextSource =
          r.type === 'book' || r.type === 'annotation' || r.type === 'research'
            ? 'library'
            : r.type === 'vocab'
              ? 'vocab'
              : r.type === 'task' || r.type === 'reminder' || r.type === 'event'
                ? 'schedule'
                : 'workspace';
        return {
          id: `ctx_search_${r.type}_${r.id}`,
          source,
          title: r.title,
          subtitle: r.subtitle || r.type,
          contextText: [
            `Type: ${r.type} (${r.module})`,
            `Title: ${r.title}`,
            r.subtitle ? `Meta: ${r.subtitle}` : '',
            r.snippet ? `Excerpt: ${r.snippet}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        };
      });
  }, [searchResults, tab]);

  if (!open) return null;

  const showWorkspace = tab === 'all' || tab === 'workspace';
  const showVocab = tab === 'all' || tab === 'vocab';
  const showLibrary = tab === 'all' || tab === 'library';

  const renderChipRow = (chip: UnifiedContextChip) => {
    const isAttached = attachedIds.has(chip.id);
    const Icon =
      chip.source === 'library'
        ? BookOpen
        : chip.source === 'vocab'
          ? Languages
          : chip.source === 'translation'
            ? Globe
            : chip.source === 'schedule'
              ? CalendarClock
              : Layers;

    return (
      <button
        key={chip.id}
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          onToggleChip(chip);
        }}
        className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${
          isAttached
            ? 'bg-[var(--accent-brass-soft)] text-[var(--ink-primary)]'
            : 'hover:bg-[var(--bg-console)] text-[var(--ink-primary)]'
        }`}
      >
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${
            isAttached ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-stone)]'
          }`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[12.5px] font-medium">{chip.title}</span>
            <span className="atelier-mono shrink-0 text-[9.5px] uppercase tracking-[0.06em] text-[var(--ink-archive)]">
              {getContextSourceLabel(chip.source, isZh)}
            </span>
          </div>
          {chip.subtitle && (
            <p className="truncate text-[11px] text-[var(--ink-stone)]">{chip.subtitle}</p>
          )}
        </div>
        <span
          className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border text-[10px] ${
            isAttached
              ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
              : 'border-[var(--hairline-strong)] text-transparent'
          }`}
        >
          <Check className="h-3 w-3" />
        </span>
      </button>
    );
  };

  return (
    <div
      role="dialog"
      aria-label={isZh ? '引用全站上下文' : 'Attach unified context'}
      className="mb-2 overflow-hidden rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] shadow-[0_16px_44px_rgba(0,0,0,0.34)]"
    >
      {/* Header + Search Input */}
      <div className="flex items-center gap-2 border-b border-[var(--hairline)] bg-[var(--bg-console)] px-3 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--ink-archive)]" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder={
            isZh
              ? '搜索书库藏书、批注、生词或工作区日程…'
              : 'Search library books, notes, vocab, or schedule…'
          }
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
        />
        {(searching || ctxLoading) && (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-brass)]" />
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? '关闭上下文选择器' : 'Close context picker'}
          className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--ink-stone)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--hairline)] px-2.5 py-1.5 text-[11px]">
        {(
          [
            { id: 'all', zh: '全部', en: 'All' },
            { id: 'library', zh: '@书库与笔记', en: '@Library' },
            { id: 'vocab', zh: '@近期生词', en: '@Language' },
            { id: 'workspace', zh: '@翻译与工作区', en: '@Workspace' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                : 'text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isZh ? t.zh : t.en}
          </button>
        ))}
      </div>

      {/* Results Body */}
      <div className="max-h-64 overflow-y-auto divide-y divide-[var(--hairline)]">
        {/* Workspace & Translation Snapshots */}
        {showWorkspace && (
          <div>
            {workspaceSummaryChip && renderChipRow(workspaceSummaryChip)}
            {recentTranslationChip && renderChipRow(recentTranslationChip)}
            {workspaceCtx?.observatory?.library?.latestBook &&
              renderChipRow({
                id: `ctx_latest_book_${workspaceCtx.observatory.library.latestBook.id}`,
                source: 'library',
                title: workspaceCtx.observatory.library.latestBook.title,
                subtitle: `${workspaceCtx.observatory.library.latestBook.author} · ${isZh ? '最近阅读' : 'Latest read'}`,
                contextText: `Latest Library Book: "${workspaceCtx.observatory.library.latestBook.title}" by ${workspaceCtx.observatory.library.latestBook.author} (Category: ${workspaceCtx.observatory.library.latestBook.category}).`,
              })}
          </div>
        )}

        {/* Language Vocab Buffer */}
        {showVocab && (
          <div>
            {recentVocabBundleChip && renderChipRow(recentVocabBundleChip)}
            {filteredVocab.map((v) =>
              renderChipRow({
                id: `ctx_vocab_${v.id}`,
                source: 'vocab',
                title: v.word,
                subtitle: [v.meaning, v.root ? `√${v.root}` : '', v.dialect].filter(Boolean).join(' · ') || v.sourceModule,
                contextText: `Captured Vocabulary Item: "${v.word}"${v.meaning ? ` — Meaning: ${v.meaning}` : ''}${v.root ? ` — Root: ${v.root}` : ''}${v.dialect ? ` — Dialect: ${v.dialect}` : ''} (from ${v.sourceModule}).`,
              })
            )}
          </div>
        )}

        {/* Live Unified Search Results (Books, Notes, Research, Schedule) */}
        {showLibrary && librarySearchChips.length > 0 && (
          <div>{librarySearchChips.map((chip) => renderChipRow(chip))}</div>
        )}

        {/* Empty state */}
        {!searching &&
          !ctxLoading &&
          (!showWorkspace || (!workspaceSummaryChip && !recentTranslationChip)) &&
          (!showVocab || filteredVocab.length === 0) &&
          (!showLibrary || librarySearchChips.length === 0) && (
            <div className="px-4 py-6 text-center text-[12px] text-[var(--ink-archive)]">
              {isZh
                ? '输入关键词检索书库藏书、批注、生词或待办日程'
                : 'Type to search library books, notes, vocab, or schedule'}
            </div>
          )}
      </div>
    </div>
  );
};

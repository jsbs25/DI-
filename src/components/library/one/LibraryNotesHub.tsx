import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Download,
  Printer,
  Highlighter,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { Book, BookAnnotation } from '../../../types/index.ts';
import { BookCover } from './BookCover.tsx';
import { formatRelativeDate, isBookRtl, type LibraryLocale } from './libraryTypes.ts';


function escapeHtmlForPrint(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface HydratedLibraryNote {
  annotation: BookAnnotation;
  book?: Book;
}

export type NoteKindFilter = 'all' | 'highlight' | 'note' | 'ai' | 'bookmark';

const HIGHLIGHT_DOT: Record<NonNullable<BookAnnotation['color']>, string> = {
  yellow: '#E6B800',
  green: '#3F8E5B',
  blue: '#3A7BD5',
  pink: '#D95D78',
  purple: '#8A5AD0',
};

/**
 * Exports a collection of book annotations into clean Obsidian/Notion-ready Markdown.
 */
export function exportAnnotationsToMarkdown(
  entries: HydratedLibraryNote[],
  locale: LibraryLocale,
  scopeTitle?: string
): string {
  const isEn = locale === 'en';
  const isAr = locale === 'ar';
  const headerTitle =
    scopeTitle ||
    (isEn ? 'ONE Library — Reading Notes & Highlights' : isAr ? 'مكتبة ONE — الملاحظات والتظليلات' : 'ONE 图书馆 — 划线与读书笔记');
  const lines: string[] = [
    `# ${headerTitle}`,
    '',
    `> ${isEn ? 'Exported' : isAr ? 'تاريخ التصدير' : '导出时间'}: ${new Date().toLocaleString(
      isEn ? 'en-US' : isAr ? 'ar-SA' : 'zh-CN'
    )} · ${entries.length} ${isEn ? 'items' : isAr ? 'عنصر' : '条记录'}`,
    '',
  ];

  // Group by bookId preserving chronological order
  const groups = new Map<string, { title: string; author: string; items: HydratedLibraryNote[] }>();
  for (const entry of entries) {
    const bid = entry.annotation.bookId;
    const title = entry.book?.title || entry.annotation.citation?.title || bid;
    const author = entry.book?.author || entry.annotation.citation?.author || '';
    const group = groups.get(bid) || { title, author, items: [] };
    group.items.push(entry);
    groups.set(bid, group);
  }

  for (const group of groups.values()) {
    lines.push(`## ${group.title}${group.author ? ` — ${group.author}` : ''}`);
    lines.push('');
    for (const { annotation: ann } of group.items) {
      const kindTag =
        ann.kind === 'bookmark'
          ? isEn ? 'Bookmark' : isAr ? 'إشارة مرجعية' : '书签'
          : ann.aiExplanation
            ? isEn ? 'AI Note' : isAr ? 'شرح AI' : 'AI 精讲'
            : ann.note
              ? isEn ? 'Note' : isAr ? 'ملاحظة' : '批注'
              : isEn ? 'Highlight' : isAr ? 'تظليل' : '划线';
      const loc =
        typeof ann.pageIndex === 'number' && ann.pageIndex > 0
          ? isEn
            ? ` · P.${ann.pageIndex}`
            : ` · 第 ${ann.pageIndex} 页`
          : '';
      lines.push(`### [${kindTag}]${loc}`);
      if (ann.selectedText?.trim()) {
        lines.push(`> ${ann.selectedText.trim().replace(/\n+/g, '\n> ')}`);
        lines.push('');
      }
      if (ann.note?.trim()) {
        lines.push(`**${isEn ? 'Note' : isAr ? 'ملاحظتي' : '批注'}**: ${ann.note.trim()}`);
        lines.push('');
      }
      if (ann.aiExplanation?.trim()) {
        lines.push(`**${isEn ? 'AI Insight' : isAr ? 'تحليل AI' : 'AI 精讲'}**: ${ann.aiExplanation.trim()}`);
        lines.push('');
      }
    }
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export interface LibraryNotesHubProps {
  entries: HydratedLibraryNote[];
  books: Book[];
  locale: LibraryLocale;
  loading?: boolean;
  onOpenNoteInReader: (book: Book, annotation: BookAnnotation) => void;
  onDeleteNote: (bookId: string, annotationId: string) => void | Promise<void>;
}

export const LibraryNotesHub: React.FC<LibraryNotesHubProps> = ({
  entries,
  books,
  locale,
  loading = false,
  onOpenNoteInReader,
  onDeleteNote,
}) => {
  const isEn = locale === 'en';
  const isAr = locale === 'ar';
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<NoteKindFilter>('all');
  const [selectedBookFilter, setSelectedBookFilter] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportedToast, setExportedToast] = useState(false);

  const bookMap = useMemo(() => {
    const m = new Map<string, Book>();
    for (const b of books) m.set(b.id, b);
    return m;
  }, [books]);

  const booksWithNotes = useMemo(() => {
    const counts = new Map<string, { id: string; title: string; count: number }>();
    for (const e of entries) {
      const bid = e.annotation.bookId;
      const b = e.book || bookMap.get(bid);
      const existing = counts.get(bid);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(bid, {
          id: bid,
          title: b?.title || e.annotation.citation?.title || (isEn ? 'Untitled Book' : '未命名书籍'),
          count: 1,
        });
      }
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [bookMap, entries, isEn]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter(({ annotation: ann, book }) => {
      if (selectedBookFilter !== 'all' && ann.bookId !== selectedBookFilter) return false;
      if (kindFilter === 'bookmark' && ann.kind !== 'bookmark') return false;
      if (kindFilter === 'highlight' && ann.kind !== 'highlight') return false;
      if (kindFilter === 'note' && !(ann.note && ann.note.trim()) && ann.kind !== 'note') return false;
      if (kindFilter === 'ai' && !(ann.aiExplanation && ann.aiExplanation.trim())) return false;
      if (!q) return true;
      const b = book || bookMap.get(ann.bookId);
      const hay = `${ann.selectedText || ''} ${ann.note || ''} ${ann.aiExplanation || ''} ${b?.title || ''} ${b?.author || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [bookMap, entries, kindFilter, query, selectedBookFilter]);

  const counts = useMemo(() => {
    let highlights = 0;
    let notes = 0;
    let ai = 0;
    let bookmarks = 0;
    for (const { annotation: ann } of entries) {
      if (ann.kind === 'bookmark') bookmarks += 1;
      else if (ann.kind === 'highlight') highlights += 1;
      if ((ann.note && ann.note.trim()) || ann.kind === 'note') notes += 1;
      if (ann.aiExplanation && ann.aiExplanation.trim()) ai += 1;
    }
    return { all: entries.length, highlights, notes, ai, bookmarks };
  }, [entries]);

  const handleExportMarkdown = () => {
    const targetEntries = filtered.length > 0 ? filtered : entries;
    if (targetEntries.length === 0) return;
    const scopeBook =
      selectedBookFilter !== 'all' ? booksWithNotes.find((b) => b.id === selectedBookFilter)?.title : undefined;
    const md = exportAnnotationsToMarkdown(targetEntries, locale, scopeBook);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStamp = new Date().toISOString().slice(0, 10);
    const safeScope = scopeBook ? scopeBook.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 32) : 'all-notes';
    a.download = `one-library-${safeScope}-${dateStamp}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setExportedToast(true);
    window.setTimeout(() => setExportedToast(false), 2200);
  };


  const handlePrintKnowledgeCards = () => {
    const targetEntries = filtered.length > 0 ? filtered : entries;
    if (targetEntries.length === 0) return;
    const cardsHtml = targetEntries
      .map(({ annotation: ann, book }) => {
        const bTitle = book?.title || ann.citation?.title || (isEn ? 'Untitled' : '未命名书籍');
        const tag =
          ann.kind === 'bookmark'
            ? isEn ? 'BOOKMARK' : '书签'
            : ann.aiExplanation
              ? isEn ? 'AI INSIGHT' : 'AI 精讲'
              : ann.note
                ? isEn ? 'NOTE' : '批注'
                : isEn ? 'EXCERPT' : '划线';
        return `<article class="card">
          <div class="meta">${escapeHtmlForPrint(tag)} · ${escapeHtmlForPrint(bTitle)}</div>
          ${ann.selectedText?.trim() ? `<blockquote class="quote">${escapeHtmlForPrint(ann.selectedText.trim())}</blockquote>` : ''}
          ${ann.note?.trim() ? `<p class="body"><strong>${isEn ? 'Note:' : '批注：'}</strong> ${escapeHtmlForPrint(ann.note.trim())}</p>` : ''}
          ${ann.aiExplanation?.trim() ? `<p class="sub">${escapeHtmlForPrint(ann.aiExplanation.trim())}</p>` : ''}
        </article>`;
      })
      .join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>Knowledge Cards</title><style>
      body { font-family: Georgia, "Noto Serif SC", serif; background: #F7F4EE; color: #1C1B18; margin: 1.5rem; }
      h1 { font-size: 1.4rem; margin: 0 0 1rem; border-bottom: 1.5px solid #1C1B18; padding-bottom: 0.5rem; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 0.9rem; }
      .card { background: #fff; border: 1px solid #DED9CE; border-radius: 10px; padding: 0.9rem; break-inside: avoid; }
      .meta { font-family: system-ui, sans-serif; font-size: 0.7rem; letter-spacing: 0.06em; color: #7C5C2B; margin-bottom: 0.45rem; }
      .quote { margin: 0 0 0.55rem; padding-left: 0.65rem; border-left: 3px solid #B7791F; font-size: 0.95rem; line-height: 1.6; }
      .body, .sub { margin: 0.3rem 0; font-size: 0.85rem; line-height: 1.5; }
      .sub { color: #5C5852; }
      @media print { body { background: #fff; margin: 0.4in; } }
    </style></head><body><h1>${escapeHtmlForPrint(isEn ? 'Knowledge Cards' : isAr ? 'بطاقات المعرفة' : '知识卡片集')} (${targetEntries.length})</h1><main class="grid">${cardsHtml}</main></body></html>`;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {}
      window.setTimeout(() => {
        try { document.body.removeChild(iframe); } catch {}
      }, 2000);
    };
  };

  const handleCopyEntry = (ann: BookAnnotation, book?: Book) => {
    const parts: string[] = [];
    if (ann.selectedText?.trim()) parts.push(`“${ann.selectedText.trim()}”`);
    if (ann.note?.trim()) parts.push(ann.note.trim());
    if (ann.aiExplanation?.trim()) parts.push(ann.aiExplanation.trim());
    const source = book ? `——《${book.title}》${book.author ? ` · ${book.author}` : ''}` : '';
    if (source) parts.push(source);
    navigator.clipboard?.writeText(parts.join('\n')).catch(() => {});
    setCopiedId(ann.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === ann.id ? null : prev)), 1600);
  };

  const kindTabs: Array<{ id: NoteKindFilter; label: string; count: number }> = [
    { id: 'all', label: isEn ? 'All' : isAr ? 'الكل' : '全部', count: counts.all },
    { id: 'highlight', label: isEn ? 'Highlights' : isAr ? 'التظليلات' : '划线', count: counts.highlights },
    { id: 'note', label: isEn ? 'Notes' : isAr ? 'الملاحظات' : '批注', count: counts.notes },
    { id: 'ai', label: isEn ? 'AI Insights' : isAr ? 'تحليلات AI' : 'AI 精讲', count: counts.ai },
    { id: 'bookmark', label: isEn ? 'Bookmarks' : isAr ? 'الإشارات' : '书签', count: counts.bookmarks },
  ];

  return (
    <section aria-label={isEn ? 'Notes and Highlights' : '笔记与划线'} className="space-y-5">
      {/* Header + Export */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[24px] sm:text-[26px] font-bold tracking-tight text-[var(--i2-text)]">
            {isEn ? 'Notes & Highlights' : isAr ? 'الملاحظات والتظليلات' : '笔记与划线'}
          </h2>
          <p className="mt-0.5 text-[13px] text-[var(--i2-text-secondary)]">
            {isEn
              ? `${entries.length} saved across ${booksWithNotes.length} books`
              : isAr
                ? `${entries.length} ملاحظة عبر ${booksWithNotes.length} كتاب`
                : `共 ${entries.length} 条阅读沉淀，来自 ${booksWithNotes.length} 本书`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={entries.length === 0}
          onClick={handlePrintKnowledgeCards}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium border border-black/[0.12] dark:border-white/[0.14] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] disabled:opacity-40 transition-colors"
        >
          <Printer className="w-4 h-4" />
          <span>{isEn ? 'Knowledge Cards' : isAr ? 'بطاقات المعرفة' : '知识卡片打印'}</span>
        </button>
        <button
          type="button"
          disabled={entries.length === 0}
          onClick={handleExportMarkdown}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium bg-[#1E1D1B] text-white dark:bg-[#F2ECE0] dark:text-[#181715] hover:opacity-90 disabled:opacity-40 transition-opacity"
        >
          {exportedToast ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          <span>
            {exportedToast
              ? isEn ? 'Exported .md' : isAr ? 'تم التصدير' : '已导出 Markdown'
              : isEn ? 'Export Markdown' : isAr ? 'تصدير Markdown' : '导出 Markdown'}
          </span>
        </button>
        </div>
      </div>

      {/* Search + Kind Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute start-3 top-1/2 -translate-y-1/2 text-[var(--i2-text-tertiary)] pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isEn ? 'Search quotes, notes, or book titles...' : isAr ? 'ابحث في الملاحظات أو الكتب...' : '搜索划线原文、批注或书名...'
            }
            className="w-full h-9 ps-9 pe-8 rounded-xl bg-[var(--i2-surface-elevated)] border border-[var(--i2-card-border)] dark:border-[var(--i2-border)] text-[13px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:outline-none focus:border-[var(--i2-seal)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute end-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {kindTabs.map((tab) => {
            const active = kindFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setKindFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#1E1D1B] text-white dark:bg-[#F2ECE0] dark:text-[#181715] font-medium'
                    : 'bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] border border-[var(--i2-card-border)] dark:border-[var(--i2-border)] hover:text-[var(--i2-text)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] opacity-70 tabular-nums">{tab.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Book Filter Strip (when multiple books have notes) */}
      {booksWithNotes.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedBookFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-[12px] whitespace-nowrap transition-colors ${
              selectedBookFilter === 'all'
                ? 'bg-[var(--i2-seal)]/15 text-[var(--i2-seal)] font-medium'
                : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]'
            }`}
          >
            {isEn ? 'All Books' : isAr ? 'كل الكتب' : '全部书籍'}
          </button>
          {booksWithNotes.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedBookFilter(b.id)}
              className={`px-2.5 py-1 rounded-lg text-[12px] whitespace-nowrap max-w-[200px] truncate transition-colors ${
                selectedBookFilter === b.id
                  ? 'bg-[var(--i2-seal)]/15 text-[var(--i2-seal)] font-medium'
                  : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]'
              }`}
            >
              {b.title} ({b.count})
            </button>
          ))}
        </div>
      )}

      {/* Notes Cards */}
      {loading && entries.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-[var(--i2-text-tertiary)]">
          {isEn ? 'Loading your highlights & notes...' : isAr ? 'جاري تحميل الملاحظات...' : '正在整理全库划线与笔记...'}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center max-w-sm mx-auto space-y-2.5">
          <Highlighter className="w-8 h-8 mx-auto text-[var(--i2-text-quaternary)]" />
          <h3 className="text-[15.5px] font-medium text-[var(--i2-text)]">
            {entries.length === 0
              ? isEn ? 'No highlights or notes yet' : isAr ? 'لا توجد ملاحظات بعد' : '还没有划线或读书笔记'
              : isEn ? 'No matching notes' : isAr ? 'لا توجد نتائج مطابقة' : '没有匹配的笔记'}
          </h3>
          <p className="text-[13px] text-[var(--i2-text-secondary)] leading-relaxed">
            {entries.length === 0
              ? isEn
                ? 'Select any passage while reading an EPUB, PDF, or book to highlight, add notes, or ask AI — everything gathers here.'
                : isAr
                  ? 'حدد أي فقرة أثناء القراءة للتظليل أو كتابة ملاحظة، وستظهر كلها هنا.'
                  : '阅读书籍、EPUB 或 PDF 时选中句子划线、添加书签或批注，都会自动汇聚在这里，支持一键导出 Markdown。'
              : isEn
                ? 'Try clearing your search or switching filters.'
                : '换个关键词或筛选条件试试。'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map(({ annotation: ann, book }) => {
            const resolvedBook = book || bookMap.get(ann.bookId);
            const rtlText = resolvedBook ? isBookRtl(resolvedBook) : false;
            const dotColor = ann.color ? HIGHLIGHT_DOT[ann.color] : '#9B5B2E';
            const when = formatRelativeDate(ann.createdAt, locale);
            return (
              <article
                key={`${ann.bookId}:${ann.id}`}
                className="group rounded-2xl bg-[var(--i2-surface-elevated)] border border-[var(--i2-card-border)] dark:border-[var(--i2-border)] p-4 flex flex-col gap-3 hover:border-[var(--i2-seal)]/40 transition-colors"
              >
                {/* Book & Type Header */}
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {resolvedBook ? (
                      <div className="w-7 h-10 shrink-0 overflow-hidden rounded shadow-xs">
                        <BookCover
                          src={resolvedBook.coverImage}
                          title={resolvedBook.title}
                          author={resolvedBook.author}
                          language={resolvedBook.language}
                          size="xs"
                        />
                      </div>
                    ) : (
                      <div className="w-7 h-10 shrink-0 rounded bg-[var(--i2-fill-secondary)] flex items-center justify-center">
                        <BookOpen className="w-3.5 h-3.5 text-[var(--i2-text-tertiary)]" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p
                        dir={rtlText ? 'rtl' : 'ltr'}
                        className="text-[13px] font-semibold text-[var(--i2-text)] truncate"
                      >
                        {resolvedBook?.title || ann.citation?.title || ann.bookId}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--i2-text-tertiary)]">
                        <span
                          className="inline-flex items-center gap-1"
                          style={{ color: ann.kind === 'bookmark' ? '#9B5B2E' : undefined }}
                        >
                          {ann.kind === 'bookmark' ? (
                            <Bookmark className="w-3 h-3" />
                          ) : ann.aiExplanation ? (
                            <Sparkles className="w-3 h-3 text-[#9B5B2E]" />
                          ) : ann.note ? (
                            <StickyNote className="w-3 h-3" />
                          ) : (
                            <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: dotColor }} />
                          )}
                          {ann.kind === 'bookmark'
                            ? isEn ? 'Bookmark' : isAr ? 'إشارة' : '书签'
                            : ann.aiExplanation
                              ? isEn ? 'AI Insight' : 'AI 精讲'
                              : ann.note
                                ? isEn ? 'Note' : '批注'
                                : isEn ? 'Highlight' : '划线'}
                        </span>
                        {typeof ann.pageIndex === 'number' && ann.pageIndex > 0 && (
                          <span className="tabular-nums">· P.{ann.pageIndex}</span>
                        )}
                        {when && <span>· {when}</span>}
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyEntry(ann, resolvedBook)}
                      title={isEn ? 'Copy quote' : '复制摘录'}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)]"
                    >
                      {copiedId === ann.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteNote(ann.bookId, ann.id)}
                      title={isEn ? 'Delete' : '删除'}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--i2-text-tertiary)] hover:text-[#A8382B] hover:bg-[var(--i2-fill-secondary)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Quoted Passage */}
                {ann.selectedText?.trim() && (
                  <blockquote
                    dir={rtlText ? 'rtl' : 'ltr'}
                    className="ps-3 border-s-2 text-[13.5px] leading-relaxed text-[var(--i2-text)]"
                    style={{
                      borderColor: dotColor,
                      fontFamily: rtlText
                        ? '"Amiri", "Noto Naskh Arabic", serif'
                        : '"Noto Serif SC", Georgia, serif',
                    }}
                  >
                    {ann.selectedText.trim()}
                  </blockquote>
                )}

                {/* User Personal Note */}
                {ann.note?.trim() && (
                  <p className="text-[13px] leading-relaxed text-[var(--i2-text-secondary)] bg-[var(--i2-fill-secondary)]/55 rounded-xl px-3 py-2">
                    {ann.note.trim()}
                  </p>
                )}

                {/* Saved AI Explanation */}
                {ann.aiExplanation?.trim() && (
                  <div className="text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)] border border-[var(--i2-border)] rounded-xl px-3 py-2 bg-[var(--i2-surface)]">
                    <div className="flex items-center gap-1 text-[11px] font-medium text-[#9B5B2E] mb-1">
                      <Sparkles className="w-3 h-3" />
                      <span>{isEn ? 'AI Reading Companion' : 'AI 伴读精讲'}</span>
                    </div>
                    <p className="line-clamp-4 whitespace-pre-wrap">{ann.aiExplanation.trim()}</p>
                  </div>
                )}

                {/* Jump to Book Footer */}
                {resolvedBook && (
                  <div className="pt-1 mt-auto flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => onOpenNoteInReader(resolvedBook, ann)}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--i2-seal)] hover:underline"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{isEn ? 'Open in Reader' : isAr ? 'افتح في القارئ' : '回到原文位置'}</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};

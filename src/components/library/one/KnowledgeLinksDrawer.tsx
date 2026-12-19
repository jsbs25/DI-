/**
 * ONE 3.0 — Library Knowledge Links Drawer
 * Connects Books <-> Vocabulary <-> Notes/Annotations <-> Saved Research Reports
 * via the Unified Intelligence Core (`/api/unified/knowledge-links`).
 */

import React, { useEffect, useState } from 'react';
import { BookOpen, FileSearch, Languages, Link2, Plus, Trash2, X } from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { LibraryLocale } from './libraryTypes.ts';
import {
  createKnowledgeLink,
  fetchKnowledgeLinks,
  type KnowledgeLink,
  type KnowledgeNodeType,
} from '../../../core/unifiedCore.ts';

interface KnowledgeLinksDrawerProps {
  open: boolean;
  locale: LibraryLocale;
  books: Book[];
  focusBook?: Book | null;
  onClose: () => void;
  onOpenBook?: (bookId: string) => void;
}

const NODE_TYPE_LABELS: Record<LibraryLocale, Record<KnowledgeNodeType, string>> = {
  zh: {
    book: '书籍',
    vocab: '词汇',
    annotation: '批注',
    research: '研究报告',
    translation: '实时翻译',
  },
  en: {
    book: 'Book',
    vocab: 'Vocabulary',
    annotation: 'Note',
    research: 'Research',
    translation: 'Translation',
  },
  ar: {
    book: 'كتاب',
    vocab: 'مفردة',
    annotation: 'ملاحظة',
    research: 'تقرير بحثي',
    translation: 'ترجمة',
  },
};

export const KnowledgeLinksDrawer: React.FC<KnowledgeLinksDrawerProps> = ({
  open,
  locale,
  books,
  focusBook,
  onClose,
  onOpenBook,
}) => {
  const isZh = locale === 'zh';
  const isAr = locale === 'ar';
  const [links, setLinks] = useState<KnowledgeLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterByFocus, setFilterByFocus] = useState(Boolean(focusBook));

  // New link composer state
  const [sourceBookId, setSourceBookId] = useState<string>(focusBook?.id || books[0]?.id || '');
  const [targetType, setTargetType] = useState<KnowledgeNodeType>('annotation');
  const [targetLabel, setTargetLabel] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (focusBook?.id) {
      setSourceBookId(focusBook.id);
    }
  }, [focusBook?.id]);

  const loadLinks = async () => {
    setLoading(true);
    const data = await fetchKnowledgeLinks(filterByFocus && focusBook ? focusBook.id : undefined);
    setLinks(data);
    setLoading(false);
  };

  useEffect(() => {
    if (!open) return;
    void loadLinks();
  }, [open, filterByFocus, focusBook?.id]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget = targetLabel.trim();
    if (!cleanTarget || !sourceBookId || submitting) return;
    const book = books.find((b) => b.id === sourceBookId) || focusBook;
    setSubmitting(true);
    const created = await createKnowledgeLink({
      sourceType: 'book',
      sourceId: sourceBookId,
      sourceLabel: book?.title || sourceBookId,
      targetType,
      targetId: `${targetType}_${Date.now().toString(36)}`,
      targetLabel: cleanTarget,
      relation: targetType === 'research' ? 'references' : targetType === 'vocab' ? 'studied_in' : 'extracted_from',
      note: note.trim() || undefined,
    });
    setSubmitting(false);
    if (created) {
      setLinks((prev) => [created, ...prev.filter((l) => l.id !== created.id)]);
      setTargetLabel('');
      setNote('');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/unified/knowledge-links/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        setLinks((prev) => prev.filter((l) => l.id !== id));
      }
    } catch {}
  };

  const iconForType = (t: KnowledgeNodeType) => {
    if (t === 'book') return <BookOpen className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />;
    if (t === 'research') return <FileSearch className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />;
    if (t === 'translation' || t === 'vocab') return <Languages className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />;
    return <Link2 className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />;
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex justify-end bg-black/35"
      onClick={onClose}
    >
      <aside
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[440px] flex-col border-s border-[var(--qi-border)] bg-[var(--qi-surface)] text-[var(--qi-ink)] shadow-xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--qi-border)] px-5 py-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="h-4 w-4 text-[var(--qi-bronze)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate">
                {isZh ? '知识关联网络' : isAr ? 'روابط المعرفة' : 'Knowledge Links'}
              </h2>
              <p className="text-[11px] text-[var(--qi-ink-muted)] truncate">
                {isZh ? '书籍 · 词汇 · 批注 · 研究报告' : 'Books · Vocabulary · Notes · Research'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--qi-ink-muted)] hover:bg-[var(--qi-surface-warm)] hover:text-[var(--qi-ink)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scope toggle */}
        {focusBook && (
          <div className="flex items-center justify-between border-b border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-5 py-2 text-xs">
            <span className="truncate text-[var(--qi-ink-muted)]">
              {filterByFocus ? focusBook.title : isZh ? '全部书库关联' : 'All library links'}
            </span>
            <button
              type="button"
              onClick={() => setFilterByFocus((v) => !v)}
              className="shrink-0 font-medium text-[var(--qi-bronze)] hover:underline cursor-pointer"
            >
              {filterByFocus ? (isZh ? '查看全部' : 'Show all') : (isZh ? '仅看当前书籍' : 'Current book')}
            </button>
          </div>
        )}

        {/* Create new link */}
        <form onSubmit={handleCreate} className="border-b border-[var(--qi-border)] p-4 space-y-2.5 bg-[var(--qi-surface-warm)]/60">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={sourceBookId}
              onChange={(e) => setSourceBookId(e.target.value)}
              className="h-9 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] px-2.5 text-xs text-[var(--qi-ink)]"
            >
              {books.slice(0, 60).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title.slice(0, 42)}
                </option>
              ))}
            </select>
            <select
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as KnowledgeNodeType)}
              className="h-9 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] px-2.5 text-xs text-[var(--qi-ink)]"
            >
              <option value="annotation">{NODE_TYPE_LABELS[locale].annotation}</option>
              <option value="vocab">{NODE_TYPE_LABELS[locale].vocab}</option>
              <option value="research">{NODE_TYPE_LABELS[locale].research}</option>
              <option value="translation">{NODE_TYPE_LABELS[locale].translation}</option>
              <option value="book">{NODE_TYPE_LABELS[locale].book}</option>
            </select>
          </div>
          <input
            type="text"
            value={targetLabel}
            onChange={(e) => setTargetLabel(e.target.value)}
            placeholder={isZh ? '输入关联的词汇、批注主题或研究结论…' : 'Linked term, note, or research finding…'}
            className="h-9 w-full rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] px-3 text-xs text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)]"
          />
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={isZh ? '补充关联说明（可选）' : 'Context note (optional)'}
              className="h-9 flex-1 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] px-3 text-xs text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)]"
            />
            <button
              type="submit"
              disabled={!targetLabel.trim() || !sourceBookId || submitting}
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--qi-bronze)] px-3 text-xs font-medium text-white hover:bg-[var(--qi-bronze-hover)] disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isZh ? '建立关联' : 'Link'}</span>
            </button>
          </div>
        </form>

        {/* Link list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <p className="py-10 text-center text-xs text-[var(--qi-ink-muted)]">
              {isZh ? '正在读取知识关联…' : 'Loading links…'}
            </p>
          ) : links.length === 0 ? (
            <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-5 text-center text-xs text-[var(--qi-ink-muted)] leading-relaxed">
              {isZh
                ? '暂无知识关联。在阅读时查词入库、在研究中心保存报告到书库，或在上方手动创建，均会自动沉淀在此。'
                : 'No knowledge links yet. Capturing vocabulary, saving Research reports to Library, or adding links above populates your graph automatically.'}
            </div>
          ) : (
            links.map((link) => (
              <div
                key={link.id}
                className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-3 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--qi-ink-muted)]">
                      {iconForType(link.sourceType)}
                      <span>{NODE_TYPE_LABELS[locale][link.sourceType]}</span>
                      <span aria-hidden="true">→</span>
                      <span>{NODE_TYPE_LABELS[locale][link.targetType]}</span>
                    </div>
                    <div className="text-xs font-semibold text-[var(--qi-ink)]">
                      {link.sourceType === 'book' && onOpenBook ? (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenBook(link.sourceId);
                            onClose();
                          }}
                          className="hover:text-[var(--qi-bronze)] text-left cursor-pointer"
                        >
                          {link.sourceLabel}
                        </button>
                      ) : (
                        link.sourceLabel
                      )}
                    </div>
                    <div className="text-xs text-[var(--qi-ink-muted)]">
                      {link.targetLabel}
                    </div>
                    {link.note && (
                      <p className="text-[11px] text-[var(--qi-ink-subtle)]">{link.note}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(link.id)}
                    aria-label="Delete link"
                    className="rounded p-1 text-[var(--qi-ink-subtle)] hover:text-red-600 cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};

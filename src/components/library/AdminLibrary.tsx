import React, { useEffect, useState } from 'react';
import {
  Search,
  Pencil,
  Trash2,
  X,
  Check,
  ShieldCheck,
  BookOpen,
  Save,
  Plus
} from 'lucide-react';
import { Book, BookCategory } from '../../types/index.ts';

interface AdminLibraryProps {
  onBack: () => void;
}

const CATEGORY_OPTIONS: { value: BookCategory; label: string }[] = [
  { value: 'literature', label: '文学与艺术' },
  { value: 'history', label: '历史与文明' },
  { value: 'philosophy', label: '哲学与思想' },
  { value: 'science', label: '科学与技术' },
  { value: 'religion', label: '古代典籍与人文' },
  { value: 'islamic_studies', label: '阿拉伯语古典文献' },
  { value: 'education', label: '教育与语言' },
  { value: 'computer_science', label: '计算与 AI' },
  { value: 'economics', label: '经济学' },
  { value: 'social_sciences', label: '社会科学' },
  { value: 'geography', label: '地理' },
  { value: 'languages', label: '语言' },
  { value: 'ai', label: '人工智能' }
];

/**
 * Admin library management panel: edit metadata, delete books, and manage
 * the collection. Accessible from the WORLD LIBRARY navigation.
 */
export const AdminLibrary: React.FC<AdminLibraryProps> = ({ onBack }) => {
  const [books, setBooks] = useState<Book[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [editing, setEditing] = useState<Book | null>(null);
  const [editForm, setEditForm] = useState<Partial<Book>>({});
  const [message, setMessage] = useState<string | null>(null);

  const loadBooks = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/library/books');
      const data = await res.json();
      if (data.success) setBooks(data.books);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadBooks();
  }, []);

  const filtered = books.filter(
    b => b.title.toLowerCase().includes(search.toLowerCase()) || b.author.toLowerCase().includes(search.toLowerCase())
  );

  const startEdit = (book: Book) => {
    setEditing(book);
    setEditForm({
      title: book.title,
      author: book.author,
      category: book.category,
      language: book.language,
      year: book.year,
      publisher: book.publisher,
      isbn: book.isbn,
      description: book.description,
      coverImage: book.coverImage,
      copyrightStatus: book.copyrightStatus,
      source: book.source
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      const res = await fetch(`/api/library/books/${editing.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm)
      });
      const data = await res.json();
      if (data.success) {
        setBooks(prev => prev.map(b => (b.id === editing.id ? data.book : b)));
        setEditing(null);
        setMessage('已保存');
        setTimeout(() => setMessage(null), 2000);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const deleteBook = async (book: Book) => {
    if (!confirm(`确定删除《${book.title}》？此操作不可撤销。`)) return;
    try {
      const res = await fetch(`/api/library/books/${book.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        setBooks(prev => prev.filter(b => b.id !== book.id));
        setMessage('已删除');
        setTimeout(() => setMessage(null), 2000);
      }
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div className="max-w-7xl mx-auto w-full px-4 sm:px-8 py-8 text-[var(--i2-text)]">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center space-x-3">
          <button onClick={onBack} className="text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer rounded-lg px-2 py-1 hover:bg-[var(--i2-fill)] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]/40">← 返回</button>
          <div className="flex items-center space-x-2">
            <ShieldCheck className="w-5 h-5 text-[var(--i2-brand)]" />
            <h2 className="qh-serif text-xl font-semibold text-[var(--i2-text)]">图书管理后台</h2>
          </div>
        </div>
        {message && <span className="text-xs text-[var(--i2-brand)]">{message}</span>}
      </div>

      {/* Search */}
      <div className="relative mb-6 max-w-md">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="搜索书名或作者..."
          className="i2-glass w-full rounded-xl pl-10 pr-4 py-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
        />
      </div>

      {/* Book list */}
      {isLoading ? (
        <div className="i2-card text-center text-[var(--i2-text-tertiary)] py-12">加载中...</div>
      ) : (
        <div className="space-y-2">
          {filtered.map(book => (
            <div key={book.id} className="i2-card flex items-center gap-3 p-3 transition-[border-color] hover:border-[var(--i2-brand)]/35">
              {book.coverImage && (
                <img src={book.coverImage} alt={book.title} loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded-lg shrink-0 ring-1 ring-[var(--i2-border)]" />
              )}
              <div className="flex-1 min-w-0">
                <h4 className="qh-serif text-[13px] font-medium text-[var(--i2-text)] line-clamp-1">{book.title}</h4>
                <p className="text-[11px] text-[var(--i2-text-tertiary)] line-clamp-1">
                  {book.author} · {book.language?.toUpperCase()} · {book.source}
                  {book.formatType ? ` · ${book.formatType.toUpperCase()}` : ''}
                </p>
              </div>
              <div className="flex items-center space-x-1 shrink-0">
                <button onClick={() => startEdit(book)} className="p-2 rounded-lg bg-[var(--i2-surface)] border border-[var(--i2-border)] hover:bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]/40" title="编辑">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => deleteBook(book)} className="p-2 rounded-lg bg-[var(--i2-surface)] border border-[var(--i2-border)] hover:bg-[var(--i2-brand-soft)] hover:border-[var(--i2-brand)]/40 text-[var(--i2-text-secondary)] hover:text-[var(--i2-brand)] cursor-pointer transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]/35" title="删除">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="i2-card text-center text-[var(--i2-text-tertiary)] py-12">
              <BookOpen className="w-8 h-8 mx-auto mb-2 text-[var(--i2-text-tertiary)]" />
              <p className="text-xs">暂无图书</p>
            </div>
          )}
        </div>
      )}

      {/* Edit modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-[rgba(33,29,23,0.45)] backdrop-blur-sm flex items-center justify-center p-4">
          <div className="i2-glass-strong w-full max-w-2xl rounded-2xl p-6 shadow-[var(--i2-shadow-lg)] max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between mb-5">
              <h3 className="qh-serif text-base font-semibold text-[var(--i2-text)] flex items-center space-x-2">
                <Pencil className="w-4 h-4 text-[var(--i2-brand)]" />
                <span>编辑图书元数据</span>
              </h3>
              <button onClick={() => setEditing(null)} className="text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer rounded-lg p-1 hover:bg-[var(--i2-fill)]">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="书名" value={editForm.title} onChange={v => setEditForm({ ...editForm, title: v })} />
              <Field label="作者" value={editForm.author} onChange={v => setEditForm({ ...editForm, author: v })} />
              <div>
                <label className="qh-label block mb-1.5">分类</label>
                <select
                  value={editForm.category}
                  onChange={e => setEditForm({ ...editForm, category: e.target.value as BookCategory })}
                  className="w-full bg-[var(--i2-surface)] border border-[var(--i2-border)] rounded-xl px-3 py-2 text-xs text-[var(--i2-text)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
                >
                  {CATEGORY_OPTIONS.map(c => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              <Field label="语言" value={editForm.language} onChange={v => setEditForm({ ...editForm, language: v })} />
              <Field label="出版年份" value={editForm.year} onChange={v => setEditForm({ ...editForm, year: v })} />
              <Field label="出版社" value={editForm.publisher} onChange={v => setEditForm({ ...editForm, publisher: v })} />
              <Field label="ISBN" value={editForm.isbn} onChange={v => setEditForm({ ...editForm, isbn: v })} />
              <Field label="封面 URL" value={editForm.coverImage} onChange={v => setEditForm({ ...editForm, coverImage: v })} />
              <div>
                <label className="qh-label block mb-1.5">版权状态</label>
                <select
                  value={editForm.copyrightStatus || 'public_domain'}
                  onChange={e => setEditForm({ ...editForm, copyrightStatus: e.target.value as any })}
                  className="w-full bg-[var(--i2-surface)] border border-[var(--i2-border)] rounded-xl px-3 py-2 text-xs text-[var(--i2-text)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
                >
                  <option value="public_domain">公共领域</option>
                  <option value="open_access">开放获取</option>
                  <option value="licensed">授权许可</option>
                  <option value="copyrighted">受版权保护</option>
                </select>
              </div>
              <div>
                <label className="qh-label block mb-1.5">资源来源</label>
                <select
                  value={editForm.source}
                  onChange={e => setEditForm({ ...editForm, source: e.target.value as any })}
                  className="w-full bg-[var(--i2-surface)] border border-[var(--i2-border)] rounded-xl px-3 py-2 text-xs text-[var(--i2-text)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
                >
                  <option value="Project Gutenberg">Project Gutenberg</option>
                  <option value="Internet Archive">Internet Archive</option>
                  <option value="Open Library">Open Library</option>
                  <option value="Open Access">Open Access</option>
                </select>
              </div>
            </div>

            <div className="mt-4">
              <label className="qh-label block mb-1.5">内容简介</label>
              <textarea
                rows={3}
                value={editForm.description}
                onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                className="w-full bg-[var(--i2-surface)] border border-[var(--i2-border)] rounded-xl px-3 py-2 text-xs text-[var(--i2-text)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
              />
            </div>

            <div className="mt-6 flex items-center justify-end space-x-3">
              <button onClick={() => setEditing(null)} className="px-4 py-2 rounded-xl bg-[var(--i2-surface)] border border-[var(--i2-border)] hover:bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] text-xs font-medium cursor-pointer transition">
                取消
              </button>
              <button onClick={saveEdit} className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-[var(--i2-brand)] hover:bg-[var(--i2-brand-hover)] text-[var(--i2-on-brand)] text-xs font-semibold cursor-pointer transition">
                <Save className="w-3.5 h-3.5" />
                <span>保存</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function Field({ label, value, onChange }: { label: string; value?: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="qh-label block mb-1.5">{label}</label>
      <input
        type="text"
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        className="w-full bg-[var(--i2-surface)] border border-[var(--i2-border)] rounded-xl px-3 py-2 text-xs text-[var(--i2-text)] focus:outline-none focus:border-[var(--i2-brand)]/50 focus:ring-1 focus:ring-[var(--i2-brand)]/25"
      />
    </div>
  );
}

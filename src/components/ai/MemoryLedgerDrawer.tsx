/**
 * ONE PERSISTENT INTELLIGENCE · Swiss Precision Memory Ledger Drawer
 *
 * On-demand slide-out drawer for inspecting, searching, adding, editing,
 * and permanently deleting long-term facts. Designed in the exact Swiss
 * International Typographic / Braun Precision aesthetic (#FFFFFF / #0B0B0C,
 * 1px hairlines, #FF4F00 Signal Orange accent, zero pills/orbs/gradients).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { X, Search, Plus, Trash2, Check, Edit3 } from 'lucide-react';

export type MemoryFactCategory = 'preference' | 'profile' | 'project' | 'constraint' | 'note';

interface MemoryFactItem {
  id: string;
  content: string;
  category: MemoryFactCategory;
  source: string;
  confidence: number;
  hasVector: boolean;
  createdAt: number;
  updatedAt: number;
}

interface MemoryLedgerDrawerProps {
  open: boolean;
  onClose: () => void;
  isDark?: boolean;
}

const CATEGORY_LABELS: Record<MemoryFactCategory | 'all', string> = {
  all: '全部',
  preference: '偏好',
  profile: '档案',
  project: '项目',
  constraint: '约束',
  note: '笔记',
};

function formatTimestamp(ms: number): string {
  try {
    const d = new Date(ms);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return '';
  }
}

export const MemoryLedgerDrawer: React.FC<MemoryLedgerDrawerProps> = ({
  open,
  onClose,
  isDark = false,
}) => {
  const [facts, setFacts] = useState<MemoryFactItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<MemoryFactCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryFactCategory>('preference');
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const loadFacts = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = activeCategory !== 'all' ? `?category=${encodeURIComponent(activeCategory)}` : '';
      const res = await fetch(`/api/memory/facts${qs}`, { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setErrorMsg('仅已登录账户可读写长期记忆，访客会话默认不留存。');
        } else {
          setErrorMsg(data.error || '无法读取记忆账簿');
        }
        setFacts([]);
        return;
      }
      setFacts(Array.isArray(data.facts) ? data.facts : []);
    } catch {
      setErrorMsg('网络连接异常，暂时无法加载记忆账簿');
    } finally {
      setLoading(false);
    }
  }, [activeCategory]);

  useEffect(() => {
    if (!open) return;
    if (!searchQuery.trim()) {
      void loadFacts();
    }
  }, [open, loadFacts, searchQuery]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      void loadFacts();
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/memory/search', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          category: activeCategory === 'all' ? undefined : activeCategory,
          limit: 20,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || '检索失败');
        return;
      }
      const hits = Array.isArray(data.hits) ? data.hits : [];
      setFacts(hits.map((h: { fact: MemoryFactItem }) => h.fact));
    } catch {
      setErrorMsg('检索请求失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newContent.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/memory/facts', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: text,
          category: newCategory,
          source: 'manual_ledger',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error === 'guest_memory_forbidden' ? '访客模式不允许保存长期记忆' : data.error || '保存失败');
        return;
      }
      setNewContent('');
      void loadFacts();
    } catch {
      setErrorMsg('保存失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    const text = editDraft.trim();
    if (!text) return;
    try {
      const res = await fetch(`/api/memory/facts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text }),
      });
      if (res.ok) {
        setEditingId(null);
        setEditDraft('');
        void loadFacts();
      }
    } catch {
      setErrorMsg('更新失败');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/memory/facts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        setFacts((prev) => prev.filter((item) => item.id !== id));
      }
    } catch {
      setErrorMsg('删除失败');
    }
  };

  if (!open) return null;

  const bg = isDark ? 'bg-[#0B0B0C] text-[#F4F4F2]' : 'bg-[#FFFFFF] text-[#111111]';
  const border = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const muted = isDark ? 'text-[#8E8E93]' : 'text-[#6E6E73]';
  const surface = isDark ? 'bg-[#121215]' : 'bg-[#F8F8F6]';

  return (
    <div className="fixed inset-0 z-[120] flex justify-end bg-black/35">
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="记忆账簿"
        className={`relative flex h-full w-full max-w-[440px] flex-col border-l ${bg} ${border}`}
      >
        {/* Top Swiss Hairline Header */}
        <div className={`flex items-center justify-between border-b px-5 py-4 ${border}`}>
          <div className="flex items-baseline gap-3">
            <span className="font-mono text-[11px] tracking-[0.14em] text-[#FF4F00]">
              MEMORY LEDGER
            </span>
            <h2 className="text-[15px] font-medium tracking-tight">长期记忆账簿</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`flex h-8 w-8 items-center justify-center border ${border} transition-colors hover:border-[#FF4F00]`}
            aria-label="关闭记忆账簿"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Category Index */}
        <div className={`border-b px-5 py-3 ${border}`}>
          <form onSubmit={handleSearch} className={`flex items-center border-b pb-2 ${border}`}>
            <Search className={`mr-2 h-3.5 w-3.5 shrink-0 ${muted}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="语义或关键词检索已存事实..."
              className="w-full bg-transparent text-[13px] outline-none placeholder:text-[#8E8E93]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className={`ml-2 font-mono text-[11px] ${muted} hover:text-[#FF4F00]`}
              >
                清除
              </button>
            )}
          </form>

          <div className="mt-3 flex items-center gap-4 overflow-x-auto text-[12px]">
            {(Object.keys(CATEGORY_LABELS) as Array<MemoryFactCategory | 'all'>).map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`shrink-0 border-b pb-1 transition-colors ${
                    active
                      ? 'border-[#FF4F00] font-medium text-[#FF4F00]'
                      : `border-transparent ${muted} hover:text-current`
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Add New Fact Inline Strip */}
        <form onSubmit={handleCreate} className={`border-b px-5 py-3 ${border} ${surface}`}>
          <div className="flex items-center gap-2">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MemoryFactCategory)}
              className={`border bg-transparent px-2 py-1.5 font-mono text-[11px] outline-none ${border}`}
            >
              <option value="preference">偏好</option>
              <option value="profile">档案</option>
              <option value="project">项目</option>
              <option value="constraint">约束</option>
              <option value="note">笔记</option>
            </select>
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="记录一条长期偏好或工作事实..."
              className={`min-w-0 flex-1 border bg-transparent px-2.5 py-1.5 text-[13px] outline-none focus:border-[#FF4F00] ${border}`}
            />
            <button
              type="submit"
              disabled={submitting || !newContent.trim()}
              className="flex h-[34px] items-center gap-1 bg-[#111111] px-3 text-[12px] text-white transition-colors hover:bg-[#FF4F00] disabled:opacity-40 dark:bg-[#F4F4F2] dark:text-[#0B0B0C] dark:hover:bg-[#FF4F00] dark:hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              记入
            </button>
          </div>
        </form>

        {/* Ledger Rows */}
        <div className="flex-1 overflow-y-auto px-5 py-2">
          {errorMsg && (
            <div className={`my-3 border px-3 py-2 text-[12px] text-[#FF4F00] ${border}`}>
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className={`py-10 font-mono text-[12px] ${muted}`}>READING LEDGER...</div>
          ) : facts.length === 0 ? (
            <div className={`py-12 text-[13px] ${muted}`}>
              暂无符合条件的长期记忆条目。所有条目均按账户严格隔离，删除后即刻彻底清除。
            </div>
          ) : (
            <div className={`divide-y ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
              {facts.map((fact, idx) => {
                const isEditing = editingId === fact.id;
                return (
                  <div key={fact.id} className="py-3.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums">
                        <span className="text-[#FF4F00]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className={muted}>{CATEGORY_LABELS[fact.category] || fact.category}</span>
                        <span className={muted}>·</span>
                        <span className={muted}>{fact.source}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(fact.id);
                            setEditDraft(fact.content);
                          }}
                          className={`p-1 ${muted} hover:text-current`}
                          aria-label="编辑记忆"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(fact.id)}
                          className={`p-1 ${muted} hover:text-[#FF4F00]`}
                          aria-label="永久删除记忆"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          type="text"
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          className={`min-w-0 flex-1 border bg-transparent px-2 py-1 text-[13px] outline-none focus:border-[#FF4F00] ${border}`}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(fact.id)}
                          className="flex h-7 items-center gap-1 bg-[#FF4F00] px-2.5 text-[11px] text-white"
                        >
                          <Check className="h-3 w-3" />
                          保存
                        </button>
                      </div>
                    ) : (
                      <p className="text-[14px] leading-relaxed">{fact.content}</p>
                    )}

                    <div className={`mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums ${muted}`}>
                      <span>更新于 {formatTimestamp(fact.updatedAt)}</span>
                      <span>置信度 {Math.round(fact.confidence * 100)}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Rule */}
        <div className={`flex items-center justify-between border-t px-5 py-2.5 font-mono text-[10px] tabular-nums ${border} ${muted}`}>
          <span>TOTAL {String(facts.length).padStart(2, '0')} ENTRIES</span>
          <span>USER-ISOLATED · HARD DELETE</span>
        </div>
      </aside>
    </div>
  );
};

export default MemoryLedgerDrawer;

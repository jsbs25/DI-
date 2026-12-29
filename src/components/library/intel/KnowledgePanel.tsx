// ONE LIBRARY INTELLIGENCE —— 知识面板（列表优先 + 简易 SVG 关系图）
// 接入说明：将来在 DigitalLibrary「知识」入口或 LibraryIntelHome 的 onOpenKnowledge 处挂载本面板；
// 数据来自 /api/library-intel/knowledge*（AI 抽取条目 verified=false，用户可修正/确认/删除）。
// 来源追踪：每条知识展示其 Citation（书名/章节/页码/原文摘录），无来源时如实标注「无原文来源」。
// RTL：标题/正文/摘录为阿拉伯语时自动 dir=rtl。

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Download, Link2, Loader2, Network, Pencil, Search, Trash2, X } from 'lucide-react';
import {
  ARABIC_TEXT_CLASS,
  errorMessage,
  formatCitationLine,
  isRtlText,
  libraryIntelApi,
  type KnowledgeGraph,
  type KnowledgeKind,
  type LibKnowledge,
} from './api.ts';

export interface KnowledgePanelProps {
  /** 限定某本书的知识（可选） */
  docId?: string;
  onClose?: () => void;
  onOpenDoc?: (docId: string, locator?: Record<string, unknown>) => void;
  theme?: 'light' | 'dark';
}

const KIND_TABS: { id: KnowledgeKind | 'all'; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'concept', label: '概念' },
  { id: 'person', label: '人物' },
  { id: 'claim', label: '论点' },
  { id: 'note', label: '笔记' },
  { id: 'card', label: '卡片' },
];

const KIND_LABEL: Record<KnowledgeKind, string> = {
  concept: '概念',
  person: '人物',
  claim: '论点',
  note: '笔记',
  card: '卡片',
};

function RtlText({ text, className = '' }: { text: string; className?: string }) {
  const rtl = isRtlText(text);
  return (
    <span dir={rtl ? 'rtl' : 'ltr'} className={`${rtl ? ARABIC_TEXT_CLASS : ''} ${className}`}>
      {text}
    </span>
  );
}

/** 简易关系图：环形布局 SVG，节点可点选。仅作辅助，列表为主。 */
function GraphView({ graph, selectedId, onSelect }: { graph: KnowledgeGraph; selectedId?: string; onSelect: (id: string) => void }) {
  const nodes = graph.nodes.slice(0, 40);
  const W = 640;
  const H = 360;
  const cx = W / 2;
  const cy = H / 2;
  const R = Math.min(W, H) / 2 - 44;
  const pos = new Map<string, { x: number; y: number }>();
  nodes.forEach((n, i) => {
    const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.id, { x: cx + R * Math.cos(angle), y: cy + R * Math.sin(angle) });
  });
  const edges = graph.edges.filter((e) => pos.has(e.fromId) && pos.has(e.toId));

  if (nodes.length === 0) {
    return <p className="py-10 text-center text-[13px] text-[var(--i2-text-tertiary)]">暂无知识节点，先在书中做笔记或抽取知识。</p>;
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="知识关系图">
      {edges.map((e) => {
        const a = pos.get(e.fromId)!;
        const b = pos.get(e.toId)!;
        const active = selectedId === e.fromId || selectedId === e.toId;
        return (
          <line
            key={e.id}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={active ? '#2B2B2E' : 'rgba(138,129,114,0.45)'}
            strokeWidth={active ? 1.8 : 1}
            strokeDasharray={e.verified ? undefined : '4 3'}
          />
        );
      })}
      {nodes.map((n) => {
        const p = pos.get(n.id)!;
        const active = n.id === selectedId;
        return (
          <g key={n.id} onClick={() => onSelect(n.id)} className="cursor-pointer">
            <circle cx={p.x} cy={p.y} r={active ? 13 : 10} fill={active ? '#2B2B2E' : '#F3EDE0'} stroke="#C96A57" strokeWidth={1.2} />
            <text x={p.x} y={p.y + 24} textAnchor="middle" fontSize="10" fill="currentColor" className="text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)]">
              {n.title.length > 8 ? `${n.title.slice(0, 8)}…` : n.title}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export const KnowledgePanel: React.FC<KnowledgePanelProps> = ({ docId, onClose, onOpenDoc, theme = 'light' }) => {
  const [items, setItems] = useState<LibKnowledge[]>([]);
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [kind, setKind] = useState<KnowledgeKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'list' | 'graph'>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, g] = await Promise.all([
        libraryIntelApi.listKnowledge({ kind, q: query.trim() || undefined, docId }),
        libraryIntelApi.getGraph(),
      ]);
      setItems(list.items);
      setGraph(g);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [kind, query, docId]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), query ? 350 : 0);
    return () => window.clearTimeout(t);
  }, [load, query]);

  const selected = useMemo(() => items.find((i) => i.id === selectedId) ?? graph?.nodes.find((n) => n.id === selectedId) ?? null, [items, graph, selectedId]);

  const related = useMemo(() => {
    if (!graph || !selected) return [];
    const ids = new Set<string>();
    graph.edges.forEach((e) => {
      if (e.fromId === selected.id) ids.add(e.toId);
      if (e.toId === selected.id) ids.add(e.fromId);
    });
    return graph.nodes.filter((n) => ids.has(n.id));
  }, [graph, selected]);

  const saveEdit = async () => {
    if (!selected || !editing) return;
    setSaving(true);
    try {
      const updated = await libraryIntelApi.updateKnowledge(selected.id, { title: editing.title, body: editing.body });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setEditing(null);
      setNotice('已修正保存。');
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const verify = async () => {
    if (!selected) return;
    try {
      const updated = await libraryIntelApi.updateKnowledge(selected.id, { verified: true });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setNotice('已确认无误。');
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const remove = async () => {
    if (!selected) return;
    if (!window.confirm(`确定删除「${selected.title}」吗？`)) return;
    try {
      await libraryIntelApi.deleteKnowledge(selected.id);
      setSelectedId(null);
      setNotice('已删除。');
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const exportAll = async () => {
    try {
      const data = await libraryIntelApi.exportKnowledge();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'one-library-knowledge.json';
      a.click();
      URL.revokeObjectURL(url);
      setNotice('知识已导出为 JSON 文件。');
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const surface = theme === 'dark' ? 'bg-[#14110C] text-[#F5F3EE]' : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';
  const card = 'i2-card';
  const muted = 'text-[var(--i2-text-tertiary)]';

  return (
    <div className={`min-h-full ${surface}`}>
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6">
        <header className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">知识</h1>
            <p className={`mt-0.5 text-[13px] ${muted}`}>从书里沉淀的概念、人物与论点，可追溯原文。</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={() => void exportAll()} className="flex items-center gap-1 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-[13px] font-medium dark:border-[var(--i2-border)]">
              <Download className="h-3.5 w-3.5" /> 导出
            </button>
            {onClose && (
              <button type="button" onClick={onClose} aria-label="关闭" className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] p-1.5 dark:border-[var(--i2-border)]">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        {error && <p className="mb-4 rounded-lg border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-4 py-3 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">{error}</p>}
        {notice && (
          <p className="mb-4 flex items-center justify-between rounded-lg border border-[var(--i2-brand)]/25 bg-[var(--i2-brand-soft)] px-4 py-3 text-[13px] text-[var(--i2-brand)] dark:border-[var(--i2-brand)]/20 dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
            {notice}
            <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}>
              <X className="h-4 w-4" />
            </button>
          </p>
        )}

        <div className="mb-3 flex gap-2">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索知识…" className="w-full rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] py-2.5 pl-9 pr-4 text-[14px] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]" />
          </label>
          <button type="button" onClick={() => setView((v) => (v === 'list' ? 'graph' : 'list'))} className="flex items-center gap-1 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[13px] dark:border-[var(--i2-border)]">
            <Network className="h-4 w-4" /> {view === 'list' ? '图谱' : '列表'}
          </button>
        </div>

        <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="知识类型">
          {KIND_TABS.map((tab) => (
            <button key={tab.id} type="button" role="tab" aria-selected={kind === tab.id} onClick={() => setKind(tab.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium ${kind === tab.id ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'bg-[var(--i2-fill)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]'}`}>
              {tab.label}
            </button>
          ))}
        </div>

        {view === 'graph' && graph && (
          <div className={`${card} mb-4 p-3`}>
            <GraphView graph={graph} selectedId={selectedId ?? undefined} onSelect={setSelectedId} />
            <p className={`mt-1 text-center text-[11px] ${muted}`}>虚线为 AI 生成、未经确认的关系；点节点查看详情。</p>
          </div>
        )}

        {loading ? (
          <p className="flex items-center justify-center py-16 text-[var(--i2-text-tertiary)]">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> 加载知识…
          </p>
        ) : items.length === 0 ? (
          <div className={`${card} px-4 py-12 text-center`}>
            <p className="text-[14px] font-medium">暂无知识条目</p>
            <p className={`mt-1 text-[13px] ${muted}`}>在阅读时选中文字做笔记、做卡片，或让 AI 抽取本书知识后会出现在这里。</p>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
            <ul className="space-y-2.5">
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => setSelectedId(item.id)} className={`${card} w-full p-3.5 text-left transition hover: ${selectedId === item.id ? 'ring-1 ring-[var(--i2-brand)]/40' : ''}`}>
                    <span className="flex items-center gap-2">
                      <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">{KIND_LABEL[item.kind]}</span>
                      {item.verified ? (
                        <span className="flex items-center gap-0.5 text-[11px] text-[var(--i2-success)]">
                          <BadgeCheck className="h-3 w-3" /> 已确认
                        </span>
                      ) : (
                        <span className="text-[11px] text-[var(--i2-warning)] dark:text-[var(--i2-warning)]">待确认</span>
                      )}
                    </span>
                    <RtlText text={item.title} className="mt-1.5 block truncate text-[14px] font-medium" />
                    <RtlText text={item.body} className={`mt-1 line-clamp-2 block text-[13px] ${muted}`} />
                  </button>
                </li>
              ))}
            </ul>

            {/* 详情 */}
            <aside className={`${card} h-fit p-4 lg:sticky lg:top-4`} aria-label="知识详情">
              {!selected ? (
                <p className={`py-8 text-center text-[13px] ${muted}`}>点左侧条目查看详情与来源。</p>
              ) : editing ? (
                <div>
                  <label className="text-[12px]">
                    <span className={muted}>标题</span>
                    <input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[14px] outline-none focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]" />
                  </label>
                  <label className="mt-3 block text-[12px]">
                    <span className={muted}>内容</span>
                    <textarea value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} rows={6} className="mt-1 w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2 text-[14px] outline-none focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]" />
                  </label>
                  <div className="mt-3 flex justify-end gap-2">
                    <button type="button" onClick={() => setEditing(null)} className="rounded-full px-3 py-1.5 text-[13px] text-[var(--i2-text-tertiary)]">
                      取消
                    </button>
                    <button type="button" disabled={saving} onClick={() => void saveEdit()} className="rounded-full bg-[var(--i2-brand)] px-4 py-1.5 text-[13px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                      保存修正
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">{KIND_LABEL[selected.kind]}</span>
                    <span className={`text-[11px] ${muted}`}>{selected.verified ? '已确认' : 'AI 生成 · 待确认'}</span>
                  </div>
                  <RtlText text={selected.title} className="mt-2 block text-[16px] font-semibold" />
                  <RtlText text={selected.body} className="mt-2 block whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]" />

                  <h3 className="mt-4 flex items-center gap-1 text-[12px] font-medium text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)]">
                    <Link2 className="h-3.5 w-3.5" /> 来源追踪
                  </h3>
                  {selected.source ? (
                    <figure className="mt-2 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-grouped)]/80 p-3 dark:border-[var(--i2-border)]">
                      <figcaption className="text-[11px] font-medium text-[var(--i2-brand)] dark:text-[#C6CCD5]">{formatCitationLine(selected.source)}</figcaption>
                      <blockquote dir={isRtlText(selected.source.quote) ? 'rtl' : 'ltr'} className={`mt-1.5 text-[13px] leading-relaxed ${isRtlText(selected.source.quote) ? ARABIC_TEXT_CLASS : ''}`}>
                        「{selected.source.quote}」
                      </blockquote>
                      {onOpenDoc && selected.source.docId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDoc(selected.source!.docId, {
                              chapterId: selected.source!.chapterId,
                              chapterTitle: selected.source!.chapterTitle,
                              page: selected.source!.page,
                              quote: selected.source!.quote,
                              charStart: selected.source!.charStart,
                            })
                          }
                          className="mt-2 text-[12px] font-medium text-[var(--i2-brand)] underline-offset-2 hover:underline dark:text-[#C6CCD5]"
                        >
                          打开原书查看
                        </button>
                      )}
                    </figure>
                  ) : (
                    <p className={`mt-2 text-[13px] ${muted}`}>无原文来源（手动笔记或尚未绑定出处）。</p>
                  )}

                  {related.length > 0 && (
                    <div className="mt-4">
                      <h3 className="text-[12px] font-medium text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)]">关联内容</h3>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {related.map((n) => (
                          <button key={n.id} type="button" onClick={() => setSelectedId(n.id)} className="rounded-full bg-[var(--i2-fill)] px-2.5 py-1 text-[12px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]">
                            <RtlText text={n.title} />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--i2-separator)] pt-3 dark:border-[var(--i2-border)]">
                    {!selected.verified && (
                      <button type="button" onClick={() => void verify()} className="flex items-center gap-1 rounded-full bg-[rgba(74,103,65,0.1)] px-3 py-1.5 text-[13px] font-medium text-[var(--i2-success)]">
                        <BadgeCheck className="h-3.5 w-3.5" /> 确认无误
                      </button>
                    )}
                    <button type="button" onClick={() => setEditing({ title: selected.title, body: selected.body })} className="flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-3 py-1.5 text-[13px] font-medium text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)]">
                      <Pencil className="h-3.5 w-3.5" /> 修正
                    </button>
                    <button type="button" onClick={() => void remove()} className="flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
                      <Trash2 className="h-3.5 w-3.5" /> 删除
                    </button>
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};

export default KnowledgePanel;

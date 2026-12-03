import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Brain,
  ChevronLeft,
  Cpu,
  Download,
  Globe,
  Laptop,
  MessageSquare,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { MuseMode, MusePersonalSpace, MuseThread } from '../../utils/museThreads.ts';

interface MuseSidebarDrawerProps {
  open: boolean;
  isZh: boolean;
  companionName: string;
  currentSessionId: string;
  threads: MuseThread[];
  spaces: MusePersonalSpace[];
  capabilityMode: MuseMode;
  modes: Array<{ id: MuseMode; label: string }>;
  workspaceOpen: boolean;
  workspaceTab: string;
  workspaceFileCount: number;
  memoryCount: number;
  hasMessages: boolean;
  isAdmin: boolean;
  agentRuntimeEnabled: boolean;
  onClose: () => void;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onTogglePinThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onLaunchSpace: (space: MusePersonalSpace) => void;
  onAddSpace: (space: Omit<MusePersonalSpace, 'id'>) => void;
  onDeleteSpace: (spaceId: string) => void;
  onSelectMode: (mode: MuseMode) => void;
  onOpenBrowser: () => void;
  onOpenComputer: () => void;
  onToggleMemory: () => void;
  onOpenStudio: () => void;
  onExportMarkdown: () => void;
  onOpenAdmin: () => void;
  onOpenAgentWorkspace: () => void;
  onBack?: () => void;
}

function groupLabel(ts: number, isZh: boolean): 'today' | 'yesterday' | 'earlier' {
  const d = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  if (d.getTime() >= startOfToday) return 'today';
  if (d.getTime() >= startOfYesterday) return 'yesterday';
  return 'earlier';
}

export const MuseSidebarDrawer: React.FC<MuseSidebarDrawerProps> = ({
  open,
  isZh,
  companionName,
  currentSessionId,
  threads,
  spaces,
  capabilityMode,
  modes,
  workspaceOpen,
  workspaceTab,
  workspaceFileCount,
  memoryCount,
  hasMessages,
  isAdmin,
  agentRuntimeEnabled,
  onClose,
  onNewChat,
  onSelectThread,
  onTogglePinThread,
  onDeleteThread,
  onLaunchSpace,
  onAddSpace,
  onDeleteSpace,
  onSelectMode,
  onOpenBrowser,
  onOpenComputer,
  onToggleMemory,
  onOpenStudio,
  onExportMarkdown,
  onOpenAdmin,
  onOpenAgentWorkspace,
  onBack,
}) => {
  const [search, setSearch] = useState('');
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceTitle, setNewSpaceTitle] = useState('');
  const [newSpacePrompt, setNewSpacePrompt] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.preview.toLowerCase().includes(q) ||
        t.messages.some((m) => (m.content || '').toLowerCase().includes(q))
    );
  }, [threads, search]);

  const grouped = useMemo(() => {
    const pinned: MuseThread[] = [];
    const today: MuseThread[] = [];
    const yesterday: MuseThread[] = [];
    const earlier: MuseThread[] = [];
    for (const t of filteredThreads) {
      if (t.pinned) {
        pinned.push(t);
      } else {
        const g = groupLabel(t.updatedAt, isZh);
        if (g === 'today') today.push(t);
        else if (g === 'yesterday') yesterday.push(t);
        else earlier.push(t);
      }
    }
    return { pinned, today, yesterday, earlier };
  }, [filteredThreads, isZh]);

  if (!open) return null;

  const handleSaveNewSpace = () => {
    const title = newSpaceTitle.trim();
    const prompt = newSpacePrompt.trim();
    if (!title || !prompt) return;
    onAddSpace({
      title,
      subtitle: prompt.slice(0, 28) + (prompt.length > 28 ? '…' : ''),
      prompt,
      mode: capabilityMode,
    });
    setNewSpaceTitle('');
    setNewSpacePrompt('');
    setCreatingSpace(false);
  };

  const renderThreadRow = (t: MuseThread) => {
    const active = t.id === currentSessionId;
    return (
      <div
        key={t.id}
        className={`group flex items-center gap-1.5 rounded-xl px-2.5 py-2 transition-colors ${
          active
            ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]'
            : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/60 hover:text-[var(--i2-text)]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onSelectThread(t.id);
            onClose();
          }}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="truncate text-[13px] font-medium leading-snug text-[var(--i2-text)]">
            {t.title}
          </div>
          {t.preview && (
            <div className="mt-0.5 truncate text-[11px] text-[var(--i2-text-tertiary)]">
              {t.preview}
            </div>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => onTogglePinThread(t.id)}
            aria-label={t.pinned ? (isZh ? '取消置顶' : 'Unpin') : isZh ? '置顶对话' : 'Pin'}
            className={`flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--i2-bg)] cursor-pointer ${
              t.pinned ? 'text-[var(--i2-brand)]' : 'text-[var(--i2-text-tertiary)]'
            }`}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteThread(t.id)}
            aria-label={isZh ? '删除对话' : 'Delete'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-bg)] hover:text-[var(--i2-danger,#dc2626)] cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex bg-black/28 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '对话与空间侧栏' : 'Conversations & Spaces'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="flex h-full w-[min(86vw,340px)] flex-col border-r border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)] shadow-2xl">
        {/* Top Row: Companion Name + Close */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 pt-[calc(1rem+var(--one-safe-top,0px))]">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold tracking-tight text-[var(--i2-text)]">
              {companionName}
            </div>
            <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">
              {isZh ? 'ONE AI 中心' : 'ONE AI Center'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? '收起侧栏' : 'Close sidebar'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* New Conversation CTA + Search */}
        <div className="shrink-0 space-y-2.5 px-4 pb-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>{isZh ? '开启新对话' : 'New Conversation'}</span>
          </button>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? '搜索全部对话记录…' : 'Search conversations…'}
              className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] pl-9 pr-3 text-[12.5px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none focus:border-[var(--i2-border-strong)]"
            />
          </div>
        </div>

        {/* Scrollable Middle: Personal Spaces + Threads */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
          {/* Modular Personal Spaces (Muse-style custom spaces) */}
          <section>
            <div className="mb-1.5 flex items-center justify-between px-1.5">
              <span className="text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                {isZh ? '我的专属空间' : 'Personal Spaces'}
              </span>
              <button
                type="button"
                onClick={() => setCreatingSpace((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>{isZh ? '新建' : 'New'}</span>
              </button>
            </div>

            {creatingSpace && (
              <div className="mb-2 space-y-2 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2.5">
                <input
                  type="text"
                  value={newSpaceTitle}
                  onChange={(e) => setNewSpaceTitle(e.target.value)}
                  placeholder={isZh ? '空间名称，如：阿语精读 / 每日复盘' : 'Space title, e.g. Daily Review'}
                  className="h-8 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-[12px] text-[var(--i2-text)] outline-none"
                />
                <textarea
                  rows={2}
                  value={newSpacePrompt}
                  onChange={(e) => setNewSpacePrompt(e.target.value)}
                  placeholder={isZh ? '点开这个空间时要它自动做什么…' : 'What should AI do when launching this space…'}
                  className="w-full resize-none rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 text-[12px] text-[var(--i2-text)] outline-none"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreatingSpace(false)}
                    className="rounded-lg px-2.5 py-1 text-[11.5px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                  >
                    {isZh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNewSpace}
                    disabled={!newSpaceTitle.trim() || !newSpacePrompt.trim()}
                    className="rounded-lg bg-[var(--i2-gray-900)] px-3 py-1 text-[11.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                  >
                    {isZh ? '保存空间' : 'Save'}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-0.5">
              {spaces.map((sp) => (
                <div
                  key={sp.id}
                  className="group flex items-center gap-1 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--i2-fill-secondary)]/70"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onLaunchSpace(sp);
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left cursor-pointer"
                  >
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--i2-brand)] opacity-85" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-[var(--i2-text)]">{sp.title}</div>
                      <div className="truncate text-[11px] text-[var(--i2-text-tertiary)]">{sp.subtitle}</div>
                    </div>
                  </button>
                  {!sp.builtIn && (
                    <button
                      type="button"
                      onClick={() => onDeleteSpace(sp.id)}
                      aria-label={isZh ? '删除空间' : 'Delete space'}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] opacity-0 group-hover:opacity-100 hover:text-[var(--i2-danger,#dc2626)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Multi-Thread History */}
          <section className="space-y-3 border-t border-[var(--i2-border)] pt-3.5">
            {filteredThreads.length === 0 ? (
              <div className="flex flex-col items-center py-6 text-center text-[12px] text-[var(--i2-text-tertiary)]">
                <MessageSquare className="mb-1.5 h-4 w-4 opacity-60" />
                <span>{search.trim() ? (isZh ? '未找到匹配对话' : 'No matching threads') : isZh ? '开始聊天后，历史对话会自动保存在这里' : 'Your conversations will appear here'}</span>
              </div>
            ) : (
              <>
                {grouped.pinned.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 pb-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                      {isZh ? '置顶对话' : 'Pinned'}
                    </div>
                    {grouped.pinned.map(renderThreadRow)}
                  </div>
                )}
                {grouped.today.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 pb-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                      {isZh ? '今天' : 'Today'}
                    </div>
                    {grouped.today.map(renderThreadRow)}
                  </div>
                )}
                {grouped.yesterday.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 pb-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                      {isZh ? '昨天' : 'Yesterday'}
                    </div>
                    {grouped.yesterday.map(renderThreadRow)}
                  </div>
                )}
                {grouped.earlier.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 pb-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                      {isZh ? '更早' : 'Earlier'}
                    </div>
                    {grouped.earlier.map(renderThreadRow)}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* Bottom Dock: Thinking Mode + Quiet Workspace Utilities */}
        <div className="shrink-0 space-y-2.5 border-t border-[var(--i2-border)] px-3 py-3 pb-[calc(0.75rem+var(--one-safe-bottom,0px))]">
          {/* Mode selector */}
          <div className="px-1">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
              {isZh ? '回复风格与深度' : 'Mode'}
            </div>
            <div className="flex flex-wrap gap-1">
              {modes.map((m) => {
                const active = capabilityMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectMode(m.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[var(--i2-gray-900)] text-white'
                        : 'bg-[var(--i2-fill-secondary)]/70 text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quiet utility links */}
          <div className="space-y-0.5 border-t border-[var(--i2-border)] pt-2 text-[12.5px]">
            <button
              type="button"
              onClick={() => {
                onOpenBrowser();
                onClose();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                workspaceOpen && workspaceTab === 'browser'
                  ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] font-medium'
                  : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Globe className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '内置小浏览器' : 'Mini Browser'}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenComputer();
                onClose();
              }}
              className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                workspaceOpen && workspaceTab === 'computer'
                  ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] font-medium'
                  : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Laptop className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '内置小电脑与画布' : 'Mini Computer'}</span>
              </span>
              {workspaceFileCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                  {workspaceFileCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleMemory();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <Brain className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '长期记忆' : 'Memory'}</span>
              </span>
              {memoryCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                  {memoryCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenStudio();
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <Cpu className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '能力目录与执行追踪' : 'Capabilities & Traces'}</span>
              </span>
              <span className="font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">⌘.</span>
            </button>

            {agentRuntimeEnabled && (
              <button
                type="button"
                onClick={() => {
                  onOpenAgentWorkspace();
                  onClose();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <Bot className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '后台自主任务与定时' : 'Background Tasks'}</span>
              </button>
            )}

            {hasMessages && (
              <button
                type="button"
                onClick={() => {
                  onExportMarkdown();
                  onClose();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '导出当前对话' : 'Export Markdown'}</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  onOpenAdmin();
                  onClose();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '管理控制台' : 'Admin Console'}</span>
              </button>
            )}

            {onBack && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onBack();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{isZh ? '返回庭院' : 'Back to Home'}</span>
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};

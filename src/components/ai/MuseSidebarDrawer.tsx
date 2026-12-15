import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  Compass,
  Cpu,
  Download,
  Globe,
  Laptop,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  Pin,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { MuseMode, MusePersonalSpace, MuseSurface, MuseThread } from '../../utils/museThreads.ts';

interface MuseSidebarDrawerProps {
  open: boolean;
  /** 'docked' renders as persistent desktop left rail; 'drawer' renders as mobile/overlay glass drawer */
  variant?: 'drawer' | 'docked';
  isZh: boolean;
  companionName: string;
  activeSurface: MuseSurface;
  activeSpaceId: string | null;
  currentSessionId: string;
  threads: MuseThread[];
  spaces: MusePersonalSpace[];
  capabilityMode: MuseMode;
  modes: Array<{ id: MuseMode; label: string }>;
  workspaceOpen: boolean;
  workspaceTab: string;
  workspaceFileCount: number;
  memoryCount: number;
  unreadFeedCount?: number;
  activeGoalsCount?: number;
  hasMessages: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onSelectSurface: (surface: MuseSurface) => void;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onTogglePinThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onOpenSpace: (space: MusePersonalSpace) => void;
  onDeleteSpace: (spaceId: string) => void;
  onSelectMode: (mode: MuseMode) => void;
  onOpenBrowser: () => void;
  onOpenComputer: () => void;
  onOpenStudio: () => void;
  onExportMarkdown: () => void;
  onOpenAdmin: () => void;
  onBack?: () => void;
}

function groupLabel(ts: number): 'today' | 'yesterday' | 'earlier' {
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
  variant = 'drawer',
  isZh,
  companionName,
  activeSurface,
  activeSpaceId,
  currentSessionId,
  threads,
  spaces,
  capabilityMode,
  modes,
  workspaceOpen,
  workspaceTab,
  workspaceFileCount,
  memoryCount,
  unreadFeedCount = 0,
  activeGoalsCount = 0,
  hasMessages,
  isAdmin,
  onClose,
  onSelectSurface,
  onNewChat,
  onSelectThread,
  onTogglePinThread,
  onDeleteThread,
  onOpenSpace,
  onDeleteSpace,
  onSelectMode,
  onOpenBrowser,
  onOpenComputer,
  onOpenStudio,
  onExportMarkdown,
  onOpenAdmin,
  onBack,
}) => {
  const [search, setSearch] = useState('');
  const isDrawer = variant === 'drawer';

  useEffect(() => {
    if (!open || !isDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isDrawer, onClose]);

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
        const g = groupLabel(t.updatedAt);
        if (g === 'today') today.push(t);
        else if (g === 'yesterday') yesterday.push(t);
        else earlier.push(t);
      }
    }
    return { pinned, today, yesterday, earlier };
  }, [filteredThreads]);

  const pinnedSpaces = useMemo(
    () => spaces.filter((s) => s.pinned || s.html).slice(0, 6),
    [spaces]
  );

  if (!open) return null;

  const closeIfDrawer = () => {
    if (isDrawer) onClose();
  };

  const navSurfaces: Array<{
    id: MuseSurface;
    label: string;
    icon: React.ComponentType<any>;
    badge?: number;
    highlight?: boolean;
  }> = [
    { id: 'chat', label: isZh ? '对话' : 'Chat', icon: MessageSquare },
    {
      id: 'feed',
      label: isZh ? '动态与灵感' : 'Feed & Ideas',
      icon: Compass,
      badge: unreadFeedCount,
      highlight: unreadFeedCount > 0,
    },
    {
      id: 'goals',
      label: isZh ? '目标与多智能体' : 'Goals & Agents',
      icon: Target,
      badge: activeGoalsCount,
      highlight: activeGoalsCount > 0,
    },
    { id: 'spaces', label: isZh ? '专属空间' : 'Spaces', icon: LayoutGrid, badge: spaces.length },
    { id: 'vm', label: isZh ? '云端电脑与哨兵' : 'Cloud VM & Sentinel', icon: Shield },
  ];

  const renderThreadRow = (t: MuseThread) => {
    const active = activeSurface === 'chat' && t.id === currentSessionId;
    return (
      <div
        key={t.id}
        className={`group flex items-center gap-1 rounded-xl px-2.5 py-1.5 transition-colors ${
          active
            ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]'
            : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/60 hover:text-[var(--i2-text)]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onSelectThread(t.id);
            onSelectSurface('chat');
            closeIfDrawer();
          }}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <div className="truncate text-[12.5px] font-medium leading-snug text-[var(--i2-text)]">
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
            className={`flex h-6 w-6 items-center justify-center rounded-lg hover:bg-[var(--i2-bg)] cursor-pointer ${
              t.pinned ? 'text-[var(--i2-brand)]' : 'text-[var(--i2-text-tertiary)]'
            }`}
          >
            <Pin className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteThread(t.id)}
            aria-label={isZh ? '删除对话' : 'Delete'}
            className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-bg)] hover:text-[var(--i2-danger,#dc2626)] cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const sidebarContent = (
    <aside
      className={`one-ai-sidebar flex h-full flex-col border-r border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)] ${
        isDrawer ? 'w-[min(86vw,324px)]' : 'w-[248px] shrink-0'
      }`}
    >
      {/* Top Row */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 px-4 pb-3 ${
          isDrawer ? 'pt-[calc(1rem+var(--one-safe-top,0px))]' : 'pt-4'
        }`}
      >
        <div className="min-w-0">
          <div className="truncate text-[14.5px] font-semibold tracking-tight text-[var(--i2-text)]">
            {companionName}
          </div>
          <div className="text-[11px] text-[var(--i2-text-tertiary)]">
            {isZh ? 'ONE AI 中心' : 'ONE AI Center'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? '收起侧栏' : 'Collapse sidebar'}
          title={isZh ? '收起侧栏' : 'Collapse sidebar'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
        >
          {isDrawer ? <X className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      {/* Primary CTA: New Chat */}
      <div className="shrink-0 px-3.5 pb-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onSelectSurface('chat');
            closeIfDrawer();
          }}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isZh ? '新对话' : 'New Conversation'}</span>
        </button>
      </div>

      {/* Scrollable Body: 5 Core Muse Surfaces + Pinned Spaces + Threads */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {/* Core Muse Surfaces Navigation */}
        <nav className="space-y-0.5" aria-label={isZh ? 'AI 中心核心模块' : 'AI Center Surfaces'}>
          {navSurfaces.map((item) => {
            const Icon = item.icon;
            const active = activeSurface === item.id && !(item.id === 'spaces' && activeSpaceId);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSurface(item.id);
                  closeIfDrawer();
                }}
                data-active={active}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--i2-fill-secondary)] font-medium text-[var(--i2-text)]'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/60 hover:text-[var(--i2-text)]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-[var(--i2-brand)]' : 'opacity-75'}`} />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={
                      item.highlight
                        ? 'rounded-full bg-[var(--i2-brand-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-[var(--i2-brand)]'
                        : 'font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]'
                    }
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Pinned Generative UI Spaces */}
        <section className="border-t border-[var(--i2-border)] pt-3">
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-[11px] font-medium text-[var(--i2-text-tertiary)]">
              {isZh ? '固定空间 · Spaces' : 'Pinned Spaces'}
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectSurface('spaces');
                closeIfDrawer();
              }}
              className="inline-flex items-center gap-0.5 text-[11px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? '定制' : 'Build'}</span>
            </button>
          </div>
          <div className="space-y-0.5">
            {pinnedSpaces.map((sp) => {
              const isSelectedSpace = activeSurface === 'spaces' && activeSpaceId === sp.id;
              return (
                <div
                  key={sp.id}
                  className={`group flex items-center gap-1 rounded-xl px-2.5 py-1.5 transition-colors ${
                    isSelectedSpace
                      ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                      : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/60 hover:text-[var(--i2-text)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenSpace(sp);
                      closeIfDrawer();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--i2-brand)] opacity-85" />
                    <span className="truncate text-[12.5px] font-medium">{sp.title}</span>
                  </button>
                  {!sp.builtIn && (
                    <button
                      type="button"
                      onClick={() => onDeleteSpace(sp.id)}
                      aria-label={isZh ? '删除空间' : 'Delete space'}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] opacity-0 group-hover:opacity-100 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Searchable Multi-Thread History */}
        <section className="space-y-2.5 border-t border-[var(--i2-border)] pt-3">
          <div className="relative px-0.5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? '搜索历史对话…' : 'Search threads…'}
              className="h-8 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] pl-8 pr-2.5 text-[12px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none focus:border-[var(--i2-border-strong)]"
            />
          </div>

          {filteredThreads.length === 0 ? (
            <div className="px-2 py-3 text-[11.5px] text-[var(--i2-text-tertiary)]">
              {search.trim()
                ? isZh ? '未找到匹配对话' : 'No matching threads'
                : isZh ? '历史对话会自动保存在这里' : 'Recent threads appear here'}
            </div>
          ) : (
            <>
              {grouped.pinned.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-[10.5px] font-medium text-[var(--i2-text-tertiary)]">
                    {isZh ? '置顶' : 'Pinned'}
                  </div>
                  {grouped.pinned.map(renderThreadRow)}
                </div>
              )}
              {grouped.today.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-[10.5px] font-medium text-[var(--i2-text-tertiary)]">
                    {isZh ? '今天' : 'Today'}
                  </div>
                  {grouped.today.map(renderThreadRow)}
                </div>
              )}
              {grouped.yesterday.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-[10.5px] font-medium text-[var(--i2-text-tertiary)]">
                    {isZh ? '昨天' : 'Yesterday'}
                  </div>
                  {grouped.yesterday.map(renderThreadRow)}
                </div>
              )}
              {grouped.earlier.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-[10.5px] font-medium text-[var(--i2-text-tertiary)]">
                    {isZh ? '更早' : 'Earlier'}
                  </div>
                  {grouped.earlier.map(renderThreadRow)}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Bottom Quiet Utility Dock */}
      <div
        className={`shrink-0 space-y-2 border-t border-[var(--i2-border)] px-3 py-2.5 ${
          isDrawer ? 'pb-[calc(0.75rem+var(--one-safe-bottom,0px))]' : ''
        }`}
      >
        <div className="flex flex-wrap gap-1 px-0.5">
          {modes.map((m) => {
            const active = capabilityMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMode(m.id)}
                className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

        <div className="space-y-0.5 border-t border-[var(--i2-border)] pt-2 text-[12px]">
          <button
            type="button"
            onClick={() => {
              onOpenBrowser();
              closeIfDrawer();
            }}
            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
              workspaceOpen && workspaceTab === 'browser'
                ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] font-medium'
                : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Globe className="h-3.5 w-3.5 opacity-80" />
              <span>{isZh ? '云端真浏览器' : 'Live Cloud Browser'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenComputer();
              closeIfDrawer();
            }}
            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
              workspaceOpen && workspaceTab === 'computer'
                ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] font-medium'
                : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <Laptop className="h-3.5 w-3.5 opacity-80" />
              <span>{isZh ? '内置小电脑' : 'Mini Computer'}</span>
            </span>
            {workspaceFileCount > 0 && (
              <span className="font-mono text-[10.5px] tabular-nums text-[var(--i2-text-tertiary)]">
                {workspaceFileCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenStudio();
              closeIfDrawer();
            }}
            className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Cpu className="h-3.5 w-3.5 opacity-80" />
              <span>{isZh ? '工具目录与追踪' : 'Tools & Traces'}</span>
            </span>
            <span className="font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">⌘.</span>
          </button>

          {memoryCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onSelectSurface('vm');
                closeIfDrawer();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 opacity-80" />
                <span>{isZh ? '主动记忆库' : 'Active Memory'}</span>
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-[var(--i2-text-tertiary)]">
                {memoryCount}
              </span>
            </button>
          )}

          {hasMessages && (
            <button
              type="button"
              onClick={() => {
                onExportMarkdown();
                closeIfDrawer();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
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
                closeIfDrawer();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 opacity-80" />
              <span>{isZh ? '管理控制台' : 'Admin Console'}</span>
            </button>
          )}

          {onBack && (
            <button
              type="button"
              onClick={() => {
                closeIfDrawer();
                onBack();
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{isZh ? '返回庭院' : 'Back to Home'}</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  if (!isDrawer) {
    return sidebarContent;
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex bg-black/28 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? 'ONE AI 中心导航' : 'ONE AI Center Navigation'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {sidebarContent}
    </div>
  );
};

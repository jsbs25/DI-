import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  ChevronLeft,
  Compass,
  Cpu,
  Download,
  Eye,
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
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { MuseMode, MusePersonalSpace, MuseSurface, MuseThread } from '../../utils/museThreads.ts';

interface MuseSidebarDrawerProps {
  open: boolean;
  /** 'docked' renders as persistent desktop left rail; 'drawer' renders as mobile/overlay slide-in */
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
  onOpenViewport?: () => void;
  onOpenMemoryLedger?: () => void;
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
  onOpenBrowser,
  onOpenComputer,
  onOpenStudio,
  onOpenViewport,
  onOpenMemoryLedger,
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
    index: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    accent?: boolean;
  }> = [
    { id: 'chat', index: '01', label: isZh ? '对话台' : 'Dialogue', icon: MessageSquare },
    {
      id: 'feed',
      index: '02',
      label: isZh ? '动态与灵感' : 'Feed & Ideas',
      icon: Compass,
      count: unreadFeedCount,
      accent: unreadFeedCount > 0,
    },
    {
      id: 'goals',
      index: '03',
      label: isZh ? '目标与协作' : 'Goals & Agents',
      icon: Target,
      count: activeGoalsCount,
      accent: activeGoalsCount > 0,
    },
    {
      id: 'spaces',
      index: '04',
      label: isZh ? '专属空间' : 'Spaces',
      icon: LayoutGrid,
      count: spaces.length,
    },
    {
      id: 'vm',
      index: '05',
      label: isZh ? '云端工作区' : 'Cloud Workspace',
      icon: Shield,
    },
  ];

  const renderThreadRow = (t: MuseThread) => {
    const active = activeSurface === 'chat' && t.id === currentSessionId;
    return (
      <div
        key={t.id}
        className={`group flex items-center gap-1 border-b border-[#E4E4E0]/60 px-2 py-2 transition-colors ${
          active
            ? 'bg-[#FFFFFF] text-[#111111]'
            : 'text-[#6B6B68] hover:bg-[#FFFFFF]/70 hover:text-[#111111]'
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
          <div className="flex items-center gap-1.5">
            {active && <span className="inline-block h-1.5 w-1.5 shrink-0 bg-[#FF4F00]" aria-hidden="true" />}
            <span className={`truncate text-[12.5px] leading-snug ${active ? 'font-medium text-[#111111]' : 'text-[#111111]/85'}`}>
              {t.title}
            </span>
          </div>
          {t.preview && (
            <div className="mt-0.5 truncate text-[11px] text-[#6B6B68]">
              {t.preview}
            </div>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => onTogglePinThread(t.id)}
            aria-label={t.pinned ? (isZh ? '取消置顶' : 'Unpin') : isZh ? '置顶对话' : 'Pin'}
            className={`flex h-7 w-7 items-center justify-center transition-colors hover:text-[#111111] cursor-pointer ${
              t.pinned ? 'text-[#FF4F00]' : 'text-[#6B6B68]'
            }`}
          >
            <Pin className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteThread(t.id)}
            aria-label={isZh ? '删除对话' : 'Delete'}
            className="flex h-7 w-7 items-center justify-center text-[#6B6B68] transition-colors hover:text-[#FF4F00] cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  const sidebarContent = (
    <aside
      className={`flex h-full flex-col border-r border-[#E4E4E0] bg-[#F7F7F5] text-[#111111] ${
        isDrawer ? 'w-[min(86vw,304px)] bg-[#FFFFFF]' : 'w-[248px] shrink-0'
      }`}
    >
      {/* Swiss Top Index Header */}
      <div
        className={`flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#E4E4E0] px-4 ${
          isDrawer ? 'pt-[var(--one-safe-top,0px)]' : ''
        }`}
      >
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-[13px] font-semibold tracking-[0.06em] text-[#111111] whitespace-nowrap">
            ONE AI
          </span>
          <span className="text-[11px] text-[#6B6B68] truncate">
            {companionName}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={isZh ? '收起侧栏' : 'Collapse sidebar'}
          title={isZh ? '收起侧栏' : 'Collapse sidebar'}
          className="flex h-8 w-8 shrink-0 items-center justify-center border border-transparent text-[#6B6B68] transition-colors hover:border-[#E4E4E0] hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
        >
          {isDrawer ? <X className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      {/* Primary Action: New Dialogue */}
      <div className="shrink-0 border-b border-[#E4E4E0] p-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onSelectSurface('chat');
            closeIfDrawer();
          }}
          className="flex h-9 w-full items-center justify-center gap-2 bg-[#111111] px-3 text-[12.5px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#FF4F00] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isZh ? '新建对话' : 'New Dialogue'}</span>
        </button>
      </div>

      {/* Scrollable Swiss Directory */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Section 01: Core Surfaces */}
        <nav
          className="border-b border-[#E4E4E0] py-1.5"
          aria-label={isZh ? 'AI 中心核心模块' : 'AI Center Surfaces'}
        >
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
                className={`flex w-full items-center justify-between px-4 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FFFFFF] font-medium text-[#111111]'
                    : 'text-[#6B6B68] hover:bg-[#FFFFFF]/70 hover:text-[#111111]'
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-2.5">
                  <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-[#FF4F00]' : 'text-[#6B6B68]/70'}`}>
                    {item.index}
                  </span>
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#FF4F00]' : 'text-[#6B6B68]'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      item.accent ? 'font-medium text-[#FF4F00]' : 'text-[#6B6B68]'
                    }`}
                  >
                    {item.count > 99 ? '99+' : String(item.count).padStart(2, '0')}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Section 02: Pinned Spaces */}
        <section className="border-b border-[#E4E4E0] px-3 py-3">
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-medium text-[#6B6B68]">
              {isZh ? '固定空间' : 'Pinned Spaces'}
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectSurface('spaces');
                closeIfDrawer();
              }}
              className="inline-flex items-center gap-0.5 text-[11px] text-[#6B6B68] transition-colors hover:text-[#FF4F00] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? '定制' : 'New'}</span>
            </button>
          </div>
          {pinnedSpaces.length === 0 ? (
            <div className="px-1 py-1 text-[11.5px] text-[#6B6B68]/80">
              {isZh ? '暂无固定微应用空间' : 'No pinned spaces yet'}
            </div>
          ) : (
            <div className="divide-y divide-[#E4E4E0]/50">
              {pinnedSpaces.map((sp) => {
                const isSelectedSpace = activeSurface === 'spaces' && activeSpaceId === sp.id;
                return (
                  <div
                    key={sp.id}
                    className={`group flex items-center gap-1 px-1.5 py-1.5 transition-colors ${
                      isSelectedSpace
                        ? 'bg-[#FFFFFF] text-[#FF4F00]'
                        : 'text-[#111111]/85 hover:bg-[#FFFFFF]/70 hover:text-[#111111]'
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
                      <span
                        className={`inline-block h-1.5 w-1.5 shrink-0 ${
                          isSelectedSpace ? 'bg-[#FF4F00]' : 'bg-[#111111]/30'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[12px] font-medium">{sp.title}</span>
                    </button>
                    {!sp.builtIn && (
                      <button
                        type="button"
                        onClick={() => onDeleteSpace(sp.id)}
                        aria-label={isZh ? '删除空间' : 'Delete space'}
                        className="flex h-6 w-6 shrink-0 items-center justify-center text-[#6B6B68] opacity-0 group-hover:opacity-100 hover:text-[#FF4F00] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 03: Searchable Dialogue History */}
        <section className="px-3 py-3">
          <div className="mb-2 flex items-center border-b border-[#E4E4E0] pb-1.5">
            <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-[#6B6B68]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? '检索历史对话…' : 'Search dialogues…'}
              className="w-full bg-transparent text-[12px] text-[#111111] placeholder:text-[#6B6B68] outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="ml-1 text-[11px] text-[#6B6B68] hover:text-[#FF4F00] cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {filteredThreads.length === 0 ? (
            <div className="px-1 py-3 text-[11.5px] text-[#6B6B68]">
              {search.trim()
                ? isZh ? '未找到匹配对话' : 'No matching dialogues'
                : isZh ? '历史对话会自动归档于此' : 'Recent dialogues appear here'}
            </div>
          ) : (
            <div className="space-y-3">
              {grouped.pinned.length > 0 && (
                <div>
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-[#6B6B68]">
                    {isZh ? '置顶' : 'Pinned'}
                  </div>
                  {grouped.pinned.map(renderThreadRow)}
                </div>
              )}
              {grouped.today.length > 0 && (
                <div>
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-[#6B6B68]">
                    {isZh ? '今天' : 'Today'}
                  </div>
                  {grouped.today.map(renderThreadRow)}
                </div>
              )}
              {grouped.yesterday.length > 0 && (
                <div>
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-[#6B6B68]">
                    {isZh ? '昨天' : 'Yesterday'}
                  </div>
                  {grouped.yesterday.map(renderThreadRow)}
                </div>
              )}
              {grouped.earlier.length > 0 && (
                <div>
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-[#6B6B68]">
                    {isZh ? '更早' : 'Earlier'}
                  </div>
                  {grouped.earlier.map(renderThreadRow)}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Section 04: Precision Tools & Drawers Footer */}
      <div
        className={`shrink-0 border-t border-[#E4E4E0] bg-[#F7F7F5] py-1.5 text-[12px] ${
          isDrawer ? 'pb-[calc(0.5rem+var(--one-safe-bottom,0px))]' : ''
        }`}
      >
        {onOpenViewport && (
          <button
            type="button"
            onClick={() => {
              onOpenViewport();
              closeIfDrawer();
            }}
            className="flex w-full items-center justify-between px-4 py-1.5 text-left text-[#6B6B68] transition-colors hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Eye className="h-3.5 w-3.5" />
              <span>{isZh ? '可见浏览器视窗' : 'Computer Use Viewport'}</span>
            </span>
          </button>
        )}

        {onOpenMemoryLedger && (
          <button
            type="button"
            onClick={() => {
              onOpenMemoryLedger();
              closeIfDrawer();
            }}
            className="flex w-full items-center justify-between px-4 py-1.5 text-left text-[#6B6B68] transition-colors hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <BookMarked className="h-3.5 w-3.5" />
              <span>{isZh ? '长期记忆账簿' : 'Memory Ledger'}</span>
            </span>
            {memoryCount > 0 && (
              <span className="font-mono text-[10.5px] tabular-nums text-[#6B6B68]">
                {String(memoryCount).padStart(2, '0')}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenBrowser();
            closeIfDrawer();
          }}
          className={`flex w-full items-center justify-between px-4 py-1.5 text-left transition-colors cursor-pointer ${
            workspaceOpen && workspaceTab === 'browser'
              ? 'bg-[#FFFFFF] font-medium text-[#FF4F00]'
              : 'text-[#6B6B68] hover:bg-[#FFFFFF] hover:text-[#111111]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <Globe className="h-3.5 w-3.5" />
            <span>{isZh ? '云端真浏览器' : 'Cloud Browser'}</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenComputer();
            closeIfDrawer();
          }}
          className={`flex w-full items-center justify-between px-4 py-1.5 text-left transition-colors cursor-pointer ${
            workspaceOpen && workspaceTab === 'computer'
              ? 'bg-[#FFFFFF] font-medium text-[#FF4F00]'
              : 'text-[#6B6B68] hover:bg-[#FFFFFF] hover:text-[#111111]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <Laptop className="h-3.5 w-3.5" />
            <span>{isZh ? '内置小电脑' : 'Mini Computer'}</span>
          </span>
          {workspaceFileCount > 0 && (
            <span className="font-mono text-[10.5px] tabular-nums text-[#6B6B68]">
              {String(workspaceFileCount).padStart(2, '0')}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenStudio();
            closeIfDrawer();
          }}
          className="flex w-full items-center justify-between px-4 py-1.5 text-left text-[#6B6B68] transition-colors hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5" />
            <span>{isZh ? '工具目录与追踪' : 'Tools & Traces'}</span>
          </span>
          <span className="font-mono text-[10px] text-[#6B6B68]">⌘.</span>
        </button>

        {hasMessages && (
          <button
            type="button"
            onClick={() => {
              onExportMarkdown();
              closeIfDrawer();
            }}
            className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-[#6B6B68] transition-colors hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{isZh ? '导出 Markdown' : 'Export Markdown'}</span>
          </button>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              onOpenAdmin();
              closeIfDrawer();
            }}
            className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-[#6B6B68] transition-colors hover:bg-[#FFFFFF] hover:text-[#111111] cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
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
            className="mt-1 flex w-full items-center gap-2 border-t border-[#E4E4E0] px-4 pt-2 pb-1 text-left text-[#6B6B68] transition-colors hover:text-[#111111] cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回庭院' : 'Back to Home'}</span>
          </button>
        )}
      </div>
    </aside>
  );

  if (!isDrawer) {
    return sidebarContent;
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex bg-black/30"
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

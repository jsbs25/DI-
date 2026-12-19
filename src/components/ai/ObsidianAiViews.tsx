import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Brain,
  Check,
  Code2,
  Download,
  Globe,
  Laptop,
  Mic,
  Moon,
  PanelLeftOpen,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type { MuseThread } from '../../utils/museThreads';
import { EDITORIAL_SERIF_FONT } from '../shared/ObsidianAmbientCanvases';

export type ObsidianAiStylePreset = 'balanced' | 'deep' | 'editorial' | 'code';

export interface ObsidianPromptTemplate {
  id: string;
  categoryEn: string;
  titleZh: string;
  titleEn: string;
  descriptionZh: string;
  descriptionEn: string;
  stylePreset: ObsidianAiStylePreset;
  modeLabelZh: string;
  modeLabelEn: string;
  promptZh: string;
  promptEn: string;
}

export const OBSIDIAN_PROMPT_TEMPLATES: ObsidianPromptTemplate[] = [
  {
    id: 'deep-qa',
    categoryEn: 'Analysis',
    titleZh: '深度问答',
    titleEn: 'First-Principles Analysis',
    descriptionZh: '从第一性原理剖析概念、现象或商业命题，输出清晰的多层框架。',
    descriptionEn: 'Dissect a concept or business question from first principles into a clear layered framework.',
    stylePreset: 'deep',
    modeLabelZh: '深度思考',
    modeLabelEn: 'Deep Think',
    promptZh: '请从第一性原理出发，为我深度剖析以下主题的核心逻辑、常见误区与关键洞察：\n\n【在此输入主题】',
    promptEn: 'Analyze the following topic from first principles—covering core mechanics, blind spots, and key insights:\n\n[Enter topic here]',
  },
  {
    id: 'editorial-polish',
    categoryEn: 'Editorial',
    titleZh: '文章精修',
    titleEn: 'Editorial Polish',
    descriptionZh: '去除冗余与陈词滥调，提升文字的质感、节奏感与呼吸空间。',
    descriptionEn: 'Remove clutter and clichés to elevate prose rhythm, clarity, and editorial presence.',
    stylePreset: 'editorial',
    modeLabelZh: '文学润色',
    modeLabelEn: 'Editorial',
    promptZh: '请以高级编辑视角精修以下文字，保留原意的同时去除冗余与套话，提升节奏感与表现力：\n\n【在此粘贴文本】',
    promptEn: 'Refine the following text as a senior editor—preserving intent while elevating precision, cadence, and clarity:\n\n[Paste text here]',
  },
  {
    id: 'language-coach',
    categoryEn: 'Language',
    titleZh: '外语陪练',
    titleEn: 'Bilingual Coach',
    descriptionZh: '进行自然地道的外语对话练习，温和纠正表达并提供更优说法。',
    descriptionEn: 'Practice natural bilingual conversation with gentle corrections and idiomatic alternatives.',
    stylePreset: 'balanced',
    modeLabelZh: '平衡',
    modeLabelEn: 'Balanced',
    promptZh: '请担任我的地道外语对话陪练。接下来我用目标语言与你交流，请先自然回应，再在末尾温和指出可优化的措辞并给出更地道的表达。\n\n我想练习的主题是：【在此输入场景或语言】',
    promptEn: 'Act as my natural language partner. Reply naturally first, then gently suggest more idiomatic phrasing at the end.\n\nTopic & target language: [Enter scenario]',
  },
  {
    id: 'system-arch',
    categoryEn: 'Systems',
    titleZh: '架构设计',
    titleEn: 'System Architecture',
    descriptionZh: '梳理模块边界、数据流、状态管理与性能权衡，给出可执行蓝图。',
    descriptionEn: 'Map module boundaries, data flows, state ownership, and performance trade-offs into an actionable blueprint.',
    stylePreset: 'code',
    modeLabelZh: '代码架构',
    modeLabelEn: 'Architecture',
    promptZh: '请为以下系统/功能设计一份清晰可落地的技术架构方案，涵盖模块划分、数据流、关键权衡与边界条件：\n\n【在此描述需求】',
    promptEn: 'Design a clean, production-ready architecture covering module boundaries, data flow, trade-offs, and edge cases for:\n\n[Describe system requirements]',
  },
  {
    id: 'ideation',
    categoryEn: 'Ideation',
    titleZh: '头脑风暴',
    titleEn: 'Divergent Ideation',
    descriptionZh: '发散出不落俗套的创意方向，并按可行性与独特性进行轻量筛选。',
    descriptionEn: 'Generate non-obvious creative directions and lightly rank them by originality and feasibility.',
    stylePreset: 'balanced',
    modeLabelZh: '平衡',
    modeLabelEn: 'Balanced',
    promptZh: '围绕以下目标，请发散出 5 个不落俗套的创意方向，并简明对比每个方向的独特性与落地难度：\n\n【在此输入创意命题】',
    promptEn: 'Generate 5 non-obvious creative directions for the goal below, contrasting originality and execution feasibility:\n\n[Enter creative brief]',
  },
  {
    id: 'synthesis',
    categoryEn: 'Synthesis',
    titleZh: '摘要提炼',
    titleEn: 'Executive Synthesis',
    descriptionZh: '将长文本浓缩为核心论点、关键事实与可立即执行的行动项。',
    descriptionEn: 'Distill long material into core theses, verified facts, and immediately actionable next steps.',
    stylePreset: 'deep',
    modeLabelZh: '深度思考',
    modeLabelEn: 'Deep Think',
    promptZh: '请将以下长文浓缩为三部分：① 一句话核心论点；② 3–5 条关键事实；③ 可立即执行的行动清单：\n\n【在此粘贴内容】',
    promptEn: 'Distill the material below into: (1) one-line core thesis, (2) 3–5 key facts, and (3) immediate action items:\n\n[Paste content here]',
  },
];

/* -------------------------------------------------------------------------- */
/*  Prompt Studio View (指令工坊)                                             */
/* -------------------------------------------------------------------------- */
export const ObsidianPromptStudioView: React.FC<{
  isZh: boolean;
  onSelectTemplate: (tpl: ObsidianPromptTemplate) => void;
}> = ({ isZh, onSelectTemplate }) => {
  return (
    <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-24 sm:px-8 sm:pt-10 lg:pb-12">
      <div className="mx-auto w-full max-w-5xl">
        <header className="mb-8 max-w-2xl sm:mb-10">
          <div className="mb-2 text-[11.5px] font-medium tracking-[0.2em] text-[var(--obs-text-muted)]">
            {isZh ? 'Prompt Studio' : 'Prompt Studio'}
          </div>
          <h1
            className="text-[32px] font-normal tracking-[-0.015em] text-[var(--obs-text)] sm:text-[42px]"
            style={{ fontFamily: EDITORIAL_SERIF_FONT, textWrap: 'balance' }}
          >
            {isZh ? '指令工坊' : 'Prompt Studio'}
          </h1>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-[var(--obs-text-secondary)] sm:text-[15.5px]">
            {isZh
              ? '精选的一键工作流。轻点任意卡片，将结构化提示词填入对话框。'
              : 'Curated one-tap workflows. Select any card to load its structured prompt into your dialogue.'}
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {OBSIDIAN_PROMPT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelectTemplate(tpl)}
              className="group flex flex-col justify-between rounded-[24px] border border-[var(--obs-border)] bg-[var(--obs-surface)] p-6 text-left backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--obs-border-strong)] hover:bg-[var(--obs-surface-hover)] cursor-pointer"
            >
              <div>
                {/* Clean Unboxed Metadata Line (Zero-Pill Discipline) */}
                <div className="mb-4 flex items-center justify-between gap-3 text-[11.5px] tracking-[0.12em]">
                  <span className="font-medium text-[var(--obs-accent)]">
                    {tpl.categoryEn}
                  </span>
                  <span className="text-[var(--obs-text-muted)]">
                    {isZh ? tpl.modeLabelZh : tpl.modeLabelEn}
                  </span>
                </div>

                <h2 className="text-[19px] font-medium tracking-[-0.01em] text-[var(--obs-text)]">
                  {isZh ? tpl.titleZh : tpl.titleEn}
                </h2>
                <p className="mt-2.5 text-[13.5px] leading-[1.68] text-[var(--obs-text-secondary)]">
                  {isZh ? tpl.descriptionZh : tpl.descriptionEn}
                </p>
              </div>

              <div className="mt-6 flex items-center gap-2 border-t border-[var(--obs-border)] pt-4 text-[13px] font-medium text-[var(--obs-text-secondary)] transition-colors group-hover:text-[var(--obs-text)]">
                <span>{isZh ? '填入对话' : 'Load into dialogue'}</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-1" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Session Archive View (历史会话)                                           */
/* -------------------------------------------------------------------------- */
function formatSessionDate(ts: number): string {
  try {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

export const ObsidianSessionArchiveView: React.FC<{
  isZh: boolean;
  threads: MuseThread[];
  currentSessionId: string;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, nextTitle: string) => void;
  onDeleteThread: (threadId: string) => void;
}> = ({
  isZh,
  threads,
  currentSessionId,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...threads].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!q) return sorted;
    return sorted.filter(
      (t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.preview || '').toLowerCase().includes(q),
    );
  }, [threads, searchQuery]);

  const commitRename = (id: string) => {
    const trimmed = draftTitle.trim();
    if (trimmed) {
      onRenameThread(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-24 sm:px-8 sm:pt-10 lg:pb-12">
      <div className="mx-auto w-full max-w-3xl">
        <header className="mb-7 sm:mb-8">
          <div className="mb-2 text-[11.5px] font-medium tracking-[0.2em] text-[var(--obs-text-muted)]">
            Session Archive
          </div>
          <h1
            className="text-[32px] font-normal tracking-[-0.015em] text-[var(--obs-text)] sm:text-[42px]"
            style={{ fontFamily: EDITORIAL_SERIF_FONT }}
          >
            {isZh ? '历史会话' : 'Session Archive'}
          </h1>
        </header>

        {/* Search Bar + High-Contrast New Dialogue Button */}
        <div className="mb-6 flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--obs-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isZh ? '搜索会话…' : 'Search sessions…'}
              className="h-11 w-full rounded-full border border-[var(--obs-border)] bg-[var(--obs-surface)] pl-11 pr-4 text-[14px] text-[var(--obs-text)] placeholder:text-[var(--obs-text-muted)] backdrop-blur-md outline-none transition-colors focus:border-[var(--obs-border-strong)]"
            />
          </div>
          <button
            type="button"
            onClick={onNewChat}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-5 text-[13.5px] font-medium transition-opacity hover:opacity-90 active:scale-[0.98] whitespace-nowrap cursor-pointer"
            style={{
              backgroundColor: 'var(--obs-cta-bg)',
              color: 'var(--obs-cta-text)',
            }}
          >
            <Plus className="h-4 w-4" />
            <span>{isZh ? '新对话' : 'New Chat'}</span>
          </button>
        </div>

        {/* Session Cards */}
        {filteredThreads.length === 0 ? (
          <div className="rounded-[24px] border border-[var(--obs-border)] bg-[var(--obs-surface)] px-6 py-12 text-center backdrop-blur-xl">
            <p className="text-[14.5px] text-[var(--obs-text-secondary)]">
              {searchQuery.trim()
                ? isZh
                  ? '未找到匹配的会话记录。'
                  : 'No matching sessions found.'
                : isZh
                  ? '暂无历史会话，开启一段新的对话吧。'
                  : 'No saved sessions yet. Start a new dialogue.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredThreads.map((thread) => {
              const isCurrent = thread.id === currentSessionId;
              const isEditing = editingId === thread.id;
              const count = Array.isArray(thread.messages)
                ? thread.messages.length
                : thread.messageCount || 0;

              return (
                <div
                  key={thread.id}
                  onClick={() => {
                    if (!isEditing) onSelectThread(thread.id);
                  }}
                  className="group flex items-center justify-between gap-4 rounded-[22px] border px-5 py-4 backdrop-blur-xl transition-all duration-200 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--obs-surface)',
                    borderColor: isCurrent ? 'var(--obs-accent)' : 'var(--obs-border)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div
                        className="flex items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={draftTitle}
                          autoFocus
                          onChange={(e) => setDraftTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRename(thread.id);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          className="h-9 flex-1 rounded-xl border border-[var(--obs-border-strong)] bg-[var(--obs-bg)] px-3 text-[14px] text-[var(--obs-text)] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(thread.id)}
                          className="inline-flex h-9 items-center gap-1 rounded-xl px-3 text-[12.5px] font-medium cursor-pointer"
                          style={{
                            backgroundColor: 'var(--obs-cta-bg)',
                            color: 'var(--obs-cta-text)',
                          }}
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{isZh ? '保存' : 'Save'}</span>
                        </button>
                      </div>
                    ) : (
                      <h3 className="truncate text-[16px] font-medium text-[var(--obs-text)]">
                        {thread.title || (isZh ? '未命名对话' : 'Untitled dialogue')}
                      </h3>
                    )}

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[12px] text-[var(--obs-text-muted)] tabular-nums">
                      <span>{formatSessionDate(thread.updatedAt || thread.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{isZh ? `${count} 条消息` : `${count} messages`}</span>
                      {isCurrent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span style={{ color: 'var(--obs-accent)' }}>
                            {isZh ? '当前' : 'Active'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {!isEditing && (
                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(thread.id);
                          setDraftTitle(thread.title || '');
                        }}
                        className="inline-flex min-h-[40px] items-center rounded-full px-3 text-[12.5px] text-[var(--obs-text-secondary)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-text)] whitespace-nowrap cursor-pointer"
                      >
                        {isZh ? '重命名' : 'Rename'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteThread(thread.id)}
                        className="inline-flex min-h-[40px] items-center rounded-full px-3 text-[12.5px] text-[var(--obs-text-muted)] transition-colors hover:bg-[var(--obs-pill-bg)] hover:text-[var(--obs-danger)] whitespace-nowrap cursor-pointer"
                      >
                        {isZh ? '删除' : 'Delete'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Top-Right Power Drawer for AI Center (Zero Feature Loss)                  */
/* -------------------------------------------------------------------------- */
export const ObsidianAiPowerDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  isZh: boolean;
  isAdmin: boolean;
  hasMessages: boolean;
  memoryCount: number;
  unreadFeedCount: number;
  activeGoalsCount: number;
  workspaceFileCount: number;
  onToggleTheme?: () => void;
  onOpenSpaces: () => void;
  onOpenGoals: () => void;
  onOpenFeed: () => void;
  onOpenVm: () => void;
  onOpenBrowser: () => void;
  onOpenComputer: () => void;
  onOpenViewport: () => void;
  onOpenMemoryLedger: () => void;
  onOpenStudioTools: () => void;
  onToggleLiveVoice: () => void;
  onExportMarkdown: () => void;
  onToggleSidebar: () => void;
  onOpenAdmin: () => void;
}> = ({
  open,
  onClose,
  isDark,
  isZh,
  isAdmin,
  hasMessages,
  memoryCount,
  unreadFeedCount,
  activeGoalsCount,
  workspaceFileCount,
  onToggleTheme,
  onOpenSpaces,
  onOpenGoals,
  onOpenFeed,
  onOpenVm,
  onOpenBrowser,
  onOpenComputer,
  onOpenViewport,
  onOpenMemoryLedger,
  onOpenStudioTools,
  onToggleLiveVoice,
  onExportMarkdown,
  onToggleSidebar,
  onOpenAdmin,
}) => {
  if (!open) return null;

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-xs"
      />
      <aside
        className="relative z-10 flex h-full w-full max-w-[330px] flex-col border-l border-[var(--obs-border)] bg-[var(--obs-bg-elevated)] p-5 shadow-2xl"
        style={{ paddingTop: 'calc(var(--one-safe-top, 0px) + 1.25rem)' }}
      >
        <div className="mb-5 flex items-center justify-between">
          <div>
            <div className="text-[11px] tracking-[0.16em] text-[var(--obs-text-muted)]">
              EARTH ONE · AI
            </div>
            <h2
              className="text-[20px] font-medium text-[var(--obs-text)]"
              style={{ fontFamily: EDITORIAL_SERIF_FONT }}
            >
              {isZh ? '扩展工作区与能力' : 'Workspaces & Capabilities'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? '关闭抽屉' : 'Close drawer'}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--obs-border)] text-[var(--obs-text-secondary)] hover:text-[var(--obs-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
          <div className="px-3 pb-1 pt-1 text-[11px] tracking-[0.12em] text-[var(--obs-text-muted)]">
            {isZh ? '智能体与云工作区' : 'Agents & Workspaces'}
          </div>

          <button
            type="button"
            onClick={() => runAndClose(onOpenSpaces)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Code2 className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '专属空间与迷你应用' : 'Personal Spaces'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenGoals)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Bot className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '目标与多智能体协作' : 'Goals & Multi-Agent'}</span>
            </span>
            {activeGoalsCount > 0 && (
              <span className="font-mono text-[12px] text-[var(--obs-accent)] tabular-nums">
                {activeGoalsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenFeed)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Search className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '动态与灵感发现' : 'Feed & Ideas'}</span>
            </span>
            {unreadFeedCount > 0 && (
              <span className="font-mono text-[12px] text-[var(--obs-accent)] tabular-nums">
                {unreadFeedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenBrowser)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Globe className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '实时云浏览器' : 'Live Cloud Browser'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenComputer)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Laptop className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '迷你电脑文件工作区' : 'Mini Computer Files'}</span>
            </span>
            {workspaceFileCount > 0 && (
              <span className="font-mono text-[12px] text-[var(--obs-text-muted)] tabular-nums">
                {workspaceFileCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenVm)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Terminal className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '云端工作区与哨兵' : 'Cloud VM & Sentinel'}</span>
            </span>
          </button>

          <div className="my-2.5 h-px bg-[var(--obs-border)]" />
          <div className="px-3 pb-1 text-[11px] tracking-[0.12em] text-[var(--obs-text-muted)]">
            {isZh ? '记忆、语音与工具' : 'Memory, Voice & Tools'}
          </div>

          <button
            type="button"
            onClick={() => runAndClose(onOpenMemoryLedger)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Brain className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '长期记忆账本' : 'Memory Ledger'}</span>
            </span>
            {memoryCount > 0 && (
              <span className="font-mono text-[12px] text-[var(--obs-text-muted)] tabular-nums">
                {memoryCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onToggleLiveVoice)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Mic className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '实时语音对话' : 'Live Voice Dialogue'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenViewport)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Laptop className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '执行视窗与录屏' : 'Execution Viewport'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onOpenStudioTools)}
            className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <SlidersHorizontal className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '伴侣设置与高级工具' : 'Companion & Studio Settings'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => runAndClose(onToggleSidebar)}
            className="hidden min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] lg:flex cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <PanelLeftOpen className="h-4 w-4 text-[var(--obs-accent)]" />
              <span>{isZh ? '切换左侧目录栏' : 'Toggle Left Catalog Rail'}</span>
            </span>
          </button>

          {hasMessages && (
            <button
              type="button"
              onClick={() => runAndClose(onExportMarkdown)}
              className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Download className="h-4 w-4 text-[var(--obs-accent)]" />
                <span>{isZh ? '导出当前对话 Markdown' : 'Export Dialogue Markdown'}</span>
              </span>
            </button>
          )}

          {isAdmin && (
            <button
              type="button"
              onClick={() => runAndClose(onOpenAdmin)}
              className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Shield className="h-4 w-4 text-[var(--obs-accent)]" />
                <span>{isZh ? '管理控制台' : 'Admin Console'}</span>
              </span>
            </button>
          )}

          {onToggleTheme && (
            <>
              <div className="my-2.5 h-px bg-[var(--obs-border)]" />
              <button
                type="button"
                onClick={onToggleTheme}
                className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-3.5 text-left text-[13.5px] text-[var(--obs-text)] transition-colors hover:bg-[var(--obs-pill-bg)] cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  {isDark ? (
                    <Sun className="h-4 w-4 text-[var(--obs-accent)]" />
                  ) : (
                    <Moon className="h-4 w-4 text-[var(--obs-accent)]" />
                  )}
                  <span>
                    {isDark
                      ? isZh
                        ? '切换为素瓷浅色'
                        : 'Switch to Porcelain Light'
                      : isZh
                        ? '切换为黑曜石暗色'
                        : 'Switch to Obsidian Dark'}
                  </span>
                </span>
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

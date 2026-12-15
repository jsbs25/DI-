import React, { useState } from 'react';
import {
  BookMarked,
  Check,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Headphones,
  Languages,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Moon,
  Plus,
  QrCode,
  Radio,
  Search,
  Send,
  Sparkles,
  Sun,
  Trash2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import type {
  AudioControlState,
  InterpreterDocument,
  InterpreterGlossaryEntry,
  InterpreterMode,
  InterpreterRefinementBundle,
  InterpreterSession,
  InterpreterTone,
  PdfLayoutType,
  SyncAiIntent,
  SyncAiMessage,
} from '../../services/interpreter/types';
import { formatTimerMMSS } from './LecSyncOrbStage';

export type LecSyncNavTab = 'record' | 'translate' | 'ai' | 'folders' | 'settings';

/* ============================================================================
 * 1. Original ONE 5-Tab Bottom Navigation Bar (听译 · 实录 · 问思 · 手记 · 偏好)
 *    Quiet Heritage × Bright Clear Glass: Xuan-paper #FAF8F4 / Obsidian #0C0B0F
 * ============================================================================ */
interface LecSyncBottomNavProps {
  theme: 'light' | 'dark';
  activeTab: LecSyncNavTab;
  onSelectTab: (tab: LecSyncNavTab) => void;
  hasActiveRecording: boolean;
}

export const LecSyncBottomNav: React.FC<LecSyncBottomNavProps> = ({
  theme,
  activeTab,
  onSelectTab,
  hasActiveRecording,
}) => {
  const isDark = theme === 'dark';
  const items: Array<{ id: LecSyncNavTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'record',
      label: '听译',
      icon: (
        <span className="relative inline-flex">
          <Mic className="h-[21px] w-[21px]" strokeWidth={activeTab === 'record' ? 2.15 : 1.75} />
          {hasActiveRecording && (
            <span
              aria-hidden="true"
              className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[#D9553B] ring-2 ring-[#FAF8F4] dark:ring-[#121117]"
            />
          )}
        </span>
      ),
    },
    {
      id: 'translate',
      label: '实录',
      icon: <Languages className="h-[21px] w-[21px]" strokeWidth={activeTab === 'translate' ? 2.15 : 1.75} />,
    },
    {
      id: 'ai',
      label: '问思',
      icon: <MessageSquare className="h-[21px] w-[21px]" strokeWidth={activeTab === 'ai' ? 2.15 : 1.75} />,
    },
    {
      id: 'folders',
      label: '手记',
      icon: <Folder className="h-[21px] w-[21px]" strokeWidth={activeTab === 'folders' ? 2.15 : 1.75} />,
    },
    {
      id: 'settings',
      label: '偏好',
      icon: <SlidersHorizontal className="h-[20px] w-[20px]" strokeWidth={activeTab === 'settings' ? 2.15 : 1.75} />,
    },
  ];

  return (
    <nav
      aria-label="ONE 翻译台导航"
      className={`shrink-0 border-t backdrop-blur-xl pb-[env(safe-area-inset-bottom,0px)] ${
        isDark
          ? 'bg-[#121117]/92 border-[#26242F]'
          : 'bg-[#FAF8F4]/92 border-[#E6E0D4]'
      }`}
    >
      <div className="mx-auto grid h-16 max-w-2xl grid-cols-5 items-center px-1">
        {items.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 transition cursor-pointer ${
                active
                  ? isDark
                    ? 'text-[#F5F3EE]'
                    : 'text-[#1C1A17]'
                  : isDark
                    ? 'text-[#7C776E] hover:text-[#BEB8AD]'
                    : 'text-[#968E80] hover:text-[#5B5449]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 h-[2px] w-5 rounded-full bg-[#D9553B] dark:bg-[#E0684A]"
                />
              )}
              <span className={active ? 'text-[#D9553B] dark:text-[#E0684A]' : ''}>{item.icon}</span>
              <span className={`text-[11px] leading-none tracking-[0.04em] ${active ? 'font-semibold' : 'font-medium'}`}>
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

/* ============================================================================
 * 2. ONE「问思」AI Companion Tab (Transcript-Grounded Q&A + Structured Minutes)
 * ============================================================================ */
interface LecSyncAiTabProps {
  theme: 'light' | 'dark';
  mode: InterpreterMode;
  sessionTitle: string;
  segmentCount: number;
  aiMessages: SyncAiMessage[];
  aiLoading: boolean;
  refinementBundle: InterpreterRefinementBundle | null;
  refining: boolean;
  onAskSyncAi: (opts: { intent: SyncAiIntent; question?: string }) => void;
  onTriggerRefine: () => void;
  onClearMessages: () => void;
}

export const LecSyncAiTab: React.FC<LecSyncAiTabProps> = ({
  theme,
  mode,
  sessionTitle,
  segmentCount,
  aiMessages,
  aiLoading,
  refinementBundle,
  refining,
  onAskSyncAi,
  onTriggerRefine,
  onClearMessages,
}) => {
  const isDark = theme === 'dark';
  const [input, setInput] = useState('');

  const modeBadge =
    mode === 'meeting'
      ? '会议纪要 · 结论与待办'
      : mode === 'live_call'
        ? '多人共享 · 多方汇总'
        : '课堂听讲 · 知识点拆解';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || aiLoading) return;
    setInput('');
    onAskSyncAi({ intent: 'custom', question: q });
  };

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        isDark ? 'bg-[#0C0B0F] text-[#F5F3EE]' : 'bg-[#FAF8F4] text-[#1C1A17]'
      }`}
    >
      <header
        className={`flex h-14 shrink-0 items-center justify-between border-b px-4 backdrop-blur-md ${
          isDark ? 'bg-[#121117]/90 border-[#26242F]' : 'bg-[#FAF8F4]/90 border-[#E6E0D4]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#D9553B] text-[11px] font-semibold text-[#FAF8F4] shadow-xs"
          >
            思
          </span>
          <div className="min-w-0">
            <h2 className={`truncate text-[15.5px] font-semibold tracking-tight ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
              ONE 问思
            </h2>
            <p className={`truncate text-[11px] ${isDark ? 'text-[#9B958C]' : 'text-[#7A7265]'}`}>
              {modeBadge} · 已关联 {segmentCount} 条实录
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {aiMessages.length > 0 && (
            <button
              type="button"
              onClick={onClearMessages}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                isDark
                  ? 'bg-[#1C1B24] text-[#C6C0B6] hover:bg-[#25232F]'
                  : 'bg-[#F0EBE1] text-[#5B5449] hover:bg-[#E7E0D3]'
              }`}
            >
              清空
            </button>
          )}
          <button
            type="button"
            disabled={refining || segmentCount === 0}
            onClick={onTriggerRefine}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#D9553B] px-3.5 text-xs font-medium text-[#FAF8F4] shadow-xs transition hover:bg-[#C54A32] disabled:opacity-40 cursor-pointer"
          >
            {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{refining ? '凝练中…' : '凝练纪要'}</span>
          </button>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-y-auto px-4 py-4 space-y-4">
        {/* Auto-Generated Structured Minutes Card */}
        {refinementBundle && (refinementBundle.executiveSummary || refinementBundle.learningNotes) && (
          <section
            className={`rounded-2xl p-4 border space-y-3 ${
              isDark
                ? 'bg-[#15141B] border-[#292734]'
                : 'bg-white/95 border-[#E8E2D6] shadow-[0_2px_14px_rgba(28,26,23,0.035)]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#D9553B] dark:text-[#E0684A]">
                <Sparkles className="h-4 w-4" />
                自动纪要 · {sessionTitle || '当前场次'}
              </span>
            </div>
            {refinementBundle.executiveSummary && (
              <div>
                <h3 className={`text-[11.5px] font-semibold tracking-wider uppercase ${isDark ? 'text-[#9B958C]' : 'text-[#847B6D]'}`}>
                  核心脉络
                </h3>
                <p className={`mt-1 text-[14px] leading-relaxed whitespace-pre-wrap ${isDark ? 'text-[#EAE6DF]' : 'text-[#25221E]'}`}>
                  {refinementBundle.executiveSummary}
                </p>
              </div>
            )}
            {refinementBundle.learningNotes && (
              <div className={`border-t pt-2.5 ${isDark ? 'border-[#25232E]' : 'border-[#EFEAE0]'}`}>
                <h3 className={`text-[11.5px] font-semibold tracking-wider uppercase ${isDark ? 'text-[#9B958C]' : 'text-[#847B6D]'}`}>
                  {mode === 'meeting' ? '结论与待办' : '知识点拆解与笔记'}
                </h3>
                <p className={`mt-1 text-[13.5px] leading-relaxed whitespace-pre-wrap ${isDark ? 'text-[#CFCAC1]' : 'text-[#433E36]'}`}>
                  {refinementBundle.learningNotes}
                </p>
              </div>
            )}
            {(() => {
              let vocabList: Array<{ term: string; translation: string }> = [];
              try {
                const parsed = JSON.parse(refinementBundle.keyVocabularyJson || '[]');
                if (Array.isArray(parsed)) vocabList = parsed;
              } catch {}
              if (vocabList.length === 0) return null;
              return (
                <div className={`border-t pt-2.5 ${isDark ? 'border-[#25232E]' : 'border-[#EFEAE0]'}`}>
                  <h3 className={`text-[11.5px] font-semibold ${isDark ? 'text-[#9B958C]' : 'text-[#847B6D]'}`}>
                    关键双语术语
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {vocabList.slice(0, 12).map((v, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${
                          isDark ? 'bg-[#1E1D27] text-[#E6E2DA]' : 'bg-[#F4F0E8] text-[#3F3A32]'
                        }`}
                      >
                        <span className="font-medium">{v.term}</span>
                        <span className={isDark ? 'text-[#746E66]' : 'text-[#A09788]'}>·</span>
                        <span>{v.translation}</span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {/* Quick Intent Starters */}
        <div className="grid grid-cols-3 gap-2.5">
          {[
            {
              intent: 'explain_missed' as SyncAiIntent,
              title: '没听懂',
              desc: '白话拆解刚讲的话',
            },
            {
              intent: 'action_items' as SyncAiIntent,
              title: '要干嘛',
              desc: '提炼作业与待办',
            },
            {
              intent: 'summarize' as SyncAiIntent,
              title: '理脉络',
              desc: '一键凝练当前要点',
            },
          ].map((item) => (
            <button
              key={item.intent}
              type="button"
              disabled={aiLoading}
              onClick={() => onAskSyncAi({ intent: item.intent })}
              className={`rounded-2xl p-3 text-left transition cursor-pointer border disabled:opacity-50 ${
                isDark
                  ? 'bg-[#15141B] border-[#282632] hover:border-[#D9553B]/50'
                  : 'bg-white/95 border-[#E8E2D6] hover:border-[#D9553B]/45 shadow-[0_2px_10px_rgba(28,26,23,0.03)]'
              }`}
            >
              <div className={`text-[14px] font-semibold ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                {item.title}
              </div>
              <div className={`mt-0.5 text-[11.5px] ${isDark ? 'text-[#8F897F]' : 'text-[#7F7668]'}`}>
                {item.desc}
              </div>
            </button>
          ))}
        </div>

        {/* Chat History */}
        <div className="space-y-3 pb-4">
          {aiMessages.length === 0 ? (
            <div className={`py-8 text-center text-[13.5px] ${isDark ? 'text-[#7E786F]' : 'text-[#968E80]'}`}>
              基于当前实时或已归档的同传实录，随时向 ONE 问思提问
            </div>
          ) : (
            aiMessages.map((m) => (
              <div
                key={m.id}
                className={`rounded-2xl px-4 py-3 text-[14.5px] leading-relaxed whitespace-pre-wrap break-words ${
                  m.role === 'user'
                    ? 'ml-10 bg-[#D9553B] text-[#FAF8F4]'
                    : isDark
                      ? 'mr-4 bg-[#15141B] border border-[#282632] text-[#F0ECE4]'
                      : 'mr-4 bg-white border border-[#E8E2D6] text-[#25221E] shadow-[0_2px_10px_rgba(28,26,23,0.03)]'
                }`}
              >
                {m.content}
              </div>
            ))
          )}
          {aiLoading && (
            <div
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-[13.5px] border ${
                isDark
                  ? 'bg-[#15141B] border-[#282632] text-[#CFCAC1]'
                  : 'bg-white border-[#E8E2D6] text-[#5B5449] shadow-xs'
              }`}
            >
              <Loader2 className="h-4 w-4 animate-spin text-[#D9553B]" />
              <span>ONE 问思正在梳理…</span>
            </div>
          )}
        </div>
      </div>

      {/* Input Bar */}
      <form
        onSubmit={submit}
        className={`shrink-0 border-t px-3.5 py-2.5 backdrop-blur-md ${
          isDark ? 'bg-[#121117]/95 border-[#26242F]' : 'bg-[#FAF8F4]/95 border-[#E6E0D4]'
        }`}
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <div
            className={`flex flex-1 items-center gap-2 rounded-full border px-4 h-11 ${
              isDark
                ? 'bg-[#1A1922] border-[#2C2A37]'
                : 'bg-white border-[#E3DCCF]'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0 text-[#D9553B] dark:text-[#E0684A]" />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="针对本次实录内容问 AI..."
              className={`min-w-0 flex-1 bg-transparent text-[14.5px] outline-none ${
                isDark
                  ? 'text-[#F5F3EE] placeholder:text-[#7E786F]'
                  : 'text-[#1C1A17] placeholder:text-[#9A9183]'
              }`}
            />
          </div>
          <button
            type="submit"
            disabled={!input.trim() || aiLoading}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#D9553B] text-[#FAF8F4] transition hover:bg-[#C54A32] disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
};

/* ============================================================================
 * 3. ONE「手记」Folders & Session Archive Tab (归档、音频回放、纪要与双语 PDF)
 * ============================================================================ */
interface LecSyncFoldersTabProps {
  theme: 'light' | 'dark';
  folders: string[];
  selectedFolder: string;
  onSelectFolder: (folder: string) => void;
  onCreateFolder: (folder: string) => void;
  sessions: InterpreterSession[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  activeSessionId: string | null;
  activeAudioUrl: string | null;
  documents: InterpreterDocument[];
  pdfLayout: PdfLayoutType;
  onChangePdfLayout: (l: PdfLayoutType) => void;
  generatingPdf: boolean;
  onOpenSession: (sessionId: string) => void;
  onMoveSessionFolder: (sessionId: string, folderName: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onGeneratePdf: () => void;
  onJumpToTranslate: () => void;
  onJumpToAi: () => void;
}

export const LecSyncFoldersTab: React.FC<LecSyncFoldersTabProps> = ({
  theme,
  folders,
  selectedFolder,
  onSelectFolder,
  onCreateFolder,
  sessions,
  searchQuery,
  onSearchChange,
  activeSessionId,
  activeAudioUrl,
  documents,
  pdfLayout,
  onChangePdfLayout,
  generatingPdf,
  onOpenSession,
  onMoveSessionFolder,
  onDeleteSession,
  onGeneratePdf,
  onJumpToTranslate,
  onJumpToAi,
}) => {
  const isDark = theme === 'dark';
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderDraft, setFolderDraft] = useState('');

  const filteredSessions = sessions.filter((s) => {
    if (selectedFolder !== 'all' && (s.folderName || '未分类') !== selectedFolder) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        s.title.toLowerCase().includes(q) ||
        (s.folderName || '未分类').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeSession = sessions.find((s) => s.id === activeSessionId) || null;

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        isDark ? 'bg-[#0C0B0F] text-[#F5F3EE]' : 'bg-[#FAF8F4] text-[#1C1A17]'
      }`}
    >
      <header
        className={`shrink-0 border-b px-4 pt-3 pb-2.5 space-y-2.5 backdrop-blur-md ${
          isDark ? 'bg-[#121117]/90 border-[#26242F]' : 'bg-[#FAF8F4]/90 border-[#E6E0D4]'
        }`}
      >
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 items-center justify-center rounded-md bg-[#62855A] text-[11px] font-semibold text-[#FAF8F4]"
            >
              记
            </span>
            <h2 className={`text-[17px] font-semibold tracking-tight ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
              手记归档
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition cursor-pointer ${
              isDark
                ? 'bg-[#1C1B24] text-[#E6E2DA] hover:bg-[#25232F]'
                : 'bg-[#F0EBE1] text-[#3F3A32] hover:bg-[#E7E0D3]'
            }`}
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#D9553B] dark:text-[#E0684A]" />
            <span>新建手记夹</span>
          </button>
        </div>

        {creatingFolder && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = folderDraft.trim();
              if (!clean) return;
              onCreateFolder(clean);
              onSelectFolder(clean);
              setFolderDraft('');
              setCreatingFolder(false);
            }}
            className="mx-auto flex max-w-4xl items-center gap-2"
          >
            <input
              type="text"
              value={folderDraft}
              onChange={(e) => setFolderDraft(e.target.value)}
              placeholder="输入新手记夹名称（如：阿语精读、周会）"
              autoFocus
              maxLength={32}
              className={`min-w-0 flex-1 rounded-xl border px-3 h-10 text-[13.5px] outline-none ${
                isDark
                  ? 'bg-[#1A1922] border-[#2C2A37] text-[#F5F3EE]'
                  : 'bg-white border-[#E3DCCF] text-[#1C1A17]'
              }`}
            />
            <button
              type="submit"
              className="h-10 rounded-xl bg-[#D9553B] px-4 text-xs font-medium text-[#FAF8F4] cursor-pointer"
            >
              创建
            </button>
          </form>
        )}

        {/* Search + Folder Filter Chips */}
        <div className="mx-auto max-w-4xl space-y-2">
          <div
            className={`flex items-center gap-2 rounded-full border px-3.5 h-10 ${
              isDark
                ? 'bg-[#1A1922] border-[#2B2935]'
                : 'bg-white border-[#E6E0D4]'
            }`}
          >
            <Search className={`h-4 w-4 ${isDark ? 'text-[#888278]' : 'text-[#9A9183]'}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索手记标题或关键词…"
              className={`min-w-0 flex-1 bg-transparent text-[13.5px] outline-none ${
                isDark
                  ? 'text-[#F5F3EE] placeholder:text-[#7E786F]'
                  : 'text-[#1C1A17] placeholder:text-[#9A9183]'
              }`}
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {['all', ...folders].map((f) => {
              const active = selectedFolder === f;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => onSelectFolder(f)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition cursor-pointer ${
                    active
                      ? 'bg-[#D9553B] text-[#FAF8F4]'
                      : isDark
                        ? 'bg-[#1A1922] text-[#C6C0B6] hover:bg-[#23212D]'
                        : 'bg-[#F0EBE1] text-[#5B5449] hover:bg-[#E7E0D3]'
                  }`}
                >
                  {f === 'all' ? '全部' : f}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {/* Active Selected Session Quick Export / Playback Card */}
        {activeSession && (
          <div
            className={`rounded-2xl p-4 border space-y-3 ${
              isDark
                ? 'bg-[#15141B] border-[#62855A]/45'
                : 'bg-white border-[#62855A]/35 shadow-[0_4px_18px_rgba(98,133,90,0.08)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-[#62855A] dark:text-[#7FA372]">
                  当前已打开手记
                </div>
                <div className={`truncate text-[15px] font-semibold ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                  {activeSession.title}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onJumpToTranslate}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    isDark ? 'bg-[#201F2A] text-[#E6E2DA]' : 'bg-[#F0EBE1] text-[#3F3A32]'
                  }`}
                >
                  看双语实录
                </button>
                <button
                  type="button"
                  onClick={onJumpToAi}
                  className="rounded-full bg-[#D9553B] px-3 py-1.5 text-xs font-medium text-[#FAF8F4] cursor-pointer"
                >
                  看纪要 / 问思
                </button>
              </div>
            </div>

            {activeAudioUrl && (
              <audio controls src={activeAudioUrl} className="w-full h-9" />
            )}

            {/* Bilingual PDF Export Row */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 ${
                isDark ? 'border-[#26242F]' : 'border-[#EFEAE0]'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs">
                <FileText className={`h-3.5 w-3.5 ${isDark ? 'text-[#8F897F]' : 'text-[#847B6D]'}`} />
                <select
                  value={pdfLayout}
                  onChange={(e) => onChangePdfLayout(e.target.value as PdfLayoutType)}
                  className={`rounded-lg px-2 py-1 text-xs outline-none ${
                    isDark ? 'bg-[#1E1D27] text-[#E6E2DA]' : 'bg-[#F4F0E8] text-[#3F3A32]'
                  }`}
                >
                  <option value="vertical">双语上下对照 PDF</option>
                  <option value="parallel">双语左右分栏 PDF</option>
                  <option value="reverse_vertical">译文优先 PDF</option>
                  <option value="multilingual">多语全记录 PDF</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={generatingPdf}
                  onClick={onGeneratePdf}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'bg-[#F5F3EE] text-[#1C1A17] hover:bg-white'
                      : 'bg-[#1C1A17] text-[#FAF8F4] hover:bg-[#312D28]'
                  }`}
                >
                  {generatingPdf ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                  <span>{generatingPdf ? '导出中…' : '导出双语 PDF'}</span>
                </button>
                {documents[0] && (
                  <a
                    href={`/api/interpreter/documents/${encodeURIComponent(documents[0].id)}/download`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-medium text-[#D9553B] dark:text-[#E0684A] hover:underline"
                  >
                    下载最近一份
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Session Archive List */}
        {filteredSessions.length === 0 ? (
          <div
            className={`rounded-3xl p-10 text-center border ${
              isDark
                ? 'bg-[#15141B] border-[#26242F] text-[#9B958C]'
                : 'bg-white border-[#E8E2D6] text-[#7A7265]'
            }`}
          >
            <Folder className={`mx-auto h-8 w-8 ${isDark ? 'text-[#4B4755]' : 'text-[#CFC7B9]'}`} />
            <p className="mt-3 text-[14.5px] font-medium">该手记夹下还没有保存的记录</p>
            <p className={`mt-1 text-xs ${isDark ? 'text-[#7E786F]' : 'text-[#9A9183]'}`}>
              结束一场实时听译后，会自动归档到这里并凝练 AI 纪要
            </p>
          </div>
        ) : (
          filteredSessions.map((s) => {
            const isSelected = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className={`rounded-2xl p-4 border transition ${
                  isSelected
                    ? isDark
                      ? 'bg-[#1A1822] border-[#D9553B]/50'
                      : 'bg-[#FFFDF9] border-[#D9553B]/40 shadow-[0_4px_14px_rgba(217,85,59,0.06)]'
                    : isDark
                      ? 'bg-[#15141B] border-[#26242F] hover:border-[#373444]'
                      : 'bg-white border-[#E8E2D6] hover:border-[#D7CEC0] shadow-[0_2px_10px_rgba(28,26,23,0.025)]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenSession(s.id);
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className={`truncate text-[15px] font-semibold ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
                      {s.title}
                    </div>
                    <div className={`mt-1.5 flex flex-wrap items-center gap-2 text-[12px] ${isDark ? 'text-[#9B958C]' : 'text-[#7F7668]'}`}>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatTimerMMSS(s.durationSec || 0)}
                      </span>
                      <span>·</span>
                      <span>{s.segmentCount || 0} 段实录</span>
                      {s.hasRecording && (
                        <span className="rounded-full bg-[#62855A]/14 px-2 py-0.5 text-[11px] font-medium text-[#62855A] dark:text-[#7FA372]">
                          音频已存
                        </span>
                      )}
                      {s.hasRefined && (
                        <span className="rounded-full bg-[#D9553B]/12 px-2 py-0.5 text-[11px] font-medium text-[#D9553B] dark:text-[#E0684A]">
                          纪要就绪
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <select
                      aria-label="移动手记夹"
                      value={s.folderName || '未分类'}
                      onChange={(e) => onMoveSessionFolder(s.id, e.target.value)}
                      className={`h-8 rounded-lg px-2 text-xs outline-none cursor-pointer ${
                        isDark ? 'bg-[#1E1D27] text-[#C6C0B6]' : 'bg-[#F4F0E8] text-[#5B5449]'
                      }`}
                    >
                      {folders.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(s.id)}
                      aria-label="删除记录"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9183] hover:bg-[#D9553B]/10 hover:text-[#D9553B] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. ONE「偏好」Settings Tab (恒定声线锁定、连续连播、术语表、扫码与分屏)
 * ============================================================================ */
interface LecSyncSettingsTabProps {
  theme: 'light' | 'dark';
  onToggleTheme?: () => void;
  audioControls: AudioControlState;
  onUpdateAudioControls: (patch: Partial<AudioControlState>) => void;
  audioOutputMode: 'speaker' | 'headphones';
  inputDevices: MediaDeviceInfo[];
  recordEnabled: boolean;
  onToggleRecordEnabled: (v: boolean) => void;
  showQuickInput: boolean;
  onToggleQuickInput: (v: boolean) => void;
  translationTone: InterpreterTone;
  onChangeTone: (tone: InterpreterTone) => void;
  customGlossary: InterpreterGlossaryEntry[];
  onAddGlossary: (source: string, target: string) => void;
  onRemoveGlossary: (idx: number) => void;
  preferProvider: 'auto' | 'openai' | 'gemini' | 'fallback';
  onChangePreferProvider: (p: 'auto' | 'openai' | 'gemini' | 'fallback') => void;
  onOpenQrShare: () => void;
  creatingQrShare: boolean;
  onOpenSplitView: () => void;
  firstTokenMs: number | null;
}

export const LecSyncSettingsTab: React.FC<LecSyncSettingsTabProps> = ({
  theme,
  onToggleTheme,
  audioControls,
  onUpdateAudioControls,
  audioOutputMode,
  inputDevices,
  recordEnabled,
  onToggleRecordEnabled,
  showQuickInput,
  onToggleQuickInput,
  translationTone,
  onChangeTone,
  customGlossary,
  onAddGlossary,
  onRemoveGlossary,
  preferProvider,
  onChangePreferProvider,
  onOpenQrShare,
  creatingQrShare,
  onOpenSplitView,
  firstTokenMs,
}) => {
  const isDark = theme === 'dark';
  const [srcTerm, setSrcTerm] = useState('');
  const [tgtTerm, setTgtTerm] = useState('');

  const cardCls = `rounded-2xl p-4 border space-y-3.5 ${
    isDark
      ? 'bg-[#15141B] border-[#26242F]'
      : 'bg-white/95 border-[#E8E2D6] shadow-[0_2px_12px_rgba(28,26,23,0.03)]'
  }`;

  const dividerCls = isDark ? 'border-[#25232E]' : 'border-[#EFEAE0]';
  const mutedCls = isDark ? 'text-[#9B958C]' : 'text-[#7F7668]';

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        isDark ? 'bg-[#0C0B0F] text-[#F5F3EE]' : 'bg-[#FAF8F4] text-[#1C1A17]'
      }`}
    >
      <header
        className={`flex h-14 shrink-0 items-center justify-between border-b px-4 backdrop-blur-md ${
          isDark ? 'bg-[#121117]/90 border-[#26242F]' : 'bg-[#FAF8F4]/90 border-[#E6E0D4]'
        }`}
      >
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 items-center justify-center rounded-md bg-[#D9553B] text-[11px] font-semibold text-[#FAF8F4]"
          >
            一
          </span>
          <h2 className={`text-[17px] font-semibold tracking-tight ${isDark ? 'text-[#F5F3EE]' : 'text-[#1C1A17]'}`}>
            ONE 翻译台偏好
          </h2>
        </div>
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium cursor-pointer transition ${
              isDark
                ? 'bg-[#1E1D27] text-[#E6E2DA] hover:bg-[#272533]'
                : 'bg-[#F0EBE1] text-[#3F3A32] hover:bg-[#E7E0D3]'
            }`}
          >
            {isDark ? <Sun className="h-3.5 w-3.5 text-[#E0684A]" /> : <Moon className="h-3.5 w-3.5 text-[#6E6552]" />}
            <span>{isDark ? '宣纸浅色' : '曜石深色'}</span>
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-8">
        {/* Group 1: Locked Voice & Smooth Flow */}
        <section className={cardCls}>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <Headphones className="h-4 w-4 text-[#D9553B] dark:text-[#E0684A]" />
            <span>恒定声线与顺滑播报</span>
          </div>

          {/* Acoustic Guarantee Banner */}
          <div
            className={`rounded-xl border p-3 space-y-2 ${
              isDark
                ? 'bg-[#1A1922] border-[#62855A]/35'
                : 'bg-[#F6F8F4] border-[#62855A]/25'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#62855A] dark:text-[#7FA372]">
                <Lock className="h-3.5 w-3.5" />
                全程锁定单一真人声线（Kore）
              </span>
              <span className="rounded-full bg-[#62855A]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#62855A] dark:text-[#7FA372]">
                声线恒定
              </span>
            </div>
            <p className={`text-[12px] leading-relaxed ${mutedCls}`}>
              无论连续说多长、如何停顿或重连，都固定由同一位自然真人声线连贯播报，绝不中途切换机械音或变声。
            </p>
            <div className={`flex items-center gap-1.5 pt-0.5 text-[11.5px] ${mutedCls}`}>
              <Waves className="h-3.5 w-3.5 text-[#62855A] dark:text-[#7FA372]" />
              <span>顺滑排队连播：语速加快时温和微调流速追赶，绝不生硬掐断</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div>
              <div className="text-[14px] font-medium">同声语音播报</div>
              <div className={`text-xs ${mutedCls}`}>
                当前声道：{audioOutputMode === 'headphones' ? '耳机全双工模式' : '扬声器智能防回声'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdateAudioControls({ autoPlay: !audioControls.autoPlay, muted: false })}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                audioControls.autoPlay && !audioControls.muted
                  ? 'bg-[#D9553B] text-[#FAF8F4]'
                  : isDark
                    ? 'bg-[#1E1D27] text-[#C6C0B6]'
                    : 'bg-[#F0EBE1] text-[#5B5449]'
              }`}
            >
              {audioControls.autoPlay && !audioControls.muted ? (
                <>
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>已开启</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>仅字幕静音</span>
                </>
              )}
            </button>
          </div>

          <div className={`flex items-center justify-between gap-3 border-t pt-3 ${dividerCls}`}>
            <div>
              <div className="text-[14px] font-medium">自动归档手记与纪要</div>
              <div className={`text-xs ${mutedCls}`}>结束后自动保存至当前手记夹并凝练 AI 纪要</div>
            </div>
            <button
              type="button"
              onClick={() => onToggleRecordEnabled(!recordEnabled)}
              className={`h-8 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                recordEnabled
                  ? 'bg-[#62855A] text-[#FAF8F4]'
                  : isDark
                    ? 'bg-[#1E1D27] text-[#8F897F]'
                    : 'bg-[#F0EBE1] text-[#7F7668]'
              }`}
            >
              {recordEnabled ? '已开启' : '已关闭'}
            </button>
          </div>

          <div className={`flex items-center justify-between gap-3 border-t pt-3 ${dividerCls}`}>
            <div>
              <div className="text-[14px] font-medium">显示静音打字输入框</div>
              <div className={`text-xs ${mutedCls}`}>在实录页底部附加静音文字输入翻译栏</div>
            </div>
            <button
              type="button"
              onClick={() => onToggleQuickInput(!showQuickInput)}
              className={`h-8 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                showQuickInput
                  ? 'bg-[#D9553B] text-[#FAF8F4]'
                  : isDark
                    ? 'bg-[#1E1D27] text-[#8F897F]'
                    : 'bg-[#F0EBE1] text-[#7F7668]'
              }`}
            >
              {showQuickInput ? '显示中' : '已隐藏'}
            </button>
          </div>

          {inputDevices.length > 0 && (
            <div className={`border-t pt-3 space-y-1.5 ${dividerCls}`}>
              <label className={`text-xs font-medium ${mutedCls}`}>麦克风输入设备</label>
              <select
                value={audioControls.inputDeviceId || ''}
                onChange={(e) => onUpdateAudioControls({ inputDeviceId: e.target.value })}
                className={`w-full rounded-xl border px-3 h-10 text-xs outline-none ${
                  isDark
                    ? 'bg-[#1A1922] border-[#2C2A37] text-[#F5F3EE]'
                    : 'bg-[#FAF8F4] border-[#E3DCCF] text-[#1C1A17]'
                }`}
              >
                <option value="">系统默认麦克风</option>
                {inputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `麦克风 ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>

        {/* Group 2: Collaboration & Special Views */}
        <section className={cardCls}>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <Radio className="h-4 w-4 text-[#D9553B] dark:text-[#E0684A]" />
            <span>多人共享与面对面模式</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              className={`flex items-center justify-between rounded-xl border p-3 text-left transition cursor-pointer ${
                isDark
                  ? 'bg-[#1A1922] border-[#2B2936] hover:border-[#D9553B]/40'
                  : 'bg-[#FAF8F4] border-[#E8E2D6] hover:border-[#D9553B]/35'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <QrCode className="h-5 w-5 text-[#D9553B] dark:text-[#E0684A]" />
                <div>
                  <div className="text-[13.5px] font-semibold">跨设备扫码同传</div>
                  <div className={`text-[11.5px] ${mutedCls}`}>生成免登录实时双语字幕链接</div>
                </div>
              </div>
              <ChevronRight className={`h-4 w-4 ${mutedCls}`} />
            </button>

            <button
              type="button"
              onClick={onOpenSplitView}
              className={`flex items-center justify-between rounded-xl border p-3 text-left transition cursor-pointer ${
                isDark
                  ? 'bg-[#1A1922] border-[#2B2936] hover:border-[#62855A]/45'
                  : 'bg-[#FAF8F4] border-[#E8E2D6] hover:border-[#62855A]/40'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Languages className="h-5 w-5 text-[#62855A] dark:text-[#7FA372]" />
                <div>
                  <div className="text-[13.5px] font-semibold">面对面 180° 分屏</div>
                  <div className={`text-[11.5px] ${mutedCls}`}>把手机放桌上双人面对面交谈</div>
                </div>
              </div>
              <ChevronRight className={`h-4 w-4 ${mutedCls}`} />
            </button>
          </div>
        </section>

        {/* Group 3: Translation Tone & Custom Glossary */}
        <section className={cardCls}>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <BookMarked className="h-4 w-4 text-[#D9553B] dark:text-[#E0684A]" />
            <span>翻译风格与专属术语表</span>
          </div>

          <div className="flex items-center gap-2">
            {(
              [
                ['natural', '自然流畅'],
                ['formal', '严谨学术/商务'],
                ['casual', '口语轻松'],
              ] as Array<[InterpreterTone, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangeTone(id)}
                className={`flex-1 h-9 rounded-xl text-xs font-medium transition cursor-pointer ${
                  translationTone === id
                    ? 'bg-[#D9553B] text-[#FAF8F4]'
                    : isDark
                      ? 'bg-[#1E1D27] text-[#C6C0B6]'
                      : 'bg-[#F0EBE1] text-[#5B5449]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!srcTerm.trim() || !tgtTerm.trim()) return;
              onAddGlossary(srcTerm.trim(), tgtTerm.trim());
              setSrcTerm('');
              setTgtTerm('');
            }}
            className="flex items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={srcTerm}
              onChange={(e) => setSrcTerm(e.target.value)}
              placeholder="原词（如 الفعل المعتل）"
              className={`min-w-0 flex-1 rounded-xl border px-3 h-9 text-xs outline-none ${
                isDark
                  ? 'bg-[#1A1922] border-[#2C2A37] text-[#F5F3EE]'
                  : 'bg-[#FAF8F4] border-[#E3DCCF] text-[#1C1A17]'
              }`}
            />
            <input
              type="text"
              value={tgtTerm}
              onChange={(e) => setTgtTerm(e.target.value)}
              placeholder="固定译法（如 弱动词）"
              className={`min-w-0 flex-1 rounded-xl border px-3 h-9 text-xs outline-none ${
                isDark
                  ? 'bg-[#1A1922] border-[#2C2A37] text-[#F5F3EE]'
                  : 'bg-[#FAF8F4] border-[#E3DCCF] text-[#1C1A17]'
              }`}
            />
            <button
              type="submit"
              aria-label="添加术语"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#D9553B] text-[#FAF8F4] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
          </form>

          {customGlossary.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {customGlossary.map((g, idx) => (
                <span
                  key={`${g.source}_${idx}`}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs ${
                    isDark ? 'bg-[#1E1D27] text-[#E6E2DA]' : 'bg-[#F4F0E8] text-[#3F3A32]'
                  }`}
                >
                  <span>
                    {g.source} → {g.target}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveGlossary(idx)}
                    className="text-[#9A9183] hover:text-[#D9553B] cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Group 4: Engine Preference */}
        <section className={cardCls}>
          <div className="flex items-center justify-between">
            <span className="text-[13.5px] font-semibold">实时同传引擎策略</span>
            {firstTokenMs !== null && (
              <span className="text-xs font-mono text-[#62855A] dark:text-[#7FA372]">
                首字译文 {firstTokenMs}ms
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                ['auto', '智能极速（推荐）'],
                ['gemini', 'Gemini Live'],
                ['openai', 'OpenAI Realtime'],
                ['fallback', '通用流式通道'],
              ] as Array<['auto' | 'openai' | 'gemini' | 'fallback', string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangePreferProvider(id)}
                className={`h-9 rounded-xl px-2 text-xs font-medium transition cursor-pointer flex items-center justify-center gap-1 ${
                  preferProvider === id
                    ? 'bg-[#D9553B] text-[#FAF8F4]'
                    : isDark
                      ? 'bg-[#1E1D27] text-[#C6C0B6]'
                      : 'bg-[#F0EBE1] text-[#5B5449]'
                }`}
              >
                {preferProvider === id && <Check className="h-3 w-3" />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

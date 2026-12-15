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
  User,
  Volume2,
  VolumeX,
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
 * 1. Signature 5-Tab Bottom Navigation Bar (录音 / 翻译 / Sync AI / 文件夹 / 设置)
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
      label: '录音',
      icon: (
        <span className="relative inline-flex">
          <Mic className="h-[22px] w-[22px]" strokeWidth={activeTab === 'record' ? 2.1 : 1.75} />
          {hasActiveRecording && (
            <span
              aria-hidden="true"
              className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-[#EF4E5A] ring-2 ring-white dark:ring-[#0F1624]"
            />
          )}
        </span>
      ),
    },
    {
      id: 'translate',
      label: '翻译',
      icon: <Languages className="h-[22px] w-[22px]" strokeWidth={activeTab === 'translate' ? 2.1 : 1.75} />,
    },
    {
      id: 'ai',
      label: 'Sync AI',
      icon: <MessageSquare className="h-[22px] w-[22px]" strokeWidth={activeTab === 'ai' ? 2.1 : 1.75} />,
    },
    {
      id: 'folders',
      label: '文件夹',
      icon: <Folder className="h-[22px] w-[22px]" strokeWidth={activeTab === 'folders' ? 2.1 : 1.75} />,
    },
    {
      id: 'settings',
      label: '设置',
      icon: <User className="h-[22px] w-[22px]" strokeWidth={activeTab === 'settings' ? 2.1 : 1.75} />,
    },
  ];

  return (
    <nav
      aria-label="翻译工作台导航"
      className={`shrink-0 border-t backdrop-blur-md pb-[env(safe-area-inset-bottom,0px)] ${
        isDark
          ? 'bg-[#0F1624]/95 border-slate-800/90'
          : 'bg-white/95 border-slate-200/75'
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
              className={`flex min-h-[48px] flex-col items-center justify-center gap-1 transition cursor-pointer ${
                active
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-900'
                  : isDark
                    ? 'text-slate-500 hover:text-slate-300'
                    : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              {item.icon}
              <span className={`text-[11px] leading-none tracking-tight ${active ? 'font-semibold' : 'font-medium'}`}>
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
 * 2. Sync AI Tab (Full-Screen Transcript-Grounded Companion + Structured Minutes)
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
    mode === 'meeting' ? '会议速记模式 · 结论与待办' : mode === 'live_call' ? '多人共享模式 · 多方汇总' : '上课听讲模式 · 知识点拆解';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || aiLoading) return;
    setInput('');
    onAskSyncAi({ intent: 'custom', question: q });
  };

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDark ? 'bg-[#0B101B]' : 'bg-[#F7F8FA]'}`}>
      <header
        className={`flex h-14 shrink-0 items-center justify-between border-b px-4 ${
          isDark ? 'bg-[#0B101B] border-slate-800' : 'bg-white border-slate-100'
        }`}
      >
        <div className="min-w-0">
          <h2 className={`truncate text-[16px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            Sync AI
          </h2>
          <p className="truncate text-[11.5px] text-slate-400">
            {modeBadge} · 已关联 {segmentCount} 条转录
          </p>
        </div>
        <div className="flex items-center gap-2">
          {aiMessages.length > 0 && (
            <button
              type="button"
              onClick={onClearMessages}
              className={`rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer ${
                isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
              }`}
            >
              清空对话
            </button>
          )}
          <button
            type="button"
            disabled={refining || segmentCount === 0}
            onClick={onTriggerRefine}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#3B82F6] px-3.5 text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
          >
            {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{refining ? '生成纪要中…' : '生成纪要'}</span>
          </button>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-y-auto px-4 py-4 space-y-4">
        {/* Auto-Generated Structured Minutes Card if available */}
        {refinementBundle && (refinementBundle.executiveSummary || refinementBundle.learningNotes) && (
          <section
            className={`rounded-2xl p-4 border space-y-3 ${
              isDark
                ? 'bg-[#141C2B] border-slate-800'
                : 'bg-white border-slate-100 shadow-[0_2px_12px_rgba(15,23,42,0.03)]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#3B82F6]">
                <Sparkles className="h-4 w-4" />
                AI 自动纪要 · {sessionTitle || '当前场次'}
              </span>
            </div>
            {refinementBundle.executiveSummary && (
              <div>
                <h3 className={`text-xs font-semibold uppercase tracking-wide ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  核心要点
                </h3>
                <p className={`mt-1 text-[14px] leading-relaxed whitespace-pre-wrap ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  {refinementBundle.executiveSummary}
                </p>
              </div>
            )}
            {refinementBundle.learningNotes && (
              <div className={`border-t pt-2.5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <h3 className={`text-xs font-semibold uppercase tracking-wide ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {mode === 'meeting' ? '后续跟进与待办' : '知识点拆解与笔记'}
                </h3>
                <p className={`mt-1 text-[13.5px] leading-relaxed whitespace-pre-wrap ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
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
                <div className={`border-t pt-2.5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                  <h3 className={`text-xs font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    关键双语术语
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {vocabList.slice(0, 12).map((v, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ${
                          isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span className="font-medium">{v.term}</span>
                        <span className="text-slate-400">·</span>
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
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => onAskSyncAi({ intent: 'explain_missed' })}
            className={`rounded-2xl p-3 text-left transition cursor-pointer border disabled:opacity-50 ${
              isDark
                ? 'bg-[#141C2B] border-slate-800 hover:border-blue-500/40'
                : 'bg-white border-slate-100 hover:border-blue-200 shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
            }`}
          >
            <div className={`text-[14px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>没听懂</div>
            <div className="mt-0.5 text-[11.5px] text-slate-400">大白话拆解刚讲的话</div>
          </button>
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => onAskSyncAi({ intent: 'action_items' })}
            className={`rounded-2xl p-3 text-left transition cursor-pointer border disabled:opacity-50 ${
              isDark
                ? 'bg-[#141C2B] border-slate-800 hover:border-blue-500/40'
                : 'bg-white border-slate-100 hover:border-blue-200 shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
            }`}
          >
            <div className={`text-[14px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>要干嘛</div>
            <div className="mt-0.5 text-[11.5px] text-slate-400">提取作业与待办事项</div>
          </button>
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => onAskSyncAi({ intent: 'summarize' })}
            className={`rounded-2xl p-3 text-left transition cursor-pointer border disabled:opacity-50 ${
              isDark
                ? 'bg-[#141C2B] border-slate-800 hover:border-blue-500/40'
                : 'bg-white border-slate-100 hover:border-blue-200 shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
            }`}
          >
            <div className={`text-[14px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>梳理要点</div>
            <div className="mt-0.5 text-[11.5px] text-slate-400">一键提炼当前精华</div>
          </button>
        </div>

        {/* Chat History */}
        <div className="space-y-3 pb-4">
          {aiMessages.length === 0 ? (
            <div className={`py-8 text-center text-[13.5px] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              基于当前实时或打开的录音转录，随时向 Sync AI 提问
            </div>
          ) : (
            aiMessages.map((m) => (
              <div
                key={m.id}
                className={`rounded-2xl px-4 py-3 text-[14.5px] leading-relaxed whitespace-pre-wrap break-words ${
                  m.role === 'user'
                    ? 'ml-10 bg-[#3B82F6] text-white'
                    : isDark
                      ? 'mr-4 bg-[#141C2B] border border-slate-800 text-slate-100'
                      : 'mr-4 bg-white border border-slate-100 text-slate-800 shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
                }`}
              >
                {m.content}
              </div>
            ))
          )}
          {aiLoading && (
            <div
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-[13.5px] ${
                isDark ? 'bg-[#141C2B] text-slate-300' : 'bg-white text-slate-600 shadow-sm'
              }`}
            >
              <Loader2 className="h-4 w-4 animate-spin text-[#3B82F6]" />
              <span>Sync AI 正在思考…</span>
            </div>
          )}
        </div>
      </div>

      {/* Input Bar */}
      <form
        onSubmit={submit}
        className={`shrink-0 border-t px-3.5 py-2.5 ${
          isDark ? 'bg-[#0F1624] border-slate-800' : 'bg-white border-slate-100'
        }`}
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <div
            className={`flex flex-1 items-center gap-2 rounded-full px-4 h-11 ${
              isDark ? 'bg-slate-800/90' : 'bg-[#F2F3F5]'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="针对本次录音内容问 AI..."
              className={`min-w-0 flex-1 bg-transparent text-[14.5px] outline-none ${
                isDark ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-400'
              }`}
            />
          </div>
          <button
            type="submit"
            disabled={!input.trim() || aiLoading}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#3B82F6] text-white disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
};

/* ============================================================================
 * 3. Folders & Session Archive Tab (文件夹 — 分文件夹归档、音频回放、纪要与 PDF)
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
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDark ? 'bg-[#0B101B]' : 'bg-[#F7F8FA]'}`}>
      <header
        className={`shrink-0 border-b px-4 pt-3 pb-2.5 space-y-2.5 ${
          isDark ? 'bg-[#0B101B] border-slate-800' : 'bg-white border-slate-100'
        }`}
      >
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2">
          <h2 className={`text-[18px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            文件夹与录音纪要
          </h2>
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition cursor-pointer ${
              isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>新建文件夹</span>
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
              placeholder="输入新文件夹名称（如：阿拉伯语课、周会）"
              autoFocus
              maxLength={32}
              className={`min-w-0 flex-1 rounded-xl px-3 h-10 text-[13.5px] outline-none ${
                isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900'
              }`}
            />
            <button
              type="submit"
              className="h-10 rounded-xl bg-[#3B82F6] px-4 text-xs font-medium text-white cursor-pointer"
            >
              创建
            </button>
          </form>
        )}

        {/* Search + Folder Filter Chips */}
        <div className="mx-auto max-w-4xl space-y-2">
          <div
            className={`flex items-center gap-2 rounded-full px-3.5 h-10 ${
              isDark ? 'bg-slate-800/90' : 'bg-[#F2F3F5]'
            }`}
          >
            <Search className="h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索录音标题或关键词…"
              className={`min-w-0 flex-1 bg-transparent text-[13.5px] outline-none ${
                isDark ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-400'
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
                      ? 'bg-[#3B82F6] text-white'
                      : isDark
                        ? 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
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
                ? 'bg-[#141C2B] border-blue-500/30'
                : 'bg-white border-blue-100 shadow-[0_4px_18px_rgba(59,130,246,0.06)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#3B82F6]">当前已加载会话</div>
                <div className={`truncate text-[15px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                  {activeSession.title}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onJumpToTranslate}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  看双语字幕
                </button>
                <button
                  type="button"
                  onClick={onJumpToAi}
                  className="rounded-full bg-[#3B82F6] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  查看纪要 / 问 AI
                </button>
              </div>
            </div>

            {activeAudioUrl && (
              <audio controls src={activeAudioUrl} className="w-full h-9" />
            )}

            {/* Bilingual PDF Export Row */}
            <div className={`flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
              <div className="flex items-center gap-1.5 text-xs">
                <FileText className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={pdfLayout}
                  onChange={(e) => onChangePdfLayout(e.target.value as PdfLayoutType)}
                  className={`rounded-lg px-2 py-1 text-xs outline-none ${
                    isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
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
                    isDark ? 'bg-slate-800 text-slate-100 hover:bg-slate-700' : 'bg-slate-900 text-white hover:bg-slate-800'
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
                    className="text-xs font-medium text-[#3B82F6] hover:underline"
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
              isDark ? 'bg-[#131A27] border-slate-800 text-slate-400' : 'bg-white border-slate-100 text-slate-500'
            }`}
          >
            <Folder className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
            <p className="mt-3 text-[14.5px] font-medium">该文件夹下还没有保存的录音</p>
            <p className="mt-1 text-xs text-slate-400">结束一场实时录音后，会自动归档到这里并生成 AI 纪要</p>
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
                      ? 'bg-[#172133] border-blue-500/40'
                      : 'bg-blue-50/40 border-blue-200'
                    : isDark
                      ? 'bg-[#141C2B] border-slate-800/90 hover:border-slate-700'
                      : 'bg-white border-slate-100 hover:border-slate-200 shadow-[0_2px_10px_rgba(15,23,42,0.025)]'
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
                    <div className={`truncate text-[15px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                      {s.title}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatTimerMMSS(s.durationSec || 0)}
                      </span>
                      <span>·</span>
                      <span>{s.segmentCount || 0} 段字幕</span>
                      {s.hasRecording && (
                        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          音频已存
                        </span>
                      )}
                      {s.hasRefined && (
                        <span className="rounded-full bg-blue-500/12 px-2 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                          AI 纪要就绪
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <select
                      aria-label="移动文件夹"
                      value={s.folderName || '未分类'}
                      onChange={(e) => onMoveSessionFolder(s.id, e.target.value)}
                      className={`h-8 rounded-lg px-2 text-xs outline-none cursor-pointer ${
                        isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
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
                      aria-label="删除录音"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-950/40 cursor-pointer"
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
 * 4. Settings Tab (设置 — 收纳语音播报、术语表、扫码共享、分屏、LiveKit 等高级能力)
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
    isDark ? 'bg-[#141C2B] border-slate-800/90' : 'bg-white border-slate-100 shadow-[0_2px_12px_rgba(15,23,42,0.03)]'
  }`;

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDark ? 'bg-[#0B101B]' : 'bg-[#F7F8FA]'}`}>
      <header
        className={`flex h-14 shrink-0 items-center justify-between border-b px-4 ${
          isDark ? 'bg-[#0B101B] border-slate-800' : 'bg-white border-slate-100'
        }`}
      >
        <h2 className={`text-[18px] font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          同传设置与高级工具
        </h2>
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium cursor-pointer ${
              isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{isDark ? '浅色模式' : '深色模式'}</span>
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-8">
        {/* Group 1: Audio & Playback */}
        <section className={cardCls}>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <Headphones className="h-4 w-4 text-[#3B82F6]" />
            <span>语音播报与收音</span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium">同声语音播报</div>
              <div className="text-xs text-slate-400">
                当前声道：{audioOutputMode === 'headphones' ? '耳机全双工模式' : '扬声器智能防回声'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdateAudioControls({ autoPlay: !audioControls.autoPlay, muted: false })}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                audioControls.autoPlay && !audioControls.muted
                  ? 'bg-[#3B82F6] text-white'
                  : isDark
                    ? 'bg-slate-800 text-slate-300'
                    : 'bg-slate-100 text-slate-600'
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

          <div className="flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
            <div>
              <div className="text-[14px] font-medium">自动保存录音与生成纪要</div>
              <div className="text-xs text-slate-400">结束后归档至当前文件夹并后台生成 AI 纪要</div>
            </div>
            <button
              type="button"
              onClick={() => onToggleRecordEnabled(!recordEnabled)}
              className={`h-8 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                recordEnabled
                  ? 'bg-emerald-500 text-white'
                  : isDark
                    ? 'bg-slate-800 text-slate-400'
                    : 'bg-slate-100 text-slate-500'
              }`}
            >
              {recordEnabled ? '已开启' : '已关闭'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
            <div>
              <div className="text-[14px] font-medium">显示静音打字输入框</div>
              <div className="text-xs text-slate-400">在实时翻译页底部附加静音文字输入翻译栏</div>
            </div>
            <button
              type="button"
              onClick={() => onToggleQuickInput(!showQuickInput)}
              className={`h-8 rounded-full px-3.5 text-xs font-medium cursor-pointer transition ${
                showQuickInput
                  ? 'bg-[#3B82F6] text-white'
                  : isDark
                    ? 'bg-slate-800 text-slate-400'
                    : 'bg-slate-100 text-slate-500'
              }`}
            >
              {showQuickInput ? '显示中' : '已隐藏'}
            </button>
          </div>

          {inputDevices.length > 0 && (
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1.5">
              <label className="text-xs font-medium text-slate-400">麦克风输入设备</label>
              <select
                value={audioControls.inputDeviceId || ''}
                onChange={(e) => onUpdateAudioControls({ inputDeviceId: e.target.value })}
                className={`w-full rounded-xl px-3 h-10 text-xs outline-none ${
                  isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-800'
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
            <Radio className="h-4 w-4 text-[#3B82F6]" />
            <span>多人共享与面对面模式</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              className={`flex items-center justify-between rounded-xl p-3 text-left transition cursor-pointer ${
                isDark ? 'bg-slate-800/80 hover:bg-slate-800' : 'bg-slate-50 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <QrCode className="h-5 w-5 text-[#3B82F6]" />
                <div>
                  <div className="text-[13.5px] font-semibold">跨设备扫码同传</div>
                  <div className="text-[11.5px] text-slate-400">生成免登录实时双语字幕链接</div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={onOpenSplitView}
              className={`flex items-center justify-between rounded-xl p-3 text-left transition cursor-pointer ${
                isDark ? 'bg-slate-800/80 hover:bg-slate-800' : 'bg-slate-50 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Languages className="h-5 w-5 text-emerald-500" />
                <div>
                  <div className="text-[13.5px] font-semibold">面对面 180° 分屏</div>
                  <div className="text-[11.5px] text-slate-400">把手机放桌上双人面对面交谈</div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400" />
            </button>
          </div>
        </section>

        {/* Group 3: Translation Tone & Custom Glossary */}
        <section className={cardCls}>
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <BookMarked className="h-4 w-4 text-[#3B82F6]" />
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
                    ? 'bg-[#3B82F6] text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300'
                      : 'bg-slate-100 text-slate-600'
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
              className={`min-w-0 flex-1 rounded-xl px-3 h-9 text-xs outline-none ${
                isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900'
              }`}
            />
            <input
              type="text"
              value={tgtTerm}
              onChange={(e) => setTgtTerm(e.target.value)}
              placeholder="固定译法（如 弱动词）"
              className={`min-w-0 flex-1 rounded-xl px-3 h-9 text-xs outline-none ${
                isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900'
              }`}
            />
            <button
              type="submit"
              aria-label="添加术语"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#3B82F6] text-white cursor-pointer"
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
                    isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <span>
                    {g.source} → {g.target}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveGlossary(idx)}
                    className="text-slate-400 hover:text-rose-500 cursor-pointer"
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
              <span className="text-xs font-mono text-emerald-500">首字译文 {firstTokenMs}ms</span>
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
                    ? 'bg-[#3B82F6] text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300'
                      : 'bg-slate-100 text-slate-600'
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

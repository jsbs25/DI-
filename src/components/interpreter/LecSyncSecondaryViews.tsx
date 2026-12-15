import React, { useState } from 'react';
import {
  AudioLines,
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
  SlidersHorizontal,
  Sun,
  Trash2,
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
 * 1. Swiss Precision 5-Tab Bottom Navigation Bar (听译 · 实录 · 问思 · 手记 · 偏好)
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
          <Mic className="h-[20px] w-[20px]" strokeWidth={activeTab === 'record' ? 2 : 1.6} />
          {hasActiveRecording && (
            <span
              aria-hidden="true"
              className="absolute -right-1 -top-0.5 h-1.5 w-1.5 bg-[#FF4F00]"
            />
          )}
        </span>
      ),
    },
    {
      id: 'translate',
      label: '实录',
      icon: <Languages className="h-[20px] w-[20px]" strokeWidth={activeTab === 'translate' ? 2 : 1.6} />,
    },
    {
      id: 'ai',
      label: '问思',
      icon: <MessageSquare className="h-[20px] w-[20px]" strokeWidth={activeTab === 'ai' ? 2 : 1.6} />,
    },
    {
      id: 'folders',
      label: '手记',
      icon: <Folder className="h-[20px] w-[20px]" strokeWidth={activeTab === 'folders' ? 2 : 1.6} />,
    },
    {
      id: 'settings',
      label: '偏好',
      icon: <SlidersHorizontal className="h-[19px] w-[19px]" strokeWidth={activeTab === 'settings' ? 2 : 1.6} />,
    },
  ];

  return (
    <nav
      aria-label="ONE 声学同传导航"
      className={`shrink-0 border-t pb-[env(safe-area-inset-bottom,0px)] ${
        isDark ? 'bg-[#0B0B0C] border-[#222226]' : 'bg-[#FFFFFF] border-[#E4E4E0]'
      }`}
    >
      <div className="mx-auto grid h-15 max-w-3xl grid-cols-5 items-center">
        {items.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active
                  ? isDark
                    ? 'text-[#F4F4F0]'
                    : 'text-[#111111]'
                  : isDark
                    ? 'text-[#6E6E73] hover:text-[#B4B4B8]'
                    : 'text-[#8C8C88] hover:text-[#444442]'
              }`}
            >
              {active && (
                <span aria-hidden="true" className="absolute top-0 left-4 right-4 h-[2px] bg-[#FF4F00]" />
              )}
              <span className={active ? 'text-[#FF4F00]' : ''}>{item.icon}</span>
              <span className={`text-[11px] leading-none whitespace-nowrap ${active ? 'font-semibold' : 'font-normal'}`}>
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
 * 2. Swiss Precision「问思」AI Companion Tab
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

  const bgCls = isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';

  const modeLabel =
    mode === 'meeting' ? '会议 · 结论与待办' : mode === 'live_call' ? '共享 · 多方汇总' : '课堂 · 知识点拆解';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || aiLoading) return;
    setInput('');
    onAskSyncAi({ intent: 'custom', question: q });
  };

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${bgCls}`}>
      <header className={`flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 sm:px-6 ${borderCls}`}>
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold tracking-tight">问思分析</h2>
          <p className={`truncate font-mono text-[11px] tabular-nums ${mutedCls}`}>
            {modeLabel} · {segmentCount} 条实录
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {aiMessages.length > 0 && (
            <button
              type="button"
              onClick={onClearMessages}
              className={`h-8 border px-3 text-[12px] cursor-pointer ${borderCls} ${mutedCls}`}
            >
              清空
            </button>
          )}
          <button
            type="button"
            disabled={refining || segmentCount === 0}
            onClick={onTriggerRefine}
            className="inline-flex h-8 items-center gap-1.5 bg-[#FF4F00] px-3.5 text-[12px] font-semibold text-white disabled:opacity-40 cursor-pointer"
          >
            {refining && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{refining ? '整理中…' : '生成纪要'}</span>
          </button>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-y-auto px-4 sm:px-6 py-5 space-y-6">
        {/* Structured Minutes Ledger */}
        {refinementBundle && (refinementBundle.executiveSummary || refinementBundle.learningNotes) && (
          <section className={`border p-5 space-y-4 ${borderCls} ${surfaceCls}`}>
            <div className="flex items-center justify-between font-mono text-[11.5px]">
              <span className="font-semibold text-[#FF4F00]">自动纪要</span>
              <span className={`truncate ${mutedCls}`}>{sessionTitle || '当前场次'}</span>
            </div>
            {refinementBundle.executiveSummary && (
              <div>
                <h3 className={`text-[12px] font-semibold ${mutedCls}`}>核心要点</h3>
                <p className="mt-1.5 text-[14.5px] leading-[1.65] whitespace-pre-wrap">
                  {refinementBundle.executiveSummary}
                </p>
              </div>
            )}
            {refinementBundle.learningNotes && (
              <div className={`border-t pt-3.5 ${borderCls}`}>
                <h3 className={`text-[12px] font-semibold ${mutedCls}`}>
                  {mode === 'meeting' ? '结论与待办' : '知识点拆解'}
                </h3>
                <p className="mt-1.5 text-[14px] leading-[1.65] whitespace-pre-wrap">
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
                <div className={`border-t pt-3.5 ${borderCls}`}>
                  <h3 className={`text-[12px] font-semibold ${mutedCls}`}>关键术语</h3>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">
                    {vocabList.slice(0, 12).map((v, idx) => (
                      <span key={idx}>
                        <span className="font-medium">{v.term}</span>
                        <span className={`mx-1 ${mutedCls}`}>/</span>
                        <span className={mutedCls}>{v.translation}</span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}
          </section>
        )}

        {/* Quick Intent Grid */}
        <div className={`grid grid-cols-3 border ${borderCls} divide-x ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
          {[
            { intent: 'explain_missed' as SyncAiIntent, title: '没听懂', desc: '白话拆解刚讲内容' },
            { intent: 'action_items' as SyncAiIntent, title: '要干嘛', desc: '提炼作业与待办' },
            { intent: 'summarize' as SyncAiIntent, title: '理脉络', desc: '凝练当前要点' },
          ].map((item) => (
            <button
              key={item.intent}
              type="button"
              disabled={aiLoading}
              onClick={() => onAskSyncAi({ intent: item.intent })}
              className={`p-3.5 text-left transition-colors cursor-pointer disabled:opacity-50 hover:${surfaceCls}`}
            >
              <div className="text-[13.5px] font-semibold">{item.title}</div>
              <div className={`mt-0.5 text-[11.5px] ${mutedCls}`}>{item.desc}</div>
            </button>
          ))}
        </div>

        {/* Editorial Q&A Thread */}
        <div className={`divide-y pb-4 ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
          {aiMessages.length === 0 ? (
            <div className={`py-10 text-center text-[13.5px] ${mutedCls}`}>
              基于当前实录上下文，随时提问或点击上方快捷指令。
            </div>
          ) : (
            aiMessages.map((m) => (
              <div key={m.id} className="py-4">
                <div className={`mb-1.5 font-mono text-[11px] ${m.role === 'user' ? 'text-[#FF4F00]' : mutedCls}`}>
                  {m.role === 'user' ? '提问' : '分析'}
                </div>
                <div className="text-[14.5px] leading-[1.65] whitespace-pre-wrap break-words">
                  {m.content}
                </div>
              </div>
            ))
          )}
          {aiLoading && (
            <div className={`flex items-center gap-2 py-4 text-[13px] ${mutedCls}`}>
              <Loader2 className="h-4 w-4 animate-spin text-[#FF4F00]" />
              <span>正在分析实录…</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Hairline Input */}
      <form onSubmit={submit} className={`shrink-0 border-t px-4 py-3 ${borderCls}`}>
        <div className="mx-auto flex max-w-3xl items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="针对本次实录提问…"
            className={`min-w-0 flex-1 h-11 border px-3.5 text-[14px] outline-none ${borderCls} ${surfaceCls}`}
          />
          <button
            type="submit"
            disabled={!input.trim() || aiLoading}
            aria-label="发送"
            className="flex h-11 w-11 shrink-0 items-center justify-center bg-[#FF4F00] text-white disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
};

/* ============================================================================
 * 3. Swiss Precision「手记」Archive & PDF Export Tab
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
  latestPdfUrl: string | null;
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
  latestPdfUrl,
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

  const bgCls = isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';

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
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${bgCls}`}>
      <header className={`shrink-0 border-b px-4 sm:px-6 pt-3 pb-3 space-y-3 ${borderCls}`}>
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2">
          <h2 className="text-[15.5px] font-semibold tracking-tight">手记归档</h2>
          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 border px-3 text-[12px] font-medium cursor-pointer ${borderCls}`}
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#FF4F00]" />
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
              placeholder="输入新手记夹名称（如：阿语课、项目会）"
              autoFocus
              maxLength={32}
              className={`min-w-0 flex-1 h-9 border px-3 text-[13px] outline-none ${borderCls} ${surfaceCls}`}
            />
            <button type="submit" className="h-9 bg-[#FF4F00] px-4 text-[12px] font-semibold text-white cursor-pointer">
              创建
            </button>
          </form>
        )}

        <div className="mx-auto max-w-4xl space-y-2.5">
          <div className={`flex items-center gap-2 border px-3 h-10 ${borderCls} ${surfaceCls}`}>
            <Search className={`h-4 w-4 ${mutedCls}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索手记标题或关键词…"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
            />
          </div>

          <div className="flex items-center gap-4 overflow-x-auto pb-0.5 no-scrollbar">
            {['all', ...folders].map((f) => {
              const active = selectedFolder === f;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => onSelectFolder(f)}
                  className={`relative shrink-0 pb-1 text-[13px] whitespace-nowrap transition-colors cursor-pointer ${
                    active ? 'font-semibold text-[#FF4F00]' : mutedCls
                  }`}
                >
                  {f === 'all' ? '全部' : f}
                  {active && <span className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-[#FF4F00]" />}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
        {activeSession && (
          <section className={`border p-4 space-y-3 ${borderCls} ${surfaceCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono text-[11px] text-[#FF4F00]">当前已加载</div>
                <div className="truncate text-[15px] font-semibold">{activeSession.title}</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onJumpToTranslate}
                  className={`h-8 border px-3 text-[12px] font-medium cursor-pointer ${borderCls} ${bgCls}`}
                >
                  查看实录
                </button>
                <button
                  type="button"
                  onClick={onJumpToAi}
                  className="h-8 bg-[#FF4F00] px-3 text-[12px] font-semibold text-white cursor-pointer"
                >
                  看纪要 / 问思
                </button>
              </div>
            </div>

            {activeAudioUrl && <audio controls src={activeAudioUrl} className="w-full h-9" />}

            <div className={`flex flex-wrap items-center justify-between gap-2 border-t pt-3 ${borderCls}`}>
              <div className="flex items-center gap-2 text-xs">
                <FileText className={`h-3.5 w-3.5 ${mutedCls}`} />
                <select
                  value={pdfLayout}
                  onChange={(e) => onChangePdfLayout(e.target.value as PdfLayoutType)}
                  className={`border px-2 py-1 text-xs outline-none ${borderCls} ${bgCls}`}
                >
                  <option value="vertical">双语上下对照 PDF</option>
                  <option value="parallel">双语左右分栏 PDF</option>
                  <option value="reverse_vertical">译文优先 PDF</option>
                  <option value="multilingual">多语全记录 PDF</option>
                </select>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={generatingPdf}
                  onClick={onGeneratePdf}
                  className={`inline-flex h-8 items-center gap-1.5 px-3 text-[12px] font-medium disabled:opacity-50 cursor-pointer ${
                    isDark ? 'bg-[#F4F4F0] text-[#0B0B0C]' : 'bg-[#111111] text-white'
                  }`}
                >
                  {generatingPdf ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                  <span>{generatingPdf ? '导出中…' : '导出 PDF'}</span>
                </button>
                {latestPdfUrl ? (
                  <a
                    href={latestPdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-semibold text-[#FF4F00] hover:underline"
                  >
                    下载最新 PDF
                  </a>
                ) : documents[0] ? (
                  <a
                    href={`/api/interpreter/documents/${encodeURIComponent(documents[0].id)}/download`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-medium text-[#FF4F00] hover:underline"
                  >
                    下载最近一份
                  </a>
                ) : null}
              </div>
            </div>
          </section>
        )}

        {filteredSessions.length === 0 ? (
          <div className={`border py-12 text-center ${borderCls}`}>
            <p className="text-[14.5px] font-medium">该手记夹下暂无记录</p>
            <p className={`mt-1 text-[12.5px] ${mutedCls}`}>结束一场实时听译后将自动归档至此</p>
          </div>
        ) : (
          <div className={`divide-y border-y ${borderCls} ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
            {filteredSessions.map((s) => {
              const isSelected = s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  className={`flex items-center justify-between gap-3 py-4 transition-colors ${
                    isSelected ? `${surfaceCls} px-3 -mx-3` : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenSession(s.id)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className={`truncate text-[15px] font-medium ${isSelected ? 'text-[#FF4F00]' : ''}`}>
                      {s.title}
                    </div>
                    <div className={`mt-1 flex flex-wrap items-center gap-2 font-mono text-[11.5px] tabular-nums ${mutedCls}`}>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatTimerMMSS(s.durationSec || 0)}
                      </span>
                      <span>·</span>
                      <span>{s.segmentCount || 0} 段</span>
                      {s.hasRecording && (
                        <>
                          <span>·</span>
                          <span>音频已存</span>
                        </>
                      )}
                      {s.hasRefined && (
                        <>
                          <span>·</span>
                          <span className="text-[#FF4F00]">纪要就绪</span>
                        </>
                      )}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      aria-label="移动手记夹"
                      value={s.folderName || '未分类'}
                      onChange={(e) => onMoveSessionFolder(s.id, e.target.value)}
                      className={`h-8 border px-2 text-xs outline-none cursor-pointer ${borderCls} ${surfaceCls}`}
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
                      className={`flex h-8 w-8 items-center justify-center transition-colors cursor-pointer ${mutedCls} hover:text-[#FF4F00]`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Swiss Precision「偏好」Settings Tab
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

  const bgCls = isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${bgCls}`}>
      <header className={`flex h-14 shrink-0 items-center justify-between border-b px-4 sm:px-6 ${borderCls}`}>
        <h2 className="text-[15.5px] font-semibold tracking-tight">声学与同传偏好</h2>
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            className={`inline-flex h-8 items-center gap-1.5 border px-3 text-[12px] font-medium cursor-pointer ${borderCls}`}
          >
            {isDark ? <Sun className="h-3.5 w-3.5 text-[#FF4F00]" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{isDark ? '纸白模式' : '深炭模式'}</span>
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-8 pb-10">
        {/* Section 1: Acoustic Capture & Constant Voice */}
        <section className="space-y-4">
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            <AudioLines className="h-4 w-4 text-[#FF4F00]" />
            <span>轻声自适应收音与恒定声线</span>
          </div>

          <div className={`border p-4 space-y-1.5 text-[12.5px] leading-relaxed ${borderCls} ${surfaceCls}`}>
            <div className="font-mono text-[11.5px] text-[#FF4F00]">
              自适应增益最高 +18 dB · 全程锁定单一真人声线（Kore）
            </div>
            <p className={mutedCls}>
              已关闭会误吞轻声的浏览器降噪，实时追踪环境底噪并自动抬升耳语/小声人声；连续讲话平滑排队连播，绝不中途切机械音或掐断句子。
            </p>
          </div>

          <div className={`divide-y border-y ${borderCls} ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
            <div className="flex items-center justify-between gap-3 py-3.5">
              <div>
                <div className="text-[14px] font-medium">同声语音播报</div>
                <div className={`text-[12px] ${mutedCls}`}>
                  声道：{audioOutputMode === 'headphones' ? '耳机全双工' : '扬声器智能防回声'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateAudioControls({ autoPlay: !audioControls.autoPlay, muted: false })}
                className={`inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer ${
                  audioControls.autoPlay && !audioControls.muted
                    ? 'bg-[#FF4F00] text-white'
                    : `border ${borderCls} ${mutedCls}`
                }`}
              >
                {audioControls.autoPlay && !audioControls.muted ? (
                  <>
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>开启</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="h-3.5 w-3.5" />
                    <span>仅字幕</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 py-3.5">
              <div>
                <div className="text-[14px] font-medium">自动归档与凝练纪要</div>
                <div className={`text-[12px] ${mutedCls}`}>结束会话后自动存入当前手记夹</div>
              </div>
              <button
                type="button"
                onClick={() => onToggleRecordEnabled(!recordEnabled)}
                className={`h-8 px-3.5 text-xs font-semibold cursor-pointer ${
                  recordEnabled
                    ? isDark
                      ? 'bg-[#F4F4F0] text-[#0B0B0C]'
                      : 'bg-[#111111] text-white'
                    : `border ${borderCls} ${mutedCls}`
                }`}
              >
                {recordEnabled ? '开启' : '关闭'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 py-3.5">
              <div>
                <div className="text-[14px] font-medium">静音打字输入框</div>
                <div className={`text-[12px] ${mutedCls}`}>在实录页底部显示文字输入翻译栏</div>
              </div>
              <button
                type="button"
                onClick={() => onToggleQuickInput(!showQuickInput)}
                className={`h-8 px-3.5 text-xs font-semibold cursor-pointer ${
                  showQuickInput
                    ? isDark
                      ? 'bg-[#F4F4F0] text-[#0B0B0C]'
                      : 'bg-[#111111] text-white'
                    : `border ${borderCls} ${mutedCls}`
                }`}
              >
                {showQuickInput ? '显示' : '隐藏'}
              </button>
            </div>

            {inputDevices.length > 0 && (
              <div className="py-3.5 space-y-1.5">
                <label className={`text-xs ${mutedCls}`}>麦克风输入设备</label>
                <select
                  value={audioControls.inputDeviceId || ''}
                  onChange={(e) => onUpdateAudioControls({ inputDeviceId: e.target.value })}
                  className={`w-full h-10 border px-3 text-xs outline-none ${borderCls} ${surfaceCls}`}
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
          </div>
        </section>

        {/* Section 2: Collaboration & Split Screen */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            <Radio className="h-4 w-4 text-[#FF4F00]" />
            <span>多人共享与面对面模式</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={creatingQrShare}
              onClick={onOpenQrShare}
              className={`flex items-center justify-between border p-3.5 text-left transition-colors cursor-pointer ${borderCls} hover:${surfaceCls}`}
            >
              <div className="flex items-center gap-3">
                <QrCode className="h-5 w-5 text-[#FF4F00]" strokeWidth={1.75} />
                <div>
                  <div className="text-[13.5px] font-semibold">跨设备扫码同传</div>
                  <div className={`text-[11.5px] ${mutedCls}`}>生成实时双语字幕链接</div>
                </div>
              </div>
              <ChevronRight className={`h-4 w-4 ${mutedCls}`} />
            </button>

            <button
              type="button"
              onClick={onOpenSplitView}
              className={`flex items-center justify-between border p-3.5 text-left transition-colors cursor-pointer ${borderCls} hover:${surfaceCls}`}
            >
              <div className="flex items-center gap-3">
                <Languages className="h-5 w-5 text-[#FF4F00]" strokeWidth={1.75} />
                <div>
                  <div className="text-[13.5px] font-semibold">面对面 180° 分屏</div>
                  <div className={`text-[11.5px] ${mutedCls}`}>手机平放桌面双人交谈</div>
                </div>
              </div>
              <ChevronRight className={`h-4 w-4 ${mutedCls}`} />
            </button>
          </div>
        </section>

        {/* Section 3: Tone & Custom Glossary */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            <BookMarked className="h-4 w-4 text-[#FF4F00]" />
            <span>翻译风格与专属术语表</span>
          </div>

          <div className={`grid grid-cols-3 border ${borderCls} divide-x ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
            {(
              [
                ['natural', '自然流畅'],
                ['formal', '严谨学术'],
                ['casual', '日常口语'],
              ] as Array<[InterpreterTone, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangeTone(id)}
                className={`h-9 text-xs font-medium cursor-pointer transition-colors ${
                  translationTone === id
                    ? 'bg-[#FF4F00] text-white'
                    : mutedCls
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
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={srcTerm}
              onChange={(e) => setSrcTerm(e.target.value)}
              placeholder="原词（如 الفعل المعتل）"
              className={`min-w-0 flex-1 h-9 border px-3 text-xs outline-none ${borderCls} ${surfaceCls}`}
            />
            <input
              type="text"
              value={tgtTerm}
              onChange={(e) => setTgtTerm(e.target.value)}
              placeholder="固定译法（如 弱动词）"
              className={`min-w-0 flex-1 h-9 border px-3 text-xs outline-none ${borderCls} ${surfaceCls}`}
            />
            <button
              type="submit"
              aria-label="添加术语"
              className="flex h-9 w-9 shrink-0 items-center justify-center bg-[#FF4F00] text-white cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
          </form>

          {customGlossary.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1 text-xs">
              {customGlossary.map((g, idx) => (
                <span key={`${g.source}_${idx}`} className="inline-flex items-center gap-1.5">
                  <span>
                    {g.source} → {g.target}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveGlossary(idx)}
                    className={`${mutedCls} hover:text-[#FF4F00] cursor-pointer`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Section 4: Engine Strategy */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[13px] font-semibold">
              <Headphones className="h-4 w-4 text-[#FF4F00]" />
              <span>同传引擎策略</span>
            </span>
            {firstTokenMs !== null && (
              <span className="font-mono text-xs tabular-nums text-[#FF4F00]">
                首字 {firstTokenMs}ms
              </span>
            )}
          </div>
          <div className={`grid grid-cols-2 sm:grid-cols-4 border ${borderCls}`}>
            {(
              [
                ['auto', '智能极速'],
                ['gemini', 'Gemini Live'],
                ['openai', 'OpenAI Realtime'],
                ['fallback', '通用流式'],
              ] as Array<['auto' | 'openai' | 'gemini' | 'fallback', string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangePreferProvider(id)}
                className={`h-9 px-2 text-xs font-medium cursor-pointer flex items-center justify-center gap-1 border-r border-b last:border-r-0 ${borderCls} ${
                  preferProvider === id
                    ? isDark
                      ? 'bg-[#F4F4F0] text-[#0B0B0C]'
                      : 'bg-[#111111] text-white'
                    : mutedCls
                }`}
              >
                {preferProvider === id && <Check className="h-3 w-3 text-[#FF4F00]" />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

/**
 * ONE Sovereign AI — Collapsible Left Navigation & Evolution Rail
 * Clean 1px hairline surfaces, unboxed metadata, zero static badge clutter.
 */
import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Brain,
  Check,
  Cpu,
  FileCode2,
  ListChecks,
  MessageSquare,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Compass,
  Trash2,
  X,
} from 'lucide-react';
import {
  MEMORY_CATEGORY_LABELS,
  MODE_META,
  type EnginesSnapshot,
  type MemoryCategory,
  type SovereignArtifact,
  type SovereignBackgroundTask,
  type SovereignBackgroundTaskLog,
  type SovereignMcpServer,
  type SovereignMemory,
  type SovereignSession,
  type SovereignSkill,
} from './types.ts';

export type SidebarTab = 'threads' | 'vault' | 'memory' | 'skills' | 'mcp' | 'tasks';

interface SovereignSidebarProps {
  isDark: boolean;
  open: boolean;
  activeTab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
  onCloseMobile: () => void;
  sessions: SovereignSession[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
  onTogglePinSession: (session: SovereignSession) => void;
  artifacts: SovereignArtifact[];
  onOpenArtifact: (artifact: SovereignArtifact) => void;
  memories: SovereignMemory[];
  onAddMemory: (category: MemoryCategory, summary: string) => Promise<void>;
  onToggleMemory: (memory: SovereignMemory) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  skills: SovereignSkill[];
  onApproveSkill: (id: string) => Promise<void>;
  onToggleSkill: (skill: SovereignSkill) => Promise<void>;
  onCreateSkill: (payload: { slug: string; name: string; description: string; systemDirective: string }) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
  onInsertSkillCommand: (slug: string) => void;
  mcpServers: SovereignMcpServer[];
  engines: EnginesSnapshot;
  onAddMcpServer: (payload: { name: string; url: string; authHeaderName?: string; authSecret?: string }) => Promise<void>;
  onDiscoverMcp: (id: string) => Promise<void>;
  onDeleteMcpServer: (id: string) => Promise<void>;
  backgroundTasks: SovereignBackgroundTask[];
  backgroundTasksLoading: boolean;
  onRefreshBackgroundTasks: () => Promise<void>;
  onCancelBackgroundTask: (runtimeTaskId: string) => Promise<void>;
  onResumeBackgroundTask: (sovereignTaskId: string) => Promise<void>;
  onLoadBackgroundTaskLogs: (runtimeTaskId: string) => Promise<SovereignBackgroundTaskLog[]>;
  onDiscoverTools: (goal: string) => Promise<void>;
  canApproveDiscoveredSkills: boolean;
  onApproveDiscoveredSkill: (skillId: string) => Promise<void>;
}

function formatShortDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const SovereignSidebar: React.FC<SovereignSidebarProps> = ({
  isDark,
  open,
  activeTab,
  onSelectTab,
  onCloseMobile,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onTogglePinSession,
  artifacts,
  onOpenArtifact,
  memories,
  onAddMemory,
  onToggleMemory,
  onDeleteMemory,
  skills,
  onApproveSkill,
  onToggleSkill,
  onCreateSkill,
  onDeleteSkill,
  onInsertSkillCommand,
  mcpServers,
  engines,
  onAddMcpServer,
  onDiscoverMcp,
  onDeleteMcpServer,
  backgroundTasks,
  backgroundTasksLoading,
  onRefreshBackgroundTasks,
  onCancelBackgroundTask,
  onResumeBackgroundTask,
  onLoadBackgroundTaskLogs,
  onDiscoverTools,
  canApproveDiscoveredSkills,
  onApproveDiscoveredSkill,
}) => {
  const [query, setQuery] = useState('');
  const [newMemSummary, setNewMemSummary] = useState('');
  const [newMemCat, setNewMemCat] = useState<MemoryCategory>('preference');
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillSlug, setSkillSlug] = useState('');
  const [skillName, setSkillName] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillDir, setSkillDir] = useState('');
  const [showMcpForm, setShowMcpForm] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpSecret, setMcpSecret] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [expandedBackgroundTaskId, setExpandedBackgroundTaskId] = useState<string | null>(null);
  const [backgroundTaskLogs, setBackgroundTaskLogs] = useState<Record<string, SovereignBackgroundTaskLog[]>>({});
  const [loadingTaskLogsId, setLoadingTaskLogsId] = useState<string | null>(null);
  const [taskActionId, setTaskActionId] = useState<string | null>(null);
  const [toolDiscoveryGoal, setToolDiscoveryGoal] = useState('研究一种安全的只读工具工作流，并提出可重复验证的技能。');

  const proposedSkillsCount = useMemo(() => skills.filter((s) => s.status === 'proposed').length, [skills]);
  const activeBackgroundCount = useMemo(
    () => backgroundTasks.filter((task) => ['queued', 'running', 'waiting_confirm', 'paused'].includes(task.status)).length,
    [backgroundTasks],
  );

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, query]);

  const surfaceBg = isDark ? 'bg-[#14161B]' : 'bg-[#F7F6F2]';
  const borderCol = isDark ? 'border-white/[0.09]' : 'border-[#E6E4DD]';
  const textMain = isDark ? 'text-[#F3F2EC]' : 'text-[#141413]';
  const textMuted = isDark ? 'text-[#9A9991]' : 'text-[#66655F]';
  const hoverItem = isDark ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.04]';
  const activeItem = isDark ? 'bg-white/[0.08] text-[#F3F2EC]' : 'bg-white text-[#141413] border border-[#E6E4DD]';
  const inputCls = isDark
    ? 'bg-[#0E0F12] border-white/[0.11] text-[#F3F2EC] placeholder:text-[#6E6D66]'
    : 'bg-white border-[#E2E0D8] text-[#141413] placeholder:text-[#98968E]';

  const navItems: Array<{ id: SidebarTab; label: string; icon: React.ReactNode; alertCount?: number }> = [
    { id: 'threads', label: '对话', icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { id: 'vault', label: '产物', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { id: 'memory', label: '记忆', icon: <Brain className="w-3.5 h-3.5" /> },
    { id: 'skills', label: '技能', icon: <Compass className="w-3.5 h-3.5" />, alertCount: proposedSkillsCount },
    { id: 'mcp', label: '引擎', icon: <Plug className="w-3.5 h-3.5" /> },
    { id: 'tasks', label: '后台', icon: <ListChecks className="w-3.5 h-3.5" />, alertCount: activeBackgroundCount },
  ];

  const handleCreateMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemSummary.trim()) return;
    setFormError('');
    setBusyId('add_mem');
    try {
      await onAddMemory(newMemCat, newMemSummary.trim());
      setNewMemSummary('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim() || !skillDir.trim()) return;
    setFormError('');
    setBusyId('add_skill');
    try {
      await onCreateSkill({
        slug: skillSlug.trim() || skillName.trim(),
        name: skillName.trim(),
        description: skillDesc.trim() || skillName.trim(),
        systemDirective: skillDir.trim(),
      });
      setSkillSlug('');
      setSkillName('');
      setSkillDesc('');
      setSkillDir('');
      setShowSkillForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim()) return;
    setFormError('');
    setBusyId('add_mcp');
    try {
      await onAddMcpServer({
        name: mcpName.trim(),
        url: mcpUrl.trim(),
        authHeaderName: 'Authorization',
        authSecret: mcpSecret.trim() || undefined,
      });
      setMcpName('');
      setMcpUrl('');
      setMcpSecret('');
      setShowMcpForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '连接失败');
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  return (
    <aside
      className={`fixed md:static inset-y-0 left-0 z-40 w-[280px] shrink-0 flex flex-col border-r ${surfaceBg} ${borderCol} ${textMain} transition-transform duration-200`}
    >
      {/* Top Brand + New Chat */}
      <div className={`px-3.5 pt-3.5 pb-3 border-b ${borderCol} flex items-center justify-between gap-2`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-6 h-6 rounded-[5px] bg-[#E04A22] text-white flex items-center justify-center text-[11px] font-semibold tracking-tight shrink-0">
            一
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-[-0.01em] truncate">ONE 智枢</div>
            <div className={`text-[11px] font-mono ${textMuted} truncate`}>SOVEREIGN AGENT</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onNewSession();
              onSelectTab('threads');
              onCloseMobile();
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors border ${borderCol} ${
              isDark ? 'bg-[#1D2027] hover:bg-[#262A33] text-[#F3F2EC]' : 'bg-white hover:bg-[#EFECE4] text-[#141413]'
            }`}
            title="新建任务对话"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新任务</span>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className={`md:hidden p-1.5 rounded-md ${hoverItem} ${textMuted}`}
            aria-label="关闭侧栏"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Compact 5-Way Rail Navigation */}
      <div className={`px-2 py-2 border-b ${borderCol} grid grid-cols-6 gap-1`}>
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setFormError('');
              }}
              className={`relative flex flex-col items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                active
                  ? isDark
                    ? 'bg-white/[0.1] text-[#F3F2EC]'
                    : 'bg-white text-[#141413] '
                  : `${textMuted} ${hoverItem}`
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.alertCount && item.alertCount > 0 ? (
                <span className="absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full bg-[#E04A22]" />
              ) : null}
            </button>
          );
        })}
      </div>

      {formError ? (
        <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-md text-[12px] bg-[#DC2626]/10 text-[#DC2626] border border-[#DC2626]/20">
          {formError}
        </div>
      ) : null}

      {/* Panel Body */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-2">
        {activeTab === 'threads' && (
          <>
            <div className="relative">
              <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${textMuted}`} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="检索历史会话..."
                className={`w-full pl-8 pr-2.5 py-1.5 rounded-md text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
              />
            </div>

            {filteredSessions.length === 0 ? (
              <div className={`px-3 py-8 text-center text-[12px] ${textMuted}`}>
                暂无历史任务，在右侧输入指令即可开启。
              </div>
            ) : (
              <div className="space-y-1">
                {filteredSessions.map((s) => {
                  const isActive = s.id === activeSessionId;
                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        onSelectSession(s.id);
                        onCloseMobile();
                      }}
                      className={`group flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer transition-colors ${
                        isActive ? activeItem : `${hoverItem} border border-transparent`
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium truncate leading-snug">{s.title}</div>
                        <div className={`mt-0.5 text-[11px] font-mono tabular-nums ${textMuted} flex items-center gap-1.5`}>
                          <span>{MODE_META[s.mode]?.short || '自动'}</span>
                          <span>·</span>
                          <span>{formatShortDate(s.updatedAt)}</span>
                          {s.pinned ? (
                            <>
                              <span>·</span>
                              <span className="text-[#E04A22]">置顶</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePinSession(s);
                          }}
                          className={`p-1 rounded ${hoverItem} ${s.pinned ? 'text-[#E04A22]' : textMuted}`}
                          title={s.pinned ? '取消置顶' : '置顶会话'}
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSession(s.id);
                          }}
                          className={`p-1 rounded ${hoverItem} hover:text-[#DC2626] ${textMuted}`}
                          title="删除会话"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === 'vault' && (
          <div className="space-y-1.5">
            <div className={`px-1 text-[11px] font-mono uppercase tracking-wider ${textMuted}`}>
              已沉淀产物 · {artifacts.length}
            </div>
            {artifacts.length === 0 ? (
              <div className={`px-3 py-8 text-center text-[12px] ${textMuted}`}>
                生成的研报、交互网页、SVG 图示、代码与测验会自动归档于此。
              </div>
            ) : (
              artifacts.map((art) => (
                <button
                  key={art.id}
                  type="button"
                  onClick={() => {
                    onOpenArtifact(art);
                    onCloseMobile();
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border ${borderCol} ${
                    isDark ? 'bg-[#191C22] hover:bg-[#20242C]' : 'bg-white hover:bg-[#FAF9F6]'
                  } transition-colors`}
                >
                  <div className="text-[13px] font-medium truncate">{art.title}</div>
                  <div className={`mt-0.5 text-[11px] font-mono tabular-nums ${textMuted}`}>
                    {art.kind} · v{art.version} · {formatShortDate(art.createdAt)}
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {activeTab === 'memory' && (
          <div className="space-y-3">
            <form onSubmit={handleCreateMemory} className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'} space-y-2`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium">添加长期记忆</span>
                <select
                  value={newMemCat}
                  onChange={(e) => setNewMemCat(e.target.value as MemoryCategory)}
                  className={`text-[11px] px-1.5 py-0.5 rounded border outline-none ${inputCls}`}
                >
                  {(Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {MEMORY_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={newMemSummary}
                onChange={(e) => setNewMemSummary(e.target.value)}
                placeholder="例如：回答技术问题时优先给 TypeScript 示例并附边界说明"
                className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] resize-none ${inputCls}`}
              />
              <button
                type="submit"
                disabled={busyId === 'add_mem' || !newMemSummary.trim()}
                className="w-full py-1.5 rounded-md bg-[#E04A22] text-white text-[12px] font-medium disabled:opacity-40 whitespace-nowrap"
              >
                {busyId === 'add_mem' ? '写入中...' : '写入记忆账本'}
              </button>
            </form>

            <div className="space-y-1.5">
              <div className={`px-1 text-[11px] font-mono ${textMuted}`}>
                长期记忆账本 · {memories.length} 条（复杂对话后自动沉淀）
              </div>
              {memories.length === 0 ? (
                <div className={`px-3 py-6 text-center text-[12px] ${textMuted}`}>
                  尚未沉淀记忆。随着协作深入，ONE 会自动提炼你的偏好、项目背景与学习重点。
                </div>
              ) : (
                memories.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-lg border ${borderCol} ${
                      isDark ? 'bg-[#181B21]' : 'bg-white'
                    } ${!m.enabled ? 'opacity-55' : ''}`}
                  >
                    <div className="text-[12.5px] leading-relaxed">{m.summary}</div>
                    <div className={`mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums ${textMuted}`}>
                      <span>
                        {MEMORY_CATEGORY_LABELS[m.category]} · 召回 {m.timesRecalled} 次
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleMemory(m)}
                          className="hover:underline whitespace-nowrap"
                        >
                          {m.enabled ? '停用' : '启用'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMemory(m.id)}
                          className="hover:text-[#DC2626] whitespace-nowrap"
                        >
                          遗忘
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'skills' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className={`text-[11px] font-mono ${textMuted}`}>自主技能库 · {skills.length}</span>
              <button
                type="button"
                onClick={() => setShowSkillForm((v) => !v)}
                className="text-[12px] text-[#E04A22] font-medium hover:underline whitespace-nowrap"
              >
                {showSkillForm ? '取消' : '+ 新建技能'}
              </button>
            </div>

            {showSkillForm ? (
              <form
                onSubmit={handleCreateSkill}
                className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'} space-y-2`}
              >
                <input
                  type="text"
                  value={skillSlug}
                  onChange={(e) => setSkillSlug(e.target.value)}
                  placeholder="斜杠代号，如 paper-review"
                  className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                />
                <input
                  type="text"
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="技能名称，如 论文批判性精读"
                  className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                />
                <input
                  type="text"
                  value={skillDesc}
                  onChange={(e) => setSkillDesc(e.target.value)}
                  placeholder="一句话说明用途"
                  className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                />
                <textarea
                  rows={3}
                  value={skillDir}
                  onChange={(e) => setSkillDir(e.target.value)}
                  placeholder="执行指令：定义分析步骤、调用工具与画布输出格式"
                  className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] resize-none ${inputCls}`}
                />
                <button
                  type="submit"
                  disabled={busyId === 'add_skill' || !skillName.trim() || !skillDir.trim()}
                  className="w-full py-1.5 rounded-md bg-[#E04A22] text-white text-[12px] font-medium disabled:opacity-40 whitespace-nowrap"
                >
                  {busyId === 'add_skill' ? '保存中...' : '激活此技能'}
                </button>
              </form>
            ) : null}

            <div className="space-y-2">
              {skills.map((sk) => (
                <div
                  key={sk.id}
                  className={`p-2.5 rounded-lg border ${
                    sk.status === 'proposed' ? 'border-[#E04A22]/50' : borderCol
                  } ${isDark ? 'bg-[#181B21]' : 'bg-white'} ${sk.status === 'disabled' ? 'opacity-55' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate">{sk.name}</div>
                      <div className={`text-[11px] font-mono ${textMuted}`}>
                        /{sk.slug} · 调用 {sk.usageCount} 次
                        {sk.status === 'proposed' ? ' · 待确认进化' : ''}
                      </div>
                    </div>
                  </div>
                  <p className={`mt-1 text-[12px] leading-relaxed ${textMuted}`}>{sk.description}</p>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    {sk.status === 'proposed' ? (
                      <button
                        type="button"
                        onClick={() => onApproveSkill(sk.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#E04A22] text-white font-medium whitespace-nowrap"
                      >
                        <Check className="w-3 h-3" />
                        批准激活
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onInsertSkillCommand(sk.slug);
                          onCloseMobile();
                        }}
                        className="text-[#E04A22] font-medium hover:underline whitespace-nowrap"
                      >
                        插入 /{sk.slug}
                      </button>
                    )}
                    <div className="flex items-center gap-2">
                      {sk.status !== 'proposed' ? (
                        <button
                          type="button"
                          onClick={() => onToggleSkill(sk)}
                          className={`${textMuted} hover:underline whitespace-nowrap`}
                        >
                          {sk.status === 'active' ? '暂停' : '启用'}
                        </button>
                      ) : null}
                      {!sk.isBuiltin ? (
                        <button
                          type="button"
                          onClick={() => onDeleteSkill(sk.id)}
                          className={`${textMuted} hover:text-[#DC2626] whitespace-nowrap`}
                        >
                          删除
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'tasks' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div>
                <div className="text-[12px] font-semibold">持续运行任务</div>
                <div className={"mt-0.5 text-[10.5px] font-mono " + textMuted}>
                  {activeBackgroundCount} 个仍在运行或等待处理
                </div>
              </div>
              <button
                type="button"
                disabled={backgroundTasksLoading}
                onClick={() => void onRefreshBackgroundTasks()}
                className={"inline-flex items-center gap-1 px-2 py-1 rounded-md border " + borderCol + " " + textMuted + " disabled:opacity-40"}
                title="刷新后台任务"
              >
                <RefreshCw className={"w-3 h-3 " + (backgroundTasksLoading ? 'animate-spin' : '')} />
                <span className="text-[11px]">刷新</span>
              </button>
            </div>
            <div className={"rounded-lg border " + borderCol + " p-2.5 space-y-2 " + (isDark ? 'bg-[#181B21]' : 'bg-white')}>
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                <Compass className="w-3.5 h-3.5 text-[#E04A22]" />
                <span>自主发现新工具能力</span>
              </div>
              <input
                value={toolDiscoveryGoal}
                onChange={(event) => setToolDiscoveryGoal(event.target.value)}
                className={"w-full rounded-md border px-2.5 py-2 text-[11.5px] outline-none " + inputCls}
                placeholder="描述希望 ONE 研究并掌握的能力"
                maxLength={6000}
              />
              <button
                type="button"
                disabled={!toolDiscoveryGoal.trim() || taskActionId === 'tool-scout'}
                onClick={async () => {
                  setTaskActionId('tool-scout');
                  setFormError('');
                  try {
                    await onDiscoverTools(toolDiscoveryGoal.trim());
                    await onRefreshBackgroundTasks();
                  } catch (error) {
                    setFormError(error instanceof Error ? error.message : '工具研究任务提交失败');
                  } finally {
                    setTaskActionId(null);
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#E04A22] px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-40"
              >
                {taskActionId === 'tool-scout' ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Compass className="w-3 h-3" />}
                {taskActionId === 'tool-scout' ? '提交中…' : '研究并验证能力'}
              </button>
              <div className={"text-[10px] leading-relaxed " + textMuted}>
                只研究公开来源与当前只读工具；通过沙箱验证的候选仍需有权限的用户人工批准。
              </div>
            </div>

            {backgroundTasks.length === 0 ? (
              <div className={"px-3 py-8 text-center text-[12px] " + textMuted}>
                暂无后台任务。发送指令时打开“后台持续运行”，关闭页面后任务也会继续。
              </div>
            ) : (
              <div className="space-y-2">
                {backgroundTasks.map((task) => {
                  const result = task.result && typeof task.result === 'object'
                    ? task.result as Record<string, unknown>
                    : {};
                  const sovereignTaskId =
                    (typeof result.sovereignTaskId === 'string' ? result.sovereignTaskId : '') ||
                    (typeof task.payload?.sovereignTaskId === 'string' ? task.payload.sovereignTaskId : '');
                  const statusMeta: Record<string, { label: string; className: string }> = {
                    queued: { label: '排队中', className: 'text-[#B7791F]' },
                    running: { label: '运行中', className: 'text-[#E04A22]' },
                    paused: { label: '已暂停', className: textMuted },
                    waiting_confirm: { label: '等待处理', className: 'text-[#B7791F]' },
                    succeeded: { label: '已完成', className: 'text-[#16835D]' },
                    failed: { label: '执行失败', className: 'text-[#DC2626]' },
                    cancelled: { label: '已取消', className: textMuted },
                  };
                  const meta = statusMeta[task.status] || { label: task.status, className: textMuted };
                  const cancellable = ['queued', 'running', 'paused', 'waiting_confirm'].includes(task.status);
                  const resumable = ['paused', 'waiting_confirm'].includes(task.status) && result.status === 'paused' && Boolean(sovereignTaskId);
                  const expanded = expandedBackgroundTaskId === task.id;
                  const logs = backgroundTaskLogs[task.id] || [];
                  return (
                    <div key={task.id} className={"rounded-lg border " + borderCol + " " + (isDark ? 'bg-[#181B21]' : 'bg-white') + " overflow-hidden"}>
                      <div className="px-2.5 py-2.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium leading-snug break-words">{task.title || task.prompt}</div>
                            <div className={"mt-1 text-[10.5px] font-mono " + textMuted}>
                              {formatShortDate(task.createdAt)} · 尝试 {task.attempts}/{task.maxAttempts}
                            </div>
                          </div>
                          <span className={"shrink-0 text-[11px] font-semibold " + meta.className}>{meta.label}</span>
                        </div>
                        {task.error ? (
                          <div className="text-[11px] leading-relaxed text-[#DC2626] break-words">{task.error}</div>
                        ) : null}
                        {typeof result.reply === 'string' ? (
                          <div className={"text-[11px] leading-relaxed " + textMuted + " line-clamp-3"}>{result.reply}</div>
                        ) : null}
                        {result.skillCandidate && typeof result.skillCandidate === 'object' ? (() => {
                          const candidate = result.skillCandidate as {
                            skillId?: string;
                            name?: string;
                            slug?: string;
                            status?: string;
                            validation?: {
                              passed?: boolean;
                              securityPassed?: boolean;
                              permissionPassed?: boolean;
                              functionalPassed?: boolean;
                              passedTests?: number;
                              totalTests?: number;
                              avgLatencyMs?: number;
                              securityFindings?: string[];
                            };
                          };
                          const validation = candidate.validation;
                          const pendingApproval = candidate.status === 'pending_approval' && validation?.passed === true;
                          const alreadyPublished = candidate.status === 'published';
                          return (
                            <div className={"rounded-md border " + borderCol + " p-2 space-y-1.5 " + (isDark ? 'bg-[#111318]' : 'bg-[#FAF9F6]')}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11.5px] font-medium">{candidate.name || '技能候选'}</span>
                                <span className={"text-[10px] " + (alreadyPublished ? 'text-[#16835D]' : pendingApproval ? 'text-[#B7791F]' : 'text-[#DC2626]')}>
                                  {alreadyPublished ? '已批准并启用' : pendingApproval ? '等待人工批准' : '验证未通过'}
                                </span>
                              </div>
                              <div className={"text-[10px] " + textMuted}>
                                安全 {validation?.securityPassed ? '通过' : '未通过'} · 权限 {validation?.permissionPassed ? '通过' : '未通过'} · 功能 {validation?.passedTests ?? 0}/{validation?.totalTests ?? 0} · {validation?.avgLatencyMs ?? 0} ms
                              </div>
                              {Array.isArray(validation?.securityFindings) && validation.securityFindings.length > 0 ? (
                                <div className="text-[10px] text-[#DC2626]">{validation.securityFindings.join('；')}</div>
                              ) : null}
                              {pendingApproval && canApproveDiscoveredSkills && candidate.skillId ? (
                                <button
                                  type="button"
                                  disabled={taskActionId === "skill:" + candidate.skillId}
                                  onClick={async () => {
                                    setTaskActionId("skill:" + candidate.skillId);
                                    setFormError('');
                                    try {
                                      await onApproveDiscoveredSkill(candidate.skillId!);
                                      await onRefreshBackgroundTasks();
                                    } catch (error) {
                                      setFormError(error instanceof Error ? error.message : '技能批准失败');
                                    } finally {
                                      setTaskActionId(null);
                                    }
                                  }}
                                  className="text-[11px] font-medium text-[#E04A22] hover:underline disabled:opacity-40"
                                >
                                  {taskActionId === "skill:" + candidate.skillId ? '批准中…' : '人工批准并启用'}
                                </button>
                              ) : pendingApproval ? (
                                <div className={"text-[10px] " + textMuted}>等待管理员审核，不会自动启用。</div>
                              ) : null}
                            </div>
                          );
                        })() : null}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={async () => {
                              if (expanded) {
                                setExpandedBackgroundTaskId(null);
                                return;
                              }
                              setExpandedBackgroundTaskId(task.id);
                              if (backgroundTaskLogs[task.id]) return;
                              setLoadingTaskLogsId(task.id);
                              try {
                                const nextLogs = await onLoadBackgroundTaskLogs(task.id);
                                setBackgroundTaskLogs((prev) => ({ ...prev, [task.id]: nextLogs }));
                              } catch (error) {
                                setFormError(error instanceof Error ? error.message : '读取任务日志失败');
                              } finally {
                                setLoadingTaskLogsId(null);
                              }
                            }}
                            className={"text-[11px] " + textMuted + " hover:underline"}
                          >
                            {loadingTaskLogsId === task.id ? '读取日志中…' : expanded ? '收起日志' : '查看日志'}
                          </button>
                          <div className="flex items-center gap-2">
                            {resumable ? (
                              <button
                                type="button"
                                disabled={taskActionId === task.id}
                                onClick={async () => {
                                  setTaskActionId(task.id);
                                  try {
                                    await onResumeBackgroundTask(sovereignTaskId);
                                    await onRefreshBackgroundTasks();
                                  } catch (error) {
                                    setFormError(error instanceof Error ? error.message : '恢复任务失败');
                                  } finally {
                                    setTaskActionId(null);
                                  }
                                }}
                                className="text-[11px] font-medium text-[#E04A22] hover:underline disabled:opacity-40"
                              >
                                排队恢复
                              </button>
                            ) : null}
                            {cancellable ? (
                              <button
                                type="button"
                                disabled={taskActionId === task.id}
                                onClick={async () => {
                                  setTaskActionId(task.id);
                                  try {
                                    await onCancelBackgroundTask(task.id);
                                    await onRefreshBackgroundTasks();
                                  } catch (error) {
                                    setFormError(error instanceof Error ? error.message : '取消任务失败');
                                  } finally {
                                    setTaskActionId(null);
                                  }
                                }}
                                className={"text-[11px] " + textMuted + " hover:text-[#DC2626] disabled:opacity-40"}
                              >
                                取消
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      {expanded ? (
                        <div className={"px-2.5 py-2 border-t " + borderCol + " space-y-1.5 " + (isDark ? 'bg-[#111318]' : 'bg-[#FAF9F6]')}>
                          {logs.length === 0 ? (
                            <div className={"text-[11px] " + textMuted}>尚无可展示的运行日志。</div>
                          ) : logs.slice(-24).map((log) => (
                            <div key={log.id} className="text-[10.5px] leading-relaxed flex gap-2">
                              <span className={"font-mono shrink-0 " + textMuted}>
                                {new Date(log.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                              </span>
                              <span className={log.level === 'error' ? 'text-[#DC2626]' : textMain}>{log.message}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'mcp' && (
          <div className="space-y-3">
            {/* Active Sovereign Engines Summary */}
            <div className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'} space-y-1.5`}>
              <div className="flex items-center gap-1.5 text-[12px] font-medium">
                <Cpu className="w-3.5 h-3.5 text-[#E04A22]" />
                <span>可用双核引擎（零付费门槛）</span>
              </div>
              <div className={`text-[12px] leading-relaxed ${textMuted}`}>
                <div>
                  核心智核：{engines.geminiReady ? '已就绪（深度思考 + 联网检索 + 沙盒 + 语音）' : '未就绪'}
                </div>
                <div>
                  扩展通道：
                  {engines.ownModels.length > 0
                    ? `已接入 ${engines.ownModels.length} 个自定义节点`
                    : '可在后台配置扩展节点'}
                </div>
              </div>
            </div>

            {/* Built-in Ecosystem Tools */}
            <div className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'} space-y-1`}>
              <div className="flex items-center gap-1.5 text-[12px] font-medium">
                <BookOpen className="w-3.5 h-3.5" />
                <span>内置站内生态工具</span>
              </div>
              <div className={`text-[11.5px] leading-relaxed ${textMuted}`}>
                图书馆检索 · 典籍详情 · FSRS 词卡读写（写入需确认） · 精准翻译 · 互动测验与画布发布
              </div>
            </div>

            {/* External MCP Servers */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className={`text-[11px] font-mono ${textMuted}`}>外部 MCP 扩展 · {mcpServers.length}</span>
                <button
                  type="button"
                  onClick={() => setShowMcpForm((v) => !v)}
                  className="text-[12px] text-[#E04A22] font-medium hover:underline whitespace-nowrap"
                >
                  {showMcpForm ? '取消' : '+ 接入 MCP'}
                </button>
              </div>

              {showMcpForm ? (
                <form
                  onSubmit={handleCreateMcp}
                  className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'} space-y-2`}
                >
                  <input
                    type="text"
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="服务名称，如 Notion / GitHub MCP"
                    className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                  />
                  <input
                    type="url"
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder="HTTPS JSON-RPC 端点地址"
                    className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                  />
                  <input
                    type="password"
                    value={mcpSecret}
                    onChange={(e) => setMcpSecret(e.target.value)}
                    placeholder="可选 Authorization 凭证（服务端加密托管）"
                    className={`w-full px-2 py-1.5 rounded text-[12px] border outline-none focus:border-[#E04A22] ${inputCls}`}
                  />
                  <button
                    type="submit"
                    disabled={busyId === 'add_mcp' || !mcpName.trim() || !mcpUrl.trim()}
                    className="w-full py-1.5 rounded-md bg-[#E04A22] text-white text-[12px] font-medium disabled:opacity-40 whitespace-nowrap"
                  >
                    {busyId === 'add_mcp' ? '探测并接入中...' : '保存并探测工具'}
                  </button>
                </form>
              ) : null}

              {mcpServers.length === 0 ? (
                <div className={`px-2 py-4 text-[12px] ${textMuted}`}>
                  尚未接入外部 MCP 服务。外部工具每次调用都会先向你弹出确认卡。
                </div>
              ) : (
                mcpServers.map((srv) => (
                  <div
                    key={srv.id}
                    className={`p-2.5 rounded-lg border ${borderCol} ${isDark ? 'bg-[#181B21]' : 'bg-white'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium truncate">{srv.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            setBusyId(srv.id);
                            try {
                              await onDiscoverMcp(srv.id);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className={`p-1 rounded ${hoverItem} ${textMuted}`}
                          title="刷新工具列表"
                        >
                          <RefreshCw className={`w-3 h-3 ${busyId === srv.id ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMcpServer(srv.id)}
                          className={`p-1 rounded ${hoverItem} hover:text-[#DC2626] ${textMuted}`}
                          title="移除 MCP"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className={`mt-0.5 text-[11px] font-mono truncate ${textMuted}`}>{srv.url}</div>
                    <div className={`mt-1 text-[11px] ${textMuted}`}>
                      已发现 {srv.tools.length} 个工具{srv.hasAuthSecret ? ' · 凭证已加密托管' : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};

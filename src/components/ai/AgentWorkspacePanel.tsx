import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RadarSweep } from '../ui/interactions.tsx';
import { AiOverlay } from './AiOverlay.tsx';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Brain,
  CalendarClock,
  CheckCircle2,
  Code2,
  FolderOpen,
  Globe,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  createRuntimeSchedule,
  createRuntimeTask,
  deleteAgentMemory,
  deleteAgentPlaybook,
  deleteRuntimeSchedule,
  getAgentMemoryStatus,
  getBrowserCapabilities,
  getOrchestratorRun,
  getRuntimeHealth,
  getRuntimeTask,
  getSecurityAudit,
  getSecurityMatrix,
  getSecurityStatus,
  getToolsCatalog,
  getToolsHealth,
  getWorkspaceUsage,
  isNotEnabledStatus,
  listAgentMemories,
  listAgentPlaybooks,
  listBrowserTasks,
  listDeveloperRuns,
  listOrchestratorRoles,
  listOrchestratorRuns,
  listRuntimeNotifications,
  listRuntimeSchedules,
  listRuntimeTasks,
  listWorkspaceFiles,
  listWorkspaceJobs,
  markNotificationRead,
  pickArray,
  pickObject,
  runtimeTaskAction,
  setAgentPlaybookEnabled,
  setEmergencyStop,
  type AgentApiResult,
} from './agentWorkspaceApi.ts';

interface AgentWorkspacePanelProps {
  open: boolean;
  isZh: boolean;
  /** 仅负责人（Boss）可见急停按钮。 */
  isBoss?: boolean;
  onClose?: () => void;
}

type WorkspaceTabId =
  | 'tasks'
  | 'schedules'
  | 'agents'
  | 'browser'
  | 'workspace'
  | 'memory'
  | 'security'
  | 'tools'
  | 'developer';

const TABS: { id: WorkspaceTabId; zh: string; en: string; icon: any }[] = [
  { id: 'tasks', zh: '任务', en: 'Tasks', icon: Activity },
  { id: 'schedules', zh: '定时', en: 'Schedules', icon: CalendarClock },
  { id: 'agents', zh: '子智能体', en: 'Agents', icon: Bot },
  { id: 'browser', zh: '浏览器', en: 'Browser', icon: Globe },
  { id: 'workspace', zh: '工作空间', en: 'Workspace', icon: FolderOpen },
  { id: 'memory', zh: '记忆', en: 'Memory', icon: Brain },
  { id: 'security', zh: '安全', en: 'Security', icon: Shield },
  { id: 'tools', zh: '工具', en: 'Tools', icon: Wrench },
  { id: 'developer', zh: '开发', en: 'Developer', icon: Code2 },
];

/** 状态 → 中文徽标（未知状态原样显示，绝不编造）。 */
function statusBadge(status: any, isZh: boolean): { label: string; cls: string } {
  const s = String(status || '').toLowerCase();
  const map: Record<string, { zh: string; en: string; cls: string }> = {
    queued: { zh: '排队中', en: 'Queued', cls: 'bg-slate-100 text-slate-600' },
    pending: { zh: '排队中', en: 'Queued', cls: 'bg-slate-100 text-slate-600' },
    running: { zh: '运行中', en: 'Running', cls: 'bg-sky-100 text-sky-700' },
    in_progress: { zh: '运行中', en: 'Running', cls: 'bg-sky-100 text-sky-700' },
    paused: { zh: '已暂停', en: 'Paused', cls: 'bg-amber-100 text-amber-700' },
    waiting: { zh: '等待确认', en: 'Waiting', cls: 'bg-amber-100 text-amber-800' },
    waiting_confirm: { zh: '等待确认', en: 'Waiting', cls: 'bg-amber-100 text-amber-800' },
    awaiting_confirmation: { zh: '等待确认', en: 'Waiting', cls: 'bg-amber-100 text-amber-800' },
    done: { zh: '已完成', en: 'Done', cls: 'bg-emerald-100 text-emerald-700' },
    completed: { zh: '已完成', en: 'Done', cls: 'bg-emerald-100 text-emerald-700' },
    success: { zh: '已完成', en: 'Done', cls: 'bg-emerald-100 text-emerald-700' },
    succeeded: { zh: '已完成', en: 'Done', cls: 'bg-emerald-100 text-emerald-700' },
    failed: { zh: '失败', en: 'Failed', cls: 'bg-rose-100 text-rose-700' },
    error: { zh: '失败', en: 'Failed', cls: 'bg-rose-100 text-rose-700' },
    cancelled: { zh: '已取消', en: 'Cancelled', cls: 'bg-zinc-200 text-zinc-600' },
    canceled: { zh: '已取消', en: 'Cancelled', cls: 'bg-zinc-200 text-zinc-600' },
  };
  const hit = map[s];
  if (hit) return { label: isZh ? hit.zh : hit.en, cls: hit.cls };
  return { label: status ? String(status) : isZh ? '未知状态' : 'Unknown', cls: 'bg-slate-100 text-slate-500' };
}

function formatTime(v: any): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatBytes(v: any): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return v == null ? '—' : String(v);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function firstText(obj: any, keys: string[]): string {
  if (!obj || typeof obj !== 'object') return '';
  for (const k of keys) {
    const v = obj[k];
    if (v != null && typeof v !== 'object' && String(v).trim() !== '') return String(v);
  }
  return '';
}

/** 任务结果可能是结构化对象，转成可读文本（绝不显示 [object Object]）。 */
function resultText(v: any): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    const inner = firstText(v, ['summary', 'text', 'content', 'output', 'message', 'report']);
    if (inner) return inner;
    try {
      return JSON.stringify(v, null, 2);
    } catch {
      return '';
    }
  }
  return String(v);
}

const StatusBadge: React.FC<{ status: any; isZh: boolean }> = ({ status, isZh }) => {
  const b = statusBadge(status, isZh);
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${b.cls}`}>
      {b.label}
    </span>
  );
};

const LoadingState: React.FC<{ isZh: boolean }> = ({ isZh }) => (
  <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#6b7280]">
    {/* Interactions 36 · 20 Radar：工作台查资料雷达扫描 */}
    <RadarSweep className="text-[#B8381F]" />
    <span>{isZh ? '加载中…' : 'Loading…'}</span>
  </div>
);

const NotEnabledState: React.FC<{ isZh: boolean; onRetry: () => void }> = ({ isZh, onRetry }) => (
  <div className="rounded-2xl bg-[#f4f4f6] px-4 py-8 text-center ring-1 ring-black/[0.04]">
    <p className="text-sm font-medium text-[#111827]">{isZh ? '未启用' : 'Not enabled'}</p>
    <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#6b7280]">
      {isZh
        ? '这项能力还没有启用。启用后会自动出现在这里，不需要你做任何设置。'
        : 'This capability is not enabled yet. It will appear here automatically once enabled.'}
    </p>
    <button
      type="button"
      onClick={onRetry}
      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111827] ring-1 ring-black/[0.06] hover:bg-[#f9fafb] cursor-pointer"
    >
      <RefreshCw className="h-3.5 w-3.5" />
      {isZh ? '再试一次' : 'Retry'}
    </button>
  </div>
);

const ErrorState: React.FC<{ isZh: boolean; message: string; onRetry: () => void }> = ({ isZh, message, onRetry }) => (
  <div className="rounded-2xl bg-rose-50 px-4 py-6 text-center ring-1 ring-rose-100">
    <p className="inline-flex items-center gap-1.5 text-sm font-medium text-rose-700">
      <AlertTriangle className="h-4 w-4" />
      {isZh ? '加载失败' : 'Failed to load'}
    </p>
    <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-rose-600">{message}</p>
    <button
      type="button"
      onClick={onRetry}
      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-medium text-[#111827] ring-1 ring-black/[0.06] hover:bg-[#f9fafb] cursor-pointer"
    >
      <RefreshCw className="h-3.5 w-3.5" />
      {isZh ? '重试' : 'Retry'}
    </button>
  </div>
);

const EmptyState: React.FC<{ isZh: boolean; textZh: string; textEn: string }> = ({ isZh, textZh, textEn }) => (
  <div className="rounded-2xl bg-[#f4f4f6] px-4 py-8 text-center ring-1 ring-black/[0.04]">
    <p className="text-xs text-[#6b7280]">{isZh ? textZh : textEn}</p>
  </div>
);

/** 统一处理一次接口结果：返回要展示的空态类型。 */
function resultState(res: AgentApiResult): 'ok' | 'notEnabled' | 'error' {
  if (res.ok) return 'ok';
  if (isNotEnabledStatus(res.status)) return 'notEnabled';
  return 'error';
}

const inputCls =
  'h-9 w-full rounded-xl bg-white px-3 text-xs text-[#111827] ring-1 ring-black/[0.08] outline-none focus:ring-[#111827]/30';
const labelCls = 'mb-1 block text-[11px] font-medium text-[#6b7280]';
const primaryBtnCls =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-4 text-xs font-medium text-white hover:bg-[#1f2937] disabled:opacity-50 cursor-pointer';
const ghostBtnCls =
  'inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-[#374151] ring-1 ring-black/[0.06] hover:bg-[#f4f4f6] disabled:opacity-50 cursor-pointer';

export const AgentWorkspacePanel: React.FC<AgentWorkspacePanelProps> = ({ open, isZh, isBoss = false, onClose }) => {
  const [tab, setTab] = useState<WorkspaceTabId>('tasks');
  const [banner, setBanner] = useState<string | null>(null);
  const bannerTimer = useRef<number | null>(null);

  // 顶部状态条：后台运行状态 + 急停状态 + 未读通知数
  const [healthState, setHealthState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [healthInfo, setHealthInfo] = useState<any>({});
  const [emergencyOn, setEmergencyOn] = useState<boolean | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notificationsState, setNotificationsState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');

  const notify = useCallback((msg: string) => {
    setBanner(msg);
    if (bannerTimer.current) window.clearTimeout(bannerTimer.current);
    bannerTimer.current = window.setTimeout(() => setBanner(null), 4000);
  }, []);

  const loadTopStatus = useCallback(async () => {
    const [health, security, notif] = await Promise.all([
      getRuntimeHealth(),
      getSecurityStatus(),
      listRuntimeNotifications(),
    ]);
    const hs = resultState(health);
    setHealthState(hs);
    if (health.ok) setHealthInfo(pickObject(health.data, ['health', 'status']));
    if (security.ok) {
      const s = pickObject(security.data, ['status']);
      const on = s.emergencyStopped ?? s.emergencyStop ?? s.emergency_stop ?? s.stopped ?? s.emergency;
      setEmergencyOn(typeof on === 'boolean' ? on : null);
    } else {
      setEmergencyOn(null);
    }
    const ns = resultState(notif);
    setNotificationsState(ns);
    if (notif.ok) {
      const list = pickArray(notif.data, ['notifications', 'items', 'list']);
      setNotifications(list);
      setUnreadCount(list.filter((n: any) => !(n.read ?? n.isRead ?? n.seen)).length);
    } else {
      setNotifications([]);
      setUnreadCount(0);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadTopStatus();
    const t = window.setInterval(() => void loadTopStatus(), 20000);
    return () => window.clearInterval(t);
  }, [open, loadTopStatus]);

  const handleMarkRead = async (id: string) => {
    const res = await markNotificationRead(id);
    if (res.ok) {
      setNotifications((prev) => prev.map((n) => (String(n.id) === id ? { ...n, read: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '通知功能未启用' : 'Notifications not enabled');
    } else {
      notify(res.error || (isZh ? '操作失败，请重试' : 'Failed, please retry'));
    }
  };

  const runtimeLabel =
    healthState === 'loading'
      ? isZh ? '检测中…' : 'Checking…'
      : healthState === 'ok'
        ? isZh ? '后台运行中' : 'Running'
        : healthState === 'notEnabled'
          ? isZh ? '未启用' : 'Not enabled'
          : isZh ? '状态异常' : 'Unavailable';

  return (
    <AiOverlay
      open={open}
      onClose={() => onClose?.()}
      ariaLabel={isZh ? 'ONE AI 自主智能体工作台' : 'ONE AI Agent Workspace'}
      side="center"
      zIndex={110}
      panelClassName="h-[min(92dvh,900px)] w-[min(calc(100vw-24px),1024px)] rounded-2xl bg-white shadow-2xl"
    >
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="one-agent-workspace"
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 3 }}
            transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
            className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-white text-[#111827]"
          >
        {/* 顶部栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight">
                {isZh ? 'ONE AI 自主智能体工作台' : 'ONE AI Agent Workspace'}
              </h2>
              <p className="text-xs text-[#6b7280]">
                {isZh ? '看 ONE AI 在后台干活：任务、定时、记忆与安全都在这里' : 'Watch ONE AI work in the background'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              className="relative inline-flex items-center gap-1.5 rounded-xl bg-[#f4f4f6] px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#ececef] cursor-pointer"
            >
              <Bell className="h-3.5 w-3.5" />
              {isZh ? '通知' : 'Alerts'}
              {unreadCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => void loadTopStatus()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f4f4f6] px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#ececef] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isZh ? '刷新' : 'Refresh'}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl p-2 text-[#6b7280] hover:bg-[#f4f4f6] hover:text-[#111827] cursor-pointer"
                aria-label={isZh ? '关闭' : 'Close'}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* 状态条 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-[#f9fafb] px-5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 ring-1 ring-black/[0.06]">
            <span
              className={`h-2 w-2 rounded-full ${
                healthState === 'ok' ? 'bg-emerald-500' : healthState === 'loading' ? 'bg-amber-400' : 'bg-zinc-300'
              }`}
            />
            <span className="font-medium text-[#111827]">{runtimeLabel}</span>
            {healthState === 'ok' && healthInfo?.queue && typeof healthInfo.queue === 'object' && (
              <span className="text-[#6b7280]">
                {isZh
                  ? `运行中 ${healthInfo.queue.running ?? 0} · 排队 ${healthInfo.queue.queued ?? 0}`
                  : `Running ${healthInfo.queue.running ?? 0} · Queued ${healthInfo.queue.queued ?? 0}`}
              </span>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 ring-1 ring-black/[0.06]">
            <Shield className="h-3.5 w-3.5 text-[#6b7280]" />
            <span className="text-[#6b7280]">{isZh ? '急停' : 'Emergency stop'}</span>
            <span className={`font-medium ${emergencyOn ? 'text-rose-600' : 'text-[#111827]'}`}>
              {emergencyOn === null
                ? isZh ? '未知' : 'Unknown'
                : emergencyOn
                  ? isZh ? '已开启' : 'On'
                  : isZh ? '未开启' : 'Off'}
            </span>
          </span>
          {unreadCount > 0 && (
            <span className="text-[#6b7280]">
              {isZh ? `有 ${unreadCount} 条未读通知` : `${unreadCount} unread alerts`}
            </span>
          )}
        </div>

        {/* 通知列表 */}
        {showNotifications && (
          <div className="max-h-56 overflow-y-auto overscroll-contain border-b border-black/[0.06] px-5 py-3">
            {notificationsState === 'loading' ? (
              <LoadingState isZh={isZh} />
            ) : notificationsState === 'notEnabled' ? (
              <p className="py-2 text-xs text-[#6b7280]">{isZh ? '通知功能未启用。' : 'Notifications are not enabled.'}</p>
            ) : notificationsState === 'error' ? (
              <p className="py-2 text-xs text-rose-600">{isZh ? '通知加载失败，请点刷新重试。' : 'Failed to load alerts.'}</p>
            ) : notifications.length === 0 ? (
              <p className="py-2 text-xs text-[#6b7280]">{isZh ? '暂时没有通知。' : 'No alerts yet.'}</p>
            ) : (
              <div className="space-y-1.5">
                {notifications.map((n: any, i: number) => {
                  const id = String(n.id ?? i);
                  const read = Boolean(n.read ?? n.isRead ?? n.seen);
                  return (
                    <div key={id} className="flex items-start justify-between gap-2 rounded-xl bg-[#f4f4f6] px-3 py-2 ring-1 ring-black/[0.04]">
                      <div className="min-w-0 flex-1">
                        <p className={`text-xs ${read ? 'text-[#6b7280]' : 'font-medium text-[#111827]'}`}>
                          {firstText(n, ['title', 'body', 'message', 'content', 'text']) || (isZh ? '一条通知' : 'Alert')}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#9ca3af]">{formatTime(n.createdAt ?? n.time ?? n.at)}</p>
                      </div>
                      {!read && (
                        <button type="button" onClick={() => void handleMarkRead(id)} className={ghostBtnCls}>
                          <CheckCircle2 className="h-3 w-3" />
                          {isZh ? '标为已读' : 'Mark read'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 页签 */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-black/[0.06] px-3 py-2 text-xs sm:px-5">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 font-medium transition cursor-pointer ${
                  active ? 'bg-[#111827] text-white' : 'text-[#4b5563] hover:bg-[#f4f4f6]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {isZh ? item.zh : item.en}
              </button>
            );
          })}
        </div>

        {banner && (
          <div className="border-b border-sky-100 bg-sky-50 px-5 py-2 text-xs text-sky-700">{banner}</div>
        )}

        {/* 主体 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {tab === 'tasks' && <TasksTab isZh={isZh} notify={notify} />}
          {tab === 'schedules' && <SchedulesTab isZh={isZh} notify={notify} />}
          {tab === 'agents' && <AgentsTab isZh={isZh} notify={notify} />}
          {tab === 'browser' && <BrowserTab isZh={isZh} />}
          {tab === 'workspace' && <WorkspaceTab isZh={isZh} />}
          {tab === 'memory' && <MemoryTab isZh={isZh} notify={notify} />}
          {tab === 'security' && (
            <SecurityTab isZh={isZh} isBoss={isBoss} notify={notify} onEmergencyChange={setEmergencyOn} />
          )}
          {tab === 'tools' && <ToolsTab isZh={isZh} />}
          {tab === 'developer' && <DeveloperTab isZh={isZh} />}
          </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </AiOverlay>
  );
};

// ── 任务页签 ──────────────────────────────────────────────────────────

const TASK_KINDS = [
  { id: 'custom', zh: '通用任务', en: 'General' },
  { id: 'chat_task', zh: '聊天任务', en: 'Chat task' },
  { id: 'orchestrated', zh: '多智能体协作', en: 'Orchestrated' },
  { id: 'browser', zh: '网页操作', en: 'Web task' },
  { id: 'dev', zh: '写代码', en: 'Coding' },
  { id: 'maintenance', zh: '维护整理', en: 'Maintenance' },
];

const TASK_PRIORITIES = [
  { id: -10, zh: '不急', en: 'Low' },
  { id: 0, zh: '普通', en: 'Normal' },
  { id: 10, zh: '优先', en: 'High' },
];

function taskKindLabel(kind: any, isZh: boolean): string {
  const hit = TASK_KINDS.find((k) => k.id === String(kind || ''));
  if (hit) return isZh ? hit.zh : hit.en;
  return kind ? String(kind) : '';
}

const TasksTab: React.FC<{ isZh: boolean; notify: (m: string) => void }> = ({ isZh, notify }) => {
  const [state, setState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [tasks, setTasks] = useState<any[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState('custom');
  const [priority, setPriority] = useState(0);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setState('loading');
    const res = await listRuntimeTasks();
    const s = resultState(res);
    if (s === 'ok') {
      setTasks(pickArray(res.data, ['tasks', 'items', 'list']));
      setState('ok');
    } else if (s === 'notEnabled') {
      setState('notEnabled');
    } else {
      setErrorMsg(res.error || (isZh ? '任务列表加载失败' : 'Failed to load tasks'));
      if (!silent) setState('error');
    }
  }, [isZh]);

  useEffect(() => {
    void load();
    // 面板打开且停留在任务页签时每 5 秒静默刷新
    const t = window.setInterval(() => void load(true), 5000);
    return () => window.clearInterval(t);
  }, [load]);

  const handleCreate = async () => {
    if (!title.trim() || !prompt.trim()) {
      notify(isZh ? '请先写好任务名称和要做的事' : 'Please fill in title and prompt');
      return;
    }
    setCreating(true);
    const res = await createRuntimeTask({ title: title.trim(), prompt: prompt.trim(), kind, priority });
    setCreating(false);
    if (res.ok) {
      setTitle('');
      setPrompt('');
      setShowForm(false);
      notify(isZh ? '任务已创建，ONE AI 会在后台开始做' : 'Task created');
      void load(true);
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '后台任务功能未启用' : 'Background tasks are not enabled');
    } else {
      notify(res.error || (isZh ? '创建失败，请重试' : 'Failed to create'));
    }
  };

  const handleAction = async (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => {
    setBusyId(id);
    const res = await runtimeTaskAction(id, action);
    setBusyId(null);
    if (res.ok) {
      const label =
        action === 'pause' ? (isZh ? '已暂停' : 'Paused')
        : action === 'resume' ? (isZh ? '已恢复' : 'Resumed')
        : action === 'cancel' ? (isZh ? '已取消' : 'Cancelled')
        : isZh ? '已重新排队' : 'Re-queued';
      notify(label);
      void load(true);
      if (detail && String(detail.id) === id) void openDetail(id);
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '后台任务功能未启用' : 'Not enabled');
    } else {
      notify(res.error || (isZh ? '操作失败，请重试' : 'Failed, please retry'));
    }
  };

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    const res = await getRuntimeTask(id);
    setDetailLoading(false);
    if (res.ok) {
      // 后端返回 { task, logs }，logs 与 task 平级，合并后统一展示
      const taskObj = pickObject(res.data, ['task']);
      const logs = pickArray(res.data, ['logs', 'events', 'steps']);
      setDetail({ ...taskObj, logs: logs.length > 0 ? logs : pickArray(taskObj, ['logs', 'events', 'steps']) });
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '任务详情未启用' : 'Task details not enabled');
    } else {
      notify(res.error || (isZh ? '详情加载失败' : 'Failed to load details'));
    }
  };

  if (state === 'loading') return <LoadingState isZh={isZh} />;
  if (state === 'notEnabled') return <NotEnabledState isZh={isZh} onRetry={() => void load()} />;
  if (state === 'error') return <ErrorState isZh={isZh} message={errorMsg} onRetry={() => void load()} />;

  const detailLogs: any[] = detail ? pickArray(detail, ['logs', 'events', 'steps']) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6b7280]">
          {isZh ? `共 ${tasks.length} 个任务，每 5 秒自动刷新` : `${tasks.length} tasks, auto-refresh every 5s`}
        </p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void load()} className={ghostBtnCls}>
            <RefreshCw className="h-3 w-3" />
            {isZh ? '刷新' : 'Refresh'}
          </button>
          <button type="button" onClick={() => setShowForm((v) => !v)} className={primaryBtnCls}>
            <Plus className="h-3.5 w-3.5" />
            {isZh ? '新建任务' : 'New task'}
          </button>
        </div>
      </div>

      {showForm && (
        <div className="rounded-2xl bg-[#f9fafb] p-4 ring-1 ring-black/[0.05]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>{isZh ? '任务名称' : 'Title'}</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isZh ? '比如：整理这周的学习笔记' : 'e.g. Summarize this week'}
                className={inputCls}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>{isZh ? '类型' : 'Kind'}</label>
                <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls}>
                  {TASK_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>{isZh ? k.zh : k.en}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>{isZh ? '优先级' : 'Priority'}</label>
                <select value={priority} onChange={(e) => setPriority(Number(e.target.value))} className={inputCls}>
                  {TASK_PRIORITIES.map((p) => (
                    <option key={p.id} value={p.id}>{isZh ? p.zh : p.en}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>{isZh ? '要 ONE AI 做的事' : 'Prompt'}</label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={3}
                placeholder={isZh ? '把要做的事写清楚，ONE AI 会在后台一步步做完' : 'Describe the work clearly'}
                className="w-full rounded-xl bg-white px-3 py-2 text-xs text-[#111827] ring-1 ring-black/[0.08] outline-none focus:ring-[#111827]/30"
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" disabled={creating} onClick={() => void handleCreate()} className={primaryBtnCls}>
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isZh ? '开始执行' : 'Start'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className={ghostBtnCls}>
              {isZh ? '取消' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {tasks.length === 0 ? (
        <EmptyState isZh={isZh} textZh="还没有后台任务。点「新建任务」，让 ONE AI 在后台帮你做事。" textEn="No background tasks yet." />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {tasks.map((t: any, i: number) => {
            const id = String(t.id ?? i);
            const st = String(t.status || '').toLowerCase();
            const canPause = st === 'running' || st === 'in_progress';
            const canResume = st === 'paused';
            const canCancel = ['queued', 'pending', 'running', 'in_progress', 'paused', 'waiting', 'waiting_confirm', 'awaiting_confirmation'].includes(st);
            const canRetry = st === 'failed' || st === 'error' || st === 'cancelled' || st === 'canceled';
            return (
              <div key={id} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                    {firstText(t, ['title', 'name']) || (isZh ? '未命名任务' : 'Untitled task')}
                  </p>
                  <StatusBadge status={t.status} isZh={isZh} />
                </div>
                {firstText(t, ['prompt', 'description', 'summary']) && (
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6b7280]">
                    {firstText(t, ['prompt', 'description', 'summary'])}
                  </p>
                )}
                <p className="mt-2 text-[11px] text-[#9ca3af]">
                  {taskKindLabel(t.kind, isZh) && <span className="mr-2">{taskKindLabel(t.kind, isZh)}</span>}
                  {formatTime(t.createdAt ?? t.updatedAt)}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => void openDetail(id)} className={ghostBtnCls}>
                    {isZh ? '看详情' : 'Details'}
                  </button>
                  {canPause && (
                    <button type="button" disabled={busyId === id} onClick={() => void handleAction(id, 'pause')} className={ghostBtnCls}>
                      <Pause className="h-3 w-3" />{isZh ? '暂停' : 'Pause'}
                    </button>
                  )}
                  {canResume && (
                    <button type="button" disabled={busyId === id} onClick={() => void handleAction(id, 'resume')} className={ghostBtnCls}>
                      <Play className="h-3 w-3" />{isZh ? '恢复' : 'Resume'}
                    </button>
                  )}
                  {canRetry && (
                    <button type="button" disabled={busyId === id} onClick={() => void handleAction(id, 'retry')} className={ghostBtnCls}>
                      <RotateCcw className="h-3 w-3" />{isZh ? '重试' : 'Retry'}
                    </button>
                  )}
                  {canCancel && (
                    <button type="button" disabled={busyId === id} onClick={() => void handleAction(id, 'cancel')} className={ghostBtnCls}>
                      <Square className="h-3 w-3" />{isZh ? '取消' : 'Cancel'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 任务详情抽屉 */}
      <AiOverlay
        open={Boolean(detail || detailLoading)}
        onClose={() => {
          setDetail(null);
          setDetailLoading(false);
        }}
        ariaLabel={isZh ? '任务详情' : 'Task details'}
        side="center"
        zIndex={160}
        panelClassName="max-h-[88vh] w-full max-w-2xl rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex max-h-[88vh] w-full flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-3.5">
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[#111827]">
                {detail ? firstText(detail, ['title', 'name']) || (isZh ? '任务详情' : 'Task details') : isZh ? '任务详情' : 'Task details'}
              </p>
              {detail && <StatusBadge status={detail.status} isZh={isZh} />}
              <button type="button" onClick={() => setDetail(null)} className="rounded-lg p-1.5 text-[#6b7280] hover:bg-[#f4f4f6] cursor-pointer" aria-label={isZh ? '关闭详情' : 'Close'}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
              {detailLoading ? (
                <LoadingState isZh={isZh} />
              ) : detail ? (
                <div className="space-y-4">
                  {firstText(detail, ['prompt', 'description']) && (
                    <div>
                      <p className="mb-1 text-[11px] font-medium text-[#6b7280]">{isZh ? '任务内容' : 'Prompt'}</p>
                      <p className="whitespace-pre-wrap rounded-xl bg-[#f4f4f6] px-3 py-2 text-xs leading-relaxed text-[#111827]">
                        {firstText(detail, ['prompt', 'description'])}
                      </p>
                    </div>
                  )}
                  {resultText(detail.result ?? detail.output ?? detail.summary) && (
                    <div>
                      <p className="mb-1 text-[11px] font-medium text-[#6b7280]">{isZh ? '结果' : 'Result'}</p>
                      <p className="whitespace-pre-wrap break-words rounded-xl bg-emerald-50 px-3 py-2 text-xs leading-relaxed text-[#111827]">
                        {resultText(detail.result ?? detail.output ?? detail.summary)}
                      </p>
                    </div>
                  )}
                  {firstText(detail, ['error']) && (
                    <div>
                      <p className="mb-1 text-[11px] font-medium text-[#6b7280]">{isZh ? '失败原因' : 'Error'}</p>
                      <p className="whitespace-pre-wrap rounded-xl bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-700">
                        {firstText(detail, ['error'])}
                      </p>
                    </div>
                  )}
                  <div>
                    <p className="mb-1.5 text-[11px] font-medium text-[#6b7280]">
                      {isZh ? `执行记录（${detailLogs.length} 条）` : `Logs (${detailLogs.length})`}
                    </p>
                    {detailLogs.length === 0 ? (
                      <p className="text-xs text-[#9ca3af]">{isZh ? '暂无执行记录。' : 'No logs yet.'}</p>
                    ) : (
                      <div className="space-y-1.5">
                        {detailLogs.map((log: any, i: number) => (
                          <div key={i} className="rounded-xl bg-[#f9fafb] px-3 py-2 ring-1 ring-black/[0.04]">
                            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#111827]">
                              {typeof log === 'string' ? log : firstText(log, ['message', 'text', 'content', 'step', 'title']) || JSON.stringify(log)}
                            </p>
                            {typeof log === 'object' && log && (log.ts || log.createdAt || log.time || log.at) && (
                              <p className="mt-0.5 text-[11px] text-[#9ca3af]">{formatTime(log.ts ?? log.createdAt ?? log.time ?? log.at)}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
        </div>
    </AiOverlay>
    </div>
  );
};

// ── 定时页签 ──────────────────────────────────────────────────────────

const SchedulesTab: React.FC<{ isZh: boolean; notify: (m: string) => void }> = ({ isZh, notify }) => {
  const [state, setState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [schedules, setSchedules] = useState<any[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [scheduleType, setScheduleType] = useState<'once' | 'interval' | 'daily'>('daily');
  const [runAt, setRunAt] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState('60');
  const [timeOfDay, setTimeOfDay] = useState('09:00');
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    setState('loading');
    const res = await listRuntimeSchedules();
    const s = resultState(res);
    if (s === 'ok') {
      setSchedules(pickArray(res.data, ['schedules', 'items', 'list']));
      setState('ok');
    } else if (s === 'notEnabled') {
      setState('notEnabled');
    } else {
      setErrorMsg(res.error || (isZh ? '定时列表加载失败' : 'Failed to load schedules'));
      setState('error');
    }
  }, [isZh]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    if (!title.trim() || !prompt.trim()) {
      notify(isZh ? '请先写好名称和要做的事' : 'Please fill in title and prompt');
      return;
    }
    if (scheduleType === 'once' && !runAt) {
      notify(isZh ? '一次性任务需要选好执行时间' : 'Please pick a run time');
      return;
    }
    setCreating(true);
    // 映射到后端契约：kind=once/interval/cron，spec 与 taskTemplate 分开传
    const [hh, mm] = timeOfDay.split(':').map((n) => Number(n) || 0);
    const res = await createRuntimeSchedule({
      name: title.trim(),
      kind: scheduleType === 'once' ? 'once' : scheduleType === 'interval' ? 'interval' : 'cron',
      spec:
        scheduleType === 'once'
          ? { at: new Date(runAt).getTime() }
          : scheduleType === 'interval'
            ? { everyMs: Math.max(1, Number(intervalMinutes) || 60) * 60 * 1000 }
            : { expr: `${mm} ${hh} * * *` },
      taskTemplate: { title: title.trim(), prompt: prompt.trim(), kind: 'custom' },
    });
    setCreating(false);
    if (res.ok) {
      setTitle('');
      setPrompt('');
      setShowForm(false);
      notify(isZh ? '定时任务已创建' : 'Schedule created');
      void load();
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '定时功能未启用' : 'Schedules are not enabled');
    } else {
      notify(res.error || (isZh ? '创建失败，请重试' : 'Failed to create'));
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    const res = await deleteRuntimeSchedule(id);
    setBusyId(null);
    if (res.ok) {
      notify(isZh ? '已删除' : 'Deleted');
      void load();
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '定时功能未启用' : 'Not enabled');
    } else {
      notify(res.error || (isZh ? '删除失败，请重试' : 'Failed to delete'));
    }
  };

  const scheduleLabel = (s: any): string => {
    const t = String(s.kind || s.scheduleType || s.type || '').toLowerCase();
    const spec = (s.spec && typeof s.spec === 'object' ? s.spec : {}) as any;
    if (t === 'once') return isZh ? `一次性 · ${formatTime(spec.at ?? s.nextRunAt)}` : `Once · ${formatTime(spec.at ?? s.nextRunAt)}`;
    if (t === 'interval') {
      const mins = spec.everyMs ? Math.round(Number(spec.everyMs) / 60000) : s.intervalMinutes;
      return isZh ? `每 ${mins ?? '—'} 分钟一次` : `Every ${mins ?? '—'} min`;
    }
    if (t === 'cron' || t === 'daily') {
      const expr = String(spec.expr || '');
      const daily = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(expr);
      if (daily) {
        const time = `${String(Number(daily[2])).padStart(2, '0')}:${String(Number(daily[1])).padStart(2, '0')}`;
        return isZh ? `每天 ${time}` : `Daily ${time}`;
      }
      return isZh ? `定时规则 ${expr || '—'}` : `Cron ${expr || '—'}`;
    }
    return firstText(s, ['schedule', 'cron', 'description']) || '—';
  };

  if (state === 'loading') return <LoadingState isZh={isZh} />;
  if (state === 'notEnabled') return <NotEnabledState isZh={isZh} onRetry={() => void load()} />;
  if (state === 'error') return <ErrorState isZh={isZh} message={errorMsg} onRetry={() => void load()} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6b7280]">{isZh ? `共 ${schedules.length} 个定时任务` : `${schedules.length} schedules`}</p>
        <button type="button" onClick={() => setShowForm((v) => !v)} className={primaryBtnCls}>
          <Plus className="h-3.5 w-3.5" />
          {isZh ? '新建定时' : 'New schedule'}
        </button>
      </div>

      {showForm && (
        <div className="rounded-2xl bg-[#f9fafb] p-4 ring-1 ring-black/[0.05]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>{isZh ? '名称' : 'Title'}</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isZh ? '比如：每天早上整理单词' : 'e.g. Daily words'} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{isZh ? '什么时候做' : 'When'}</label>
              <select value={scheduleType} onChange={(e) => setScheduleType(e.target.value as any)} className={inputCls}>
                <option value="once">{isZh ? '一次性' : 'Once'}</option>
                <option value="interval">{isZh ? '每隔一段时间' : 'Interval'}</option>
                <option value="daily">{isZh ? '每天固定时间' : 'Daily'}</option>
              </select>
            </div>
            {scheduleType === 'once' && (
              <div>
                <label className={labelCls}>{isZh ? '执行时间' : 'Run at'}</label>
                <input type="datetime-local" value={runAt} onChange={(e) => setRunAt(e.target.value)} className={inputCls} />
              </div>
            )}
            {scheduleType === 'interval' && (
              <div>
                <label className={labelCls}>{isZh ? '间隔（分钟）' : 'Every (minutes)'}</label>
                <input type="number" min={1} value={intervalMinutes} onChange={(e) => setIntervalMinutes(e.target.value)} className={inputCls} />
              </div>
            )}
            {scheduleType === 'daily' && (
              <div>
                <label className={labelCls}>{isZh ? '每天几点' : 'Time of day'}</label>
                <input type="time" value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value)} className={inputCls} />
              </div>
            )}
            <div className="sm:col-span-2">
              <label className={labelCls}>{isZh ? '要 ONE AI 做的事' : 'Prompt'}</label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={3}
                placeholder={isZh ? '写清楚要做的事，到时间 ONE AI 会自己开始做' : 'Describe the recurring work'}
                className="w-full rounded-xl bg-white px-3 py-2 text-xs text-[#111827] ring-1 ring-black/[0.08] outline-none focus:ring-[#111827]/30"
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" disabled={creating} onClick={() => void handleCreate()} className={primaryBtnCls}>
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isZh ? '保存定时' : 'Save'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className={ghostBtnCls}>
              {isZh ? '取消' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {schedules.length === 0 ? (
        <EmptyState isZh={isZh} textZh="还没有定时任务。点「新建定时」，让 ONE AI 按时自己干活。" textEn="No schedules yet." />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {schedules.map((s: any, i: number) => {
            const id = String(s.id ?? i);
            return (
              <div key={id} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                    {firstText(s, ['name', 'title']) || firstText(s.taskTemplate, ['title']) || (isZh ? '未命名定时' : 'Untitled')}
                  </p>
                  {typeof s.enabled === 'boolean' ? (
                    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${s.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-zinc-200 text-zinc-600'}`}>
                      {s.enabled ? (isZh ? '已开启' : 'On') : isZh ? '已停用' : 'Off'}
                    </span>
                  ) : s.status ? (
                    <StatusBadge status={s.status} isZh={isZh} />
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-[#6b7280]">{scheduleLabel(s)}</p>
                {(firstText(s.taskTemplate, ['prompt']) || firstText(s, ['prompt', 'description'])) && (
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6b7280]">
                    {firstText(s.taskTemplate, ['prompt']) || firstText(s, ['prompt', 'description'])}
                  </p>
                )}
                {(s.nextRunAt || s.lastRunAt) && (
                  <p className="mt-2 text-[11px] text-[#9ca3af]">
                    {s.nextRunAt && <span className="mr-2">{isZh ? '下次' : 'Next'} {formatTime(s.nextRunAt)}</span>}
                    {s.lastRunAt && <span>{isZh ? '上次' : 'Last'} {formatTime(s.lastRunAt)}</span>}
                  </p>
                )}
                <div className="mt-3">
                  <button type="button" disabled={busyId === id} onClick={() => void handleDelete(id)} className={ghostBtnCls}>
                    <Trash2 className="h-3 w-3" />
                    {isZh ? '删除' : 'Delete'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ── 子智能体页签 ──────────────────────────────────────────────────────

const AgentsTab: React.FC<{ isZh: boolean; notify: (m: string) => void }> = ({ isZh, notify }) => {
  const [rolesState, setRolesState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [runsState, setRunsState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [roles, setRoles] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [runDetail, setRunDetail] = useState<any | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRolesState('loading');
    setRunsState('loading');
    const [r, u] = await Promise.all([listOrchestratorRoles(), listOrchestratorRuns()]);
    const rs = resultState(r);
    setRolesState(rs);
    if (r.ok) setRoles(pickArray(r.data, ['roles', 'items', 'list']));
    const us = resultState(u);
    setRunsState(us);
    if (u.ok) setRuns(pickArray(u.data, ['runs', 'items', 'list']));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openRun = async (id: string) => {
    if (detailId === id) {
      setDetailId(null);
      setRunDetail(null);
      return;
    }
    setDetailId(id);
    setRunDetail(null);
    const res = await getOrchestratorRun(id);
    if (res.ok) {
      // 后端返回 { run, subtasks }，subtasks 与 run 平级，合并后统一展示
      const runObj = pickObject(res.data, ['run']);
      const subtasks = pickArray(res.data, ['subtasks', 'steps', 'logs', 'events', 'tasks']);
      setRunDetail({ ...runObj, subtasks });
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '运行详情未启用' : 'Run details not enabled');
      setDetailId(null);
    } else {
      notify(res.error || (isZh ? '详情加载失败' : 'Failed to load details'));
      setDetailId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '子智能体分工' : 'Agent roles'}</p>
        {rolesState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : rolesState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : rolesState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '分工列表加载失败' : 'Failed to load roles'} onRetry={() => void load()} />
        ) : roles.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有子智能体分工。" textEn="No roles yet." />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {roles.map((r: any, i: number) => (
              <div key={String(r.id ?? i)} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                <p className="text-sm font-medium text-[#111827]">{firstText(r, ['nameZh', 'name', 'title', 'role', 'id']) || (isZh ? '子智能体' : 'Agent')}</p>
                {firstText(r, ['dutyZh', 'description', 'desc', 'duty', 'summary']) && (
                  <p className="mt-1 text-xs leading-relaxed text-[#6b7280]">{firstText(r, ['dutyZh', 'description', 'desc', 'duty', 'summary'])}</p>
                )}
                {r.status && (
                  <div className="mt-2">
                    <StatusBadge status={r.status} isZh={isZh} />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '协作运行记录' : 'Runs'}</p>
        {runsState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : runsState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : runsState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '运行记录加载失败' : 'Failed to load runs'} onRetry={() => void load()} />
        ) : runs.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有协作运行记录。" textEn="No runs yet." />
        ) : (
          <div className="space-y-2">
            {runs.map((u: any, i: number) => {
              const id = String(u.id ?? i);
              const open = detailId === id;
              const steps = runDetail && open ? pickArray(runDetail, ['subtasks', 'steps', 'logs', 'events', 'tasks']) : [];
              return (
                <div key={id} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                      {firstText(u, ['title', 'goal', 'name', 'prompt']) || (isZh ? '一次协作运行' : 'Run')}
                    </p>
                    {u.status && <StatusBadge status={u.status} isZh={isZh} />}
                  </div>
                  <p className="mt-1 text-[11px] text-[#9ca3af]">{formatTime(u.createdAt ?? u.startedAt ?? u.updatedAt)}</p>
                  <button type="button" onClick={() => void openRun(id)} className={`${ghostBtnCls} mt-2`}>
                    {open ? (isZh ? '收起' : 'Collapse') : isZh ? '看过程' : 'View steps'}
                  </button>
                  {open && (
                    <div className="mt-3 space-y-1.5">
                      {runDetail && resultText(runDetail.report) && (
                        <p className="whitespace-pre-wrap break-words rounded-xl bg-emerald-50 px-3 py-2 text-xs leading-relaxed text-[#111827]">
                          {resultText(runDetail.report)}
                        </p>
                      )}
                      {!runDetail ? (
                        <LoadingState isZh={isZh} />
                      ) : steps.length === 0 ? (
                        <p className="text-xs text-[#9ca3af]">{isZh ? '暂无过程记录。' : 'No steps recorded.'}</p>
                      ) : (
                        steps.map((s: any, j: number) => (
                          <div key={j} className="rounded-xl bg-[#f9fafb] px-3 py-2 ring-1 ring-black/[0.04]">
                            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#111827]">
                              {typeof s === 'string'
                                ? s
                                : [firstText(s, ['role']), firstText(s, ['title', 'message', 'text', 'content'])]
                                    .filter(Boolean)
                                    .join(' · ') || JSON.stringify(s)}
                            </p>
                            {typeof s === 'object' && s && firstText(s, ['summary']) && (
                              <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#6b7280]">{firstText(s, ['summary'])}</p>
                            )}
                            {typeof s === 'object' && s && firstText(s, ['error']) && (
                              <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-rose-600">{firstText(s, ['error'])}</p>
                            )}
                            {typeof s === 'object' && s && s.status && (
                              <div className="mt-1">
                                <StatusBadge status={s.status} isZh={isZh} />
                              </div>
                            )}
                          </div>
                        ))
                      )}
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

// ── 浏览器页签 ────────────────────────────────────────────────────────

const BrowserTab: React.FC<{ isZh: boolean }> = ({ isZh }) => {
  const [capState, setCapState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [taskState, setTaskState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [capabilities, setCapabilities] = useState<any>({});
  const [capList, setCapList] = useState<any[]>([]);
  const [boundaries, setBoundaries] = useState<string[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);

  const load = useCallback(async () => {
    setCapState('loading');
    setTaskState('loading');
    const [c, t] = await Promise.all([getBrowserCapabilities(), listBrowserTasks()]);
    const cs = resultState(c);
    setCapState(cs);
    if (c.ok) {
      const obj = pickObject(c.data, ['capabilities']);
      setCapabilities(obj);
      setCapList(pickArray(c.data, ['capabilities', 'items', 'list', 'features']));
      setBoundaries(pickArray(c.data, ['boundaries']).map((b: any) => String(b)));
    }
    const ts = resultState(t);
    setTaskState(ts);
    if (t.ok) setTasks(pickArray(t.data, ['tasks', 'items', 'list']));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const capEntries = Object.entries(capabilities || {}).filter(
    ([, v]) => typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number'
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '浏览器能做的事' : 'Capabilities'}</p>
        {capState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : capState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : capState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '能力列表加载失败' : 'Failed to load capabilities'} onRetry={() => void load()} />
        ) : capList.length > 0 ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {capList.map((c: any, i: number) => {
                const available = typeof c === 'object' && c ? c.available !== false : true;
                return (
                  <div key={i} className="flex items-start gap-2 rounded-xl bg-[#f9fafb] px-3 py-2.5 ring-1 ring-black/[0.04]">
                    {available ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#111827]">
                        {typeof c === 'string' ? c : firstText(c, ['zh', 'name', 'title', 'id']) || (isZh ? '一项能力' : 'Capability')}
                      </p>
                      {typeof c === 'object' && c && !available && firstText(c, ['reason']) && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-amber-600">{firstText(c, ['reason'])}</p>
                      )}
                      {typeof c === 'object' && c && available && firstText(c, ['description', 'desc']) && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[#6b7280]">{firstText(c, ['description', 'desc'])}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {boundaries.length > 0 && (
              <div className="rounded-xl bg-amber-50 px-3 py-2.5 ring-1 ring-amber-100">
                <p className="mb-1 text-[11px] font-medium text-amber-700">{isZh ? '如实说明边界' : 'Known limits'}</p>
                <ul className="list-inside list-disc space-y-0.5 text-[11px] leading-relaxed text-amber-700">
                  {boundaries.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : capEntries.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {capEntries.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-2 rounded-xl bg-[#f9fafb] px-3 py-2.5 ring-1 ring-black/[0.04]">
                <span className="text-xs text-[#374151]">{k}</span>
                <span className="text-xs font-medium text-[#111827]">{typeof v === 'boolean' ? (v ? (isZh ? '支持' : 'Yes') : isZh ? '不支持' : 'No') : String(v)}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState isZh={isZh} textZh="暂时没有能力说明。" textEn="No capability info yet." />
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '网页操作记录' : 'Browser tasks'}</p>
        {taskState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : taskState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : taskState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '记录加载失败' : 'Failed to load tasks'} onRetry={() => void load()} />
        ) : tasks.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有网页操作记录。让 ONE AI 打开网页干活后，这里会留下记录。" textEn="No browser tasks yet." />
        ) : (
          <div className="space-y-2">
            {tasks.map((t: any, i: number) => (
              <div key={String(t.id ?? i)} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                    {firstText(t, ['url', 'title', 'goal', 'prompt', 'action']) || (isZh ? '一次网页操作' : 'Browser task')}
                  </p>
                  {t.status && <StatusBadge status={t.status} isZh={isZh} />}
                </div>
                {firstText(t, ['detail', 'summary', 'result', 'description']) && (
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6b7280]">{firstText(t, ['detail', 'summary', 'result', 'description'])}</p>
                )}
                <p className="mt-1 text-[11px] text-[#9ca3af]">{formatTime(t.createdAt ?? t.updatedAt)}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ── 工作空间页签 ──────────────────────────────────────────────────────

const WorkspaceTab: React.FC<{ isZh: boolean }> = ({ isZh }) => {
  const [usageState, setUsageState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [fileState, setFileState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [jobState, setJobState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [usage, setUsage] = useState<any>({});
  const [files, setFiles] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);

  const load = useCallback(async () => {
    setUsageState('loading');
    setFileState('loading');
    setJobState('loading');
    const [u, f, j] = await Promise.all([getWorkspaceUsage(), listWorkspaceFiles(), listWorkspaceJobs()]);
    setUsageState(resultState(u));
    if (u.ok) setUsage(pickObject(u.data, ['usage']));
    setFileState(resultState(f));
    if (f.ok) setFiles(pickArray(f.data, ['files', 'items', 'list']));
    setJobState(resultState(j));
    if (j.ok) setJobs(pickArray(j.data, ['jobs', 'items', 'list']));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const usageCards: { label: string; value: string }[] = [];
  if (usage && typeof usage === 'object') {
    const used = usage.totalBytes ?? usage.usedBytes ?? usage.used ?? usage.storageUsed;
    const limit = usage.maxTotalBytes ?? usage.total ?? usage.quotaBytes ?? usage.limitBytes;
    const fileCount = usage.fileCount ?? usage.files;
    const maxFiles = usage.maxFiles;
    if (used != null) usageCards.push({ label: isZh ? '已用空间' : 'Used', value: formatBytes(used) });
    if (limit != null) usageCards.push({ label: isZh ? '空间上限' : 'Limit', value: formatBytes(limit) });
    if (fileCount != null) usageCards.push({ label: isZh ? '文件数量' : 'Files', value: maxFiles != null ? `${fileCount} / ${maxFiles}` : String(fileCount) });
    if (usageCards.length === 0) {
      for (const [k, v] of Object.entries(usage)) {
        if (typeof v === 'number' || typeof v === 'string') usageCards.push({ label: k, value: String(v) });
      }
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '空间用量' : 'Usage'}</p>
        {usageState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : usageState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : usageState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '用量加载失败' : 'Failed to load usage'} onRetry={() => void load()} />
        ) : usageCards.length === 0 ? (
          <EmptyState isZh={isZh} textZh="暂时没有用量数据。" textEn="No usage data yet." />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {usageCards.slice(0, 6).map((c, i) => (
              <div key={i} className="rounded-2xl bg-[#f9fafb] p-3.5 ring-1 ring-black/[0.04]">
                <div className="text-[11px] text-[#6b7280]">{c.label}</div>
                <div className="mt-1 text-base font-semibold text-[#111827]">{c.value}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '文件' : 'Files'}</p>
        {fileState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : fileState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : fileState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '文件列表加载失败' : 'Failed to load files'} onRetry={() => void load()} />
        ) : files.length === 0 ? (
          <EmptyState isZh={isZh} textZh="工作空间里还没有文件。" textEn="No files yet." />
        ) : (
          <div className="space-y-1.5">
            {files.map((f: any, i: number) => (
              <div key={String(f.id ?? f.path ?? i)} className="flex items-center justify-between gap-2 rounded-xl bg-[#f9fafb] px-3 py-2.5 ring-1 ring-black/[0.04]">
                <p className="min-w-0 flex-1 truncate text-xs font-medium text-[#111827]">
                  {typeof f === 'string'
                    ? f
                    : `${f?.type === 'dir' ? (isZh ? '文件夹 · ' : 'Folder · ') : ''}${firstText(f, ['path', 'name', 'fileName']) || (isZh ? '一个文件' : 'File')}`}
                </p>
                <span className="shrink-0 text-[11px] text-[#9ca3af]">
                  {typeof f === 'object' && f && f.type !== 'dir' ? formatBytes(f.size ?? f.sizeBytes) : ''}
                  {typeof f === 'object' && f && (f.mtimeMs || f.updatedAt || f.modifiedAt) ? ` · ${formatTime(f.mtimeMs ?? f.updatedAt ?? f.modifiedAt)}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '后台作业' : 'Jobs'}</p>
        {jobState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : jobState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : jobState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '作业列表加载失败' : 'Failed to load jobs'} onRetry={() => void load()} />
        ) : jobs.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有后台作业。" textEn="No jobs yet." />
        ) : (
          <div className="space-y-2">
            {jobs.map((j: any, i: number) => (
              <div key={String(j.id ?? i)} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                    {firstText(j, ['cmd', 'title', 'name', 'command', 'kind']) || (isZh ? '一个作业' : 'Job')}
                  </p>
                  {j.status ? (
                    <StatusBadge status={j.status} isZh={isZh} />
                  ) : typeof j.exitCode === 'number' ? (
                    <StatusBadge status={j.exitCode === 0 ? 'succeeded' : 'failed'} isZh={isZh} />
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-[#9ca3af]">
                  {formatTime(j.createdAt ?? j.updatedAt ?? j.startedAt)}
                  {typeof j.durationMs === 'number' && <span> · {(j.durationMs / 1000).toFixed(1)}s</span>}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ── 记忆页签 ──────────────────────────────────────────────────────────

const MemoryTab: React.FC<{ isZh: boolean; notify: (m: string) => void }> = ({ isZh, notify }) => {
  const [statusState, setStatusState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [listState, setListState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [statusInfo, setStatusInfo] = useState<any>({});
  const [memories, setMemories] = useState<any[]>([]);
  const [playbooks, setPlaybooks] = useState<any[]>([]);
  const [playbookState, setPlaybookState] = useState<'loading' | 'ok' | 'disabled' | 'error'>('loading');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatusState('loading');
    setListState('loading');
    const [s, l, p] = await Promise.all([getAgentMemoryStatus(), listAgentMemories(), listAgentPlaybooks()]);
    setStatusState(resultState(s));
    if (s.ok) {
      const obj = pickObject(s.data, ['status']);
      // 统计数据在 stats 子对象里，合并展示（总数等）
      const stats = obj.stats && typeof obj.stats === 'object' ? obj.stats : {};
      setStatusInfo({ ...obj, ...stats });
    }
    setListState(resultState(l));
    if (l.ok) setMemories(pickArray(l.data, ['memories', 'items', 'list']));
    if (p.ok) {
      setPlaybooks(pickArray(p.data, ['playbooks', 'items', 'list']));
      setPlaybookState('ok');
    } else if (p.status === 404) {
      setPlaybooks([]);
      setPlaybookState('disabled');
    } else {
      setPlaybookState('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDelete = async (id: string) => {
    setBusyId(id);
    const res = await deleteAgentMemory(id);
    setBusyId(null);
    if (res.ok) {
      notify(isZh ? '这条记忆已删除' : 'Memory deleted');
      void load();
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '记忆功能未启用' : 'Memory is not enabled');
    } else {
      notify(res.error || (isZh ? '删除失败，请重试' : 'Failed to delete'));
    }
  };

  const handlePlaybookToggle = async (id: string, enabled: boolean) => {
    setBusyId(id);
    const res = await setAgentPlaybookEnabled(id, enabled);
    setBusyId(null);
    if (res.ok) {
      notify(enabled ? (isZh ? '经验已启用' : 'Playbook enabled') : (isZh ? '经验已停用' : 'Playbook disabled'));
      void load();
    } else {
      notify(res.error || (isZh ? '更新经验状态失败' : 'Failed to update playbook'));
    }
  };

  const handlePlaybookDelete = async (id: string) => {
    setBusyId(id);
    const res = await deleteAgentPlaybook(id);
    setBusyId(null);
    if (res.ok) {
      notify(isZh ? '经验已删除' : 'Playbook deleted');
      void load();
    } else {
      notify(res.error || (isZh ? '删除经验失败' : 'Failed to delete playbook'));
    }
  };

  const statusEntries = Object.entries(statusInfo || {}).filter(
    ([k, v]) =>
      (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') &&
      !['userId', 'success', 'frontendWiring'].includes(k)
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '记忆状态' : 'Memory status'}</p>
        {statusState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : statusState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : statusState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '记忆状态加载失败' : 'Failed to load status'} onRetry={() => void load()} />
        ) : statusEntries.length === 0 ? (
          <EmptyState isZh={isZh} textZh="暂时没有状态数据。" textEn="No status data yet." />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {statusEntries.slice(0, 6).map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-[#f9fafb] p-3.5 ring-1 ring-black/[0.04]">
                <div className="text-[11px] text-[#6b7280]">{k}</div>
                <div className="mt-1 truncate text-base font-semibold text-[#111827]">
                  {typeof v === 'boolean' ? (v ? (isZh ? '开' : 'On') : isZh ? '关' : 'Off') : String(v)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">
          {isZh ? `长期记忆（${memories.length} 条）` : `Memories (${memories.length})`}
        </p>
        {listState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : listState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : listState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '记忆列表加载失败' : 'Failed to load memories'} onRetry={() => void load()} />
        ) : memories.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有长期记忆。和 ONE AI 聊天时说「记住…」，重要的事会存到这里。" textEn="No memories yet." />
        ) : (
          <div className="space-y-1.5">
            {memories.map((m: any, i: number) => {
              const id = String(m.id ?? i);
              return (
                <div key={id} className="flex items-start justify-between gap-2 rounded-xl bg-[#f9fafb] px-3 py-2.5 ring-1 ring-black/[0.04]">
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#111827]">
                      {firstText(m, ['summary', 'content', 'text', 'memory']) || (isZh ? '一条记忆' : 'Memory')}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                      {firstText(m, ['category', 'kind']) && <span className="mr-2">{firstText(m, ['category', 'kind'])}</span>}
                      {formatTime(m.createdAt ?? m.updatedAt)}
                    </p>
                  </div>
                  <button type="button" disabled={busyId === id} onClick={() => void handleDelete(id)} className={ghostBtnCls}>
                    <Trash2 className="h-3 w-3" />
                    {isZh ? '删除' : 'Delete'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#111827]">
            {isZh ? `程序化经验（${playbooks.length} 条）` : `Playbooks (${playbooks.length})`}
          </p>
          <span className="text-[10px] text-[#9ca3af]">
            {isZh ? '仅收录独立验证通过的步骤' : 'Only independently verified steps'}
          </span>
        </div>
        {playbookState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : playbookState === 'disabled' ? (
          <EmptyState isZh={isZh} textZh="程序化经验尚未启用。" textEn="Procedural memory is not enabled." />
        ) : playbookState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '经验列表加载失败' : 'Failed to load playbooks'} onRetry={() => void load()} />
        ) : playbooks.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有经过独立验证的经验。任务验证成功后会自动沉淀。" textEn="No independently verified playbooks yet." />
        ) : (
          <div className="space-y-2">
            {playbooks.map((item: any) => {
              const id = String(item.id || '');
              const enabled = item.enabled === true;
              const verifiedSteps = Array.isArray(item.verifiedSteps) ? item.verifiedSteps : [];
              const pitfalls = Array.isArray(item.pitfalls) ? item.pitfalls : [];
              return (
                <div key={id} className="rounded-xl bg-[#f9fafb] px-3 py-3 ring-1 ring-black/[0.04]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-xs font-semibold text-[#111827]">{firstText(item, ['triggerPattern', 'domain'])}</p>
                      <p className="mt-1 text-[10px] text-[#6b7280]">
                        {String(item.domain || 'general')} · {isZh ? '成功' : 'Success'} {Number(item.successCount || 0)} / {isZh ? '失败' : 'Failed'} {Number(item.failCount || 0)} · {Math.round(Number(item.successRate || 0) * 100)}%
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" disabled={!id || busyId === id} onClick={() => void handlePlaybookToggle(id, !enabled)} className={ghostBtnCls}>
                        {enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                        {enabled ? (isZh ? '停用' : 'Disable') : (isZh ? '启用' : 'Enable')}
                      </button>
                      <button type="button" disabled={!id || busyId === id} onClick={() => void handlePlaybookDelete(id)} className={ghostBtnCls}>
                        <Trash2 className="h-3 w-3" />
                        {isZh ? '删除' : 'Delete'}
                      </button>
                    </div>
                  </div>
                  {verifiedSteps.length > 0 && (
                    <div className="mt-2">
                      <p className="text-[10px] font-medium text-[#6b7280]">{isZh ? '已验证步骤' : 'Verified steps'}</p>
                      <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11px] leading-relaxed text-[#374151]">
                        {verifiedSteps.slice(0, 8).map((step: string, index: number) => <li key={index}>{step}</li>)}
                      </ol>
                    </div>
                  )}
                  {pitfalls.length > 0 && (
                    <p className="mt-2 break-words text-[11px] leading-relaxed text-[#9a3412]">
                      {isZh ? '避坑：' : 'Pitfalls: '}{pitfalls.slice(0, 5).join('；')}
                    </p>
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

// ── 安全页签 ──────────────────────────────────────────────────────────

const SecurityTab: React.FC<{
  isZh: boolean;
  isBoss: boolean;
  notify: (m: string) => void;
  onEmergencyChange: (on: boolean | null) => void;
}> = ({ isZh, isBoss, notify, onEmergencyChange }) => {
  const [statusState, setStatusState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [matrixState, setMatrixState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [auditState, setAuditState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [statusInfo, setStatusInfo] = useState<any>({});
  const [matrix, setMatrix] = useState<any>({});
  const [matrixRows, setMatrixRows] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [emergencyOn, setEmergencyOn] = useState<boolean | null>(null);
  const [stopBusy, setStopBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  const load = useCallback(async () => {
    setStatusState('loading');
    setMatrixState('loading');
    setAuditState('loading');
    const [s, m, a] = await Promise.all([getSecurityStatus(), getSecurityMatrix(), getSecurityAudit()]);
    setStatusState(resultState(s));
    if (s.ok) {
      const obj = pickObject(s.data, ['status']);
      setStatusInfo(obj);
      const on = obj.emergencyStopped ?? obj.emergencyStop ?? obj.emergency_stop ?? obj.stopped ?? obj.emergency;
      const val = typeof on === 'boolean' ? on : null;
      setEmergencyOn(val);
      onEmergencyChange(val);
    }
    setMatrixState(resultState(m));
    if (m.ok) {
      setMatrix(pickObject(m.data, ['matrix']));
      setMatrixRows(pickArray(m.data, ['matrix', 'rows', 'items', 'rules']));
    }
    setAuditState(resultState(a));
    if (a.ok) setAudit(pickArray(a.data, ['rows', 'audit', 'items', 'list', 'logs']));
  }, [onEmergencyChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEmergencyStop = async () => {
    const next = !(emergencyOn === true);
    setStopBusy(true);
    const res = await setEmergencyStop(next);
    setStopBusy(false);
    setConfirmStop(false);
    if (res.ok) {
      const actual = typeof res.data?.emergencyStopped === 'boolean' ? res.data.emergencyStopped : next;
      setEmergencyOn(actual);
      onEmergencyChange(actual);
      notify(
        typeof res.data?.message === 'string' && res.data.message
          ? res.data.message
          : actual
            ? isZh ? '急停已开启，后台任务会停下来' : 'Emergency stop on'
            : isZh ? '急停已关闭' : 'Emergency stop off'
      );
      void load();
    } else if (isNotEnabledStatus(res.status)) {
      notify(isZh ? '安全功能未启用' : 'Security is not enabled');
    } else {
      notify(res.error || (isZh ? '操作失败，请重试' : 'Failed, please retry'));
    }
  };

  const statusEntries = Object.entries(statusInfo || {}).filter(
    ([, v]) => typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number'
  );

  // 矩阵：优先行数组（后端为分级数组：tier/labelZh/description/bossOnly/alwaysConfirm）；否则把对象展开成键值行
  const matrixDisplayRows: { name: string; value: string }[] =
    matrixRows.length > 0
      ? matrixRows.map((r: any) => {
          const ruleParts: string[] = [];
          if (r?.bossOnly) ruleParts.push(isZh ? '仅负责人' : 'Boss only');
          if (r?.alwaysConfirm) ruleParts.push(isZh ? '每次确认' : 'Always confirm');
          const desc = firstText(r, ['description', 'desc']);
          return {
            name: firstText(r, ['labelZh', 'name', 'tier', 'action', 'capability', 'permission', 'key']) || (isZh ? '一项权限' : 'Permission'),
            value:
              [desc, ruleParts.join(' · ')].filter(Boolean).join(' — ') ||
              firstText(r, ['level', 'value', 'policy', 'mode']) ||
              (typeof r?.allowed === 'boolean' ? (r.allowed ? (isZh ? '允许' : 'Allowed') : isZh ? '禁止' : 'Denied') : ''),
          };
        })
      : Object.entries(matrix || {})
          .filter(([, v]) => typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number')
          .map(([k, v]) => ({ name: k, value: typeof v === 'boolean' ? (v ? (isZh ? '允许' : 'Allowed') : isZh ? '禁止' : 'Denied') : String(v) }));

  return (
    <div className="space-y-5">
      {/* 急停（仅负责人） */}
      {isBoss && (
        <div className={`rounded-2xl p-4 ring-1 ${emergencyOn ? 'bg-rose-50 ring-rose-100' : 'bg-[#f9fafb] ring-black/[0.04]'}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#111827]">{isZh ? '急停开关' : 'Emergency stop'}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#6b7280]">
                {emergencyOn
                  ? isZh ? '急停已开启：后台任务已停下。关掉后才会继续。' : 'On: background work is stopped.'
                  : isZh ? '出问题时一键停下所有后台任务。' : 'Stop all background work at once.'}
              </p>
            </div>
            {!confirmStop ? (
              <button
                type="button"
                onClick={() => setConfirmStop(true)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-medium text-white cursor-pointer ${
                  emergencyOn ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Square className="h-3.5 w-3.5" />
                {emergencyOn ? (isZh ? '关闭急停' : 'Turn off') : isZh ? '开启急停' : 'Turn on'}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button type="button" disabled={stopBusy} onClick={() => void handleEmergencyStop()} className={primaryBtnCls}>
                  {stopBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {isZh ? '确认' : 'Confirm'}
                </button>
                <button type="button" onClick={() => setConfirmStop(false)} className={ghostBtnCls}>
                  {isZh ? '取消' : 'Cancel'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '安全状态' : 'Security status'}</p>
        {statusState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : statusState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : statusState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '安全状态加载失败' : 'Failed to load status'} onRetry={() => void load()} />
        ) : statusEntries.length === 0 ? (
          <EmptyState isZh={isZh} textZh="暂时没有状态数据。" textEn="No status data yet." />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {statusEntries.slice(0, 6).map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-[#f9fafb] p-3.5 ring-1 ring-black/[0.04]">
                <div className="text-[11px] text-[#6b7280]">{k}</div>
                <div className="mt-1 truncate text-base font-semibold text-[#111827]">
                  {typeof v === 'boolean' ? (v ? (isZh ? '开' : 'On') : isZh ? '关' : 'Off') : String(v)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '权限矩阵' : 'Permission matrix'}</p>
        {matrixState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : matrixState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : matrixState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '权限矩阵加载失败' : 'Failed to load matrix'} onRetry={() => void load()} />
        ) : matrixDisplayRows.length === 0 ? (
          <EmptyState isZh={isZh} textZh="暂时没有权限数据。" textEn="No permission data yet." />
        ) : (
          <div className="overflow-x-auto rounded-2xl ring-1 ring-black/[0.06]">
            <table className="w-full min-w-[320px] text-left text-xs">
              <thead>
                <tr className="bg-[#f9fafb] text-[#6b7280]">
                  <th className="px-4 py-2.5 font-medium">{isZh ? '能力 / 操作' : 'Capability'}</th>
                  <th className="px-4 py-2.5 font-medium">{isZh ? '规则' : 'Rule'}</th>
                </tr>
              </thead>
              <tbody>
                {matrixDisplayRows.map((r, i) => (
                  <tr key={i} className="border-t border-black/[0.04]">
                    <td className="px-4 py-2.5 font-medium text-[#111827]">{r.name}</td>
                    <td className="px-4 py-2.5 text-[#374151]">{r.value || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '安全审计记录' : 'Audit log'}</p>
        {auditState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : auditState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : auditState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '审计记录加载失败' : 'Failed to load audit'} onRetry={() => void load()} />
        ) : audit.length === 0 ? (
          <EmptyState isZh={isZh} textZh="还没有审计记录。" textEn="No audit entries yet." />
        ) : (
          <div className="space-y-1.5">
            {audit.map((a: any, i: number) => (
              <div key={String(a.id ?? i)} className="rounded-xl bg-[#f9fafb] px-3 py-2.5 ring-1 ring-black/[0.04]">
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#111827]">
                  {[firstText(a, ['action', 'message', 'event', 'summary', 'title']), firstText(a, ['target'])].filter(Boolean).join(' · ') || (isZh ? '一条记录' : 'Entry')}
                </p>
                <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                  {firstText(a, ['result']) && <span className="mr-2">{firstText(a, ['result'])}</span>}
                  {firstText(a, ['actor', 'by', 'source']) && <span className="mr-2">{firstText(a, ['actor', 'by', 'source'])}</span>}
                  {formatTime(a.createdAt ?? a.time ?? a.at)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ── 工具页签 ──────────────────────────────────────────────────────────

const ToolsTab: React.FC<{ isZh: boolean }> = ({ isZh }) => {
  const [healthState, setHealthState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [catalogState, setCatalogState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [healthInfo, setHealthInfo] = useState<any>({});
  const [tools, setTools] = useState<any[]>([]);

  const load = useCallback(async () => {
    setHealthState('loading');
    setCatalogState('loading');
    const [h, c] = await Promise.all([getToolsHealth(), getToolsCatalog()]);
    setHealthState(resultState(h));
    if (h.ok) setHealthInfo(pickObject(h.data, ['health']));
    setCatalogState(resultState(c));
    if (c.ok) setTools(pickArray(c.data, ['tools', 'catalog', 'items', 'list']));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const healthEntries = Object.entries(healthInfo || {}).filter(
    ([, v]) => typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number'
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? '工具健康状态' : 'Tool health'}</p>
        {healthState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : healthState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : healthState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '健康状态加载失败' : 'Failed to load health'} onRetry={() => void load()} />
        ) : healthEntries.length === 0 ? (
          <EmptyState isZh={isZh} textZh="暂时没有健康数据。" textEn="No health data yet." />
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {healthEntries.slice(0, 6).map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-[#f9fafb] p-3.5 ring-1 ring-black/[0.04]">
                  <div className="text-[11px] text-[#6b7280]">{k}</div>
                  <div className="mt-1 truncate text-base font-semibold text-[#111827]">
                    {typeof v === 'boolean' ? (v ? (isZh ? '正常' : 'OK') : isZh ? '异常' : 'Down') : String(v)}
                  </div>
                </div>
              ))}
            </div>
            {Array.isArray(healthInfo.issues) && healthInfo.issues.length > 0 && (
              <div className="rounded-xl bg-amber-50 px-3 py-2.5 ring-1 ring-amber-100">
                <p className="mb-1 text-[11px] font-medium text-amber-700">
                  {isZh ? `发现 ${healthInfo.issues.length} 个问题` : `${healthInfo.issues.length} issues`}
                </p>
                <ul className="list-inside list-disc space-y-0.5 text-[11px] leading-relaxed text-amber-700">
                  {healthInfo.issues.slice(0, 8).map((issue: any, i: number) => (
                    <li key={i}>{typeof issue === 'string' ? issue : firstText(issue, ['issue', 'message', 'tool']) || JSON.stringify(issue)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-[#111827]">{isZh ? `工具目录（${tools.length} 个）` : `Catalog (${tools.length})`}</p>
        {catalogState === 'loading' ? (
          <LoadingState isZh={isZh} />
        ) : catalogState === 'notEnabled' ? (
          <NotEnabledState isZh={isZh} onRetry={() => void load()} />
        ) : catalogState === 'error' ? (
          <ErrorState isZh={isZh} message={isZh ? '工具目录加载失败' : 'Failed to load catalog'} onRetry={() => void load()} />
        ) : tools.length === 0 ? (
          <EmptyState isZh={isZh} textZh="工具目录还是空的。" textEn="Catalog is empty." />
        ) : (
          <div className="overflow-x-auto rounded-2xl ring-1 ring-black/[0.06]">
            <table className="w-full min-w-[360px] text-left text-xs">
              <thead>
                <tr className="bg-[#f9fafb] text-[#6b7280]">
                  <th className="px-4 py-2.5 font-medium">{isZh ? '工具' : 'Tool'}</th>
                  <th className="px-4 py-2.5 font-medium">{isZh ? '说明' : 'Description'}</th>
                  <th className="px-4 py-2.5 font-medium">{isZh ? '状态' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t: any, i: number) => (
                  <tr key={String(t.id ?? t.name ?? i)} className="border-t border-black/[0.04]">
                    <td className="px-4 py-2.5 font-medium text-[#111827]">{firstText(t, ['name', 'title', 'id']) || (isZh ? '一个工具' : 'Tool')}</td>
                    <td className="px-4 py-2.5 text-[#6b7280]">
                      {firstText(t, ['description', 'desc', 'summary']) || '—'}
                      {t.requiresConfirm ? <span className="ml-1 text-amber-600">{isZh ? '（需确认）' : '(confirm)'}</span> : null}
                    </td>
                    <td className="px-4 py-2.5">
                      {t.status ? (
                        <StatusBadge status={t.status} isZh={isZh} />
                      ) : typeof t.enabled === 'boolean' ? (
                        <StatusBadge status={t.enabled ? 'succeeded' : 'paused'} isZh={isZh} />
                      ) : (
                        <span className="text-[#9ca3af]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// ── 开发页签 ──────────────────────────────────────────────────────────

const DeveloperTab: React.FC<{ isZh: boolean }> = ({ isZh }) => {
  const [state, setState] = useState<'loading' | 'ok' | 'notEnabled' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [runs, setRuns] = useState<any[]>([]);

  const load = useCallback(async () => {
    setState('loading');
    const res = await listDeveloperRuns();
    const s = resultState(res);
    if (s === 'ok') {
      setRuns(pickArray(res.data, ['runs', 'items', 'list']));
      setState('ok');
    } else if (s === 'notEnabled') {
      setState('notEnabled');
    } else {
      setErrorMsg(res.error || (isZh ? '开发记录加载失败' : 'Failed to load runs'));
      setState('error');
    }
  }, [isZh]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state === 'loading') return <LoadingState isZh={isZh} />;
  if (state === 'notEnabled') return <NotEnabledState isZh={isZh} onRetry={() => void load()} />;
  if (state === 'error') return <ErrorState isZh={isZh} message={errorMsg} onRetry={() => void load()} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[#6b7280]">{isZh ? `共 ${runs.length} 次自主开发运行` : `${runs.length} developer runs`}</p>
        <button type="button" onClick={() => void load()} className={ghostBtnCls}>
          <RefreshCw className="h-3 w-3" />
          {isZh ? '刷新' : 'Refresh'}
        </button>
      </div>
      {runs.length === 0 ? (
        <EmptyState isZh={isZh} textZh="还没有自主开发记录。" textEn="No developer runs yet." />
      ) : (
        <div className="space-y-2">
          {runs.map((r: any, i: number) => (
            <div key={String(r.id ?? r.runId ?? i)} className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.06]">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#111827]">
                  {firstText(r, ['title', 'goal', 'name', 'prompt']) || (isZh ? '一次开发运行' : 'Developer run')}
                </p>
                {r.status && <StatusBadge status={r.status} isZh={isZh} />}
              </div>
              {(firstText(r, ['diagnosis', 'summary', 'result', 'description']) || firstText(r, ['errorMessage'])) && (
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6b7280]">
                  {firstText(r, ['diagnosis', 'summary', 'result', 'description']) || firstText(r, ['errorMessage'])}
                </p>
              )}
              <p className="mt-1 text-[11px] text-[#9ca3af]">{formatTime(r.createdAt ?? r.startedAt ?? r.updatedAt)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

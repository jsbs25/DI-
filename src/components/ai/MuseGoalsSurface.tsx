import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Trash2,
} from 'lucide-react';
import {
  createRuntimeSchedule,
  createRuntimeTask,
  deleteRuntimeSchedule,
  getOrchestratorRun,
  getRuntimeHealth,
  getRuntimeTask,
  listOrchestratorRoles,
  listOrchestratorRuns,
  listRuntimeSchedules,
  listRuntimeTasks,
  pickArray,
  runOrchestratorTask,
  runtimeTaskAction,
} from './agentWorkspaceApi.ts';
import { AiMessageRenderer } from './AiMessageRenderer.tsx';

interface MuseGoalsSurfaceProps {
  isZh: boolean;
  sessionId: string;
  onOpenUrl?: (url: string) => void;
  onSaveCodeToComputer?: (code: string, codeLang: string) => void;
  onContinueInChat?: (prompt: string) => void;
}

type GoalsTab = 'goals' | 'orchestrator' | 'schedules';

function statusTone(status: string): string {
  const s = status.toLowerCase();
  if (s === 'succeeded' || s === 'completed' || s === 'done') return 'text-emerald-600';
  if (s === 'running' || s === 'in_progress') return 'text-[var(--i2-brand)]';
  if (s === 'failed' || s === 'error') return 'text-rose-600';
  if (s === 'paused' || s === 'waiting_confirm') return 'text-amber-600';
  return 'text-[var(--i2-text-tertiary)]';
}

function statusLabel(status: string, isZh: boolean): string {
  const s = status.toLowerCase();
  const map: Record<string, [string, string]> = {
    queued: ['排队中', 'Queued'],
    pending: ['排队中', 'Queued'],
    running: ['后台运行中', 'Running'],
    in_progress: ['后台运行中', 'Running'],
    paused: ['已暂停', 'Paused'],
    waiting_confirm: ['等待你的确认', 'Needs Approval'],
    succeeded: ['已完成', 'Completed'],
    completed: ['已完成', 'Completed'],
    done: ['已完成', 'Completed'],
    failed: ['执行失败', 'Failed'],
    cancelled: ['已取消', 'Cancelled'],
  };
  const pair = map[s];
  return pair ? (isZh ? pair[0] : pair[1]) : status || (isZh ? '未知' : 'Unknown');
}

function formatTime(v: any): string {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const MuseGoalsSurface: React.FC<MuseGoalsSurfaceProps> = ({
  isZh,
  sessionId,
  onOpenUrl,
  onSaveCodeToComputer,
  onContinueInChat,
}) => {
  const [tab, setTab] = useState<GoalsTab>('goals');
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);

  // Runtime Goals state
  const [tasks, setTasks] = useState<any[]>([]);
  const [workerHealth, setWorkerHealth] = useState<any>(null);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalPrompt, setGoalPrompt] = useState('');
  const [submittingGoal, setSubmittingGoal] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [taskLogsMap, setTaskLogsMap] = useState<Record<string, any[]>>({});
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Schedules state (supports interval + real cron expressions!)
  const [schedules, setSchedules] = useState<any[]>([]);
  const [schedName, setSchedName] = useState('');
  const [schedPrompt, setSchedPrompt] = useState('');
  const [schedPreset, setSchedPreset] = useState<'daily' | 'every6h' | 'hourly' | 'cron_morning' | 'cron_monday' | 'cron_custom'>('daily');
  const [customCron, setCustomCron] = useState('0 9 * * *');
  const [submittingSched, setSubmittingSched] = useState(false);

  // Multi-Agent Contemplating Orchestrator state
  const [roles, setRoles] = useState<any[]>([]);
  const [orchRuns, setOrchRuns] = useState<any[]>([]);
  const [orchGoal, setOrchGoal] = useState('');
  const [runningOrch, setRunningOrch] = useState(false);
  const [selectedOrchRun, setSelectedOrchRun] = useState<{ run: any; subtasks: any[] } | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [taskRes, healthRes, schedRes, rolesRes, runsRes] = await Promise.all([
        listRuntimeTasks(),
        getRuntimeHealth(),
        listRuntimeSchedules(),
        listOrchestratorRoles(),
        listOrchestratorRuns(),
      ]);
      const unauth = [taskRes, schedRes, runsRes].some((r) => r.status === 401);
      setAuthNeeded(unauth && !taskRes.ok && !runsRes.ok);
      if (taskRes.ok) setTasks(pickArray(taskRes.data, ['tasks', 'items']));
      if (healthRes.ok) setWorkerHealth(healthRes.data);
      if (schedRes.ok) setSchedules(pickArray(schedRes.data, ['schedules', 'items']));
      if (rolesRes.ok) setRoles(pickArray(rolesRes.data, ['roles']));
      if (runsRes.ok) setOrchRuns(pickArray(runsRes.data, ['runs']));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Smart Auto-Polling: poll every 4s while any background goal is queued or running
  const hasActiveTasks = tasks.some((t) =>
    ['queued', 'pending', 'running', 'in_progress'].includes(String(t.status || '').toLowerCase())
  );

  useEffect(() => {
    if (!hasActiveTasks || authNeeded) return;
    const timer = window.setInterval(() => {
      void loadAll(true);
      if (expandedTaskId) {
        void getRuntimeTask(expandedTaskId).then((res) => {
          if (res.ok && res.data) {
            setTaskLogsMap((prev) => ({ ...prev, [expandedTaskId]: pickArray(res.data, ['logs']) }));
          }
        });
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [hasActiveTasks, authNeeded, expandedTaskId, loadAll]);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = goalPrompt.trim();
    if (!prompt || submittingGoal) return;
    setSubmittingGoal(true);
    setActionMsg(null);
    try {
      const res = await createRuntimeTask({
        title: goalTitle.trim() || prompt.slice(0, 32),
        prompt,
        kind: 'research',
        priority: 1,
      });
      if (!res.ok) {
        setActionMsg(res.error || (isZh ? '创建后台目标失败' : 'Failed to create goal'));
      } else {
        setGoalTitle('');
        setGoalPrompt('');
        setActionMsg(
          isZh
            ? '已加入云端后台队列并开始实时跟踪，关掉页面也会继续跑完并主动汇报。'
            : 'Queued in cloud runtime with live tracking — continues even if you close this tab.'
        );
        await loadAll();
      }
    } finally {
      setSubmittingGoal(false);
    }
  };

  const handleToggleTaskLogs = async (id: string) => {
    if (expandedTaskId === id) {
      setExpandedTaskId(null);
      return;
    }
    setExpandedTaskId(id);
    const res = await getRuntimeTask(id);
    if (res.ok && res.data) {
      setTaskLogsMap((prev) => ({
        ...prev,
        [id]: pickArray(res.data, ['logs']),
      }));
    }
  };

  const handleTaskAction = async (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => {
    const res = await runtimeTaskAction(id, action);
    if (!res.ok) {
      setActionMsg(res.error || (isZh ? '操作未能完成' : 'Action failed'));
    } else {
      await loadAll();
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = schedPrompt.trim();
    if (!prompt || submittingSched) return;
    setSubmittingSched(true);
    setActionMsg(null);
    try {
      const isCron = schedPreset.startsWith('cron_');
      const cronExpr =
        schedPreset === 'cron_morning'
          ? '0 8 * * *'
          : schedPreset === 'cron_monday'
            ? '0 9 * * 1'
            : customCron.trim() || '0 9 * * *';
      const everyMs =
        schedPreset === 'hourly' ? 3_600_000 : schedPreset === 'every6h' ? 21_600_000 : 86_400_000;

      const res = await createRuntimeSchedule({
        name: schedName.trim() || prompt.slice(0, 28),
        kind: isCron ? 'cron' : 'interval',
        spec: isCron ? { expr: cronExpr } : { everyMs },
        taskTemplate: {
          title: schedName.trim() || prompt.slice(0, 28),
          prompt,
          kind: 'research',
        },
      });
      if (!res.ok) {
        setActionMsg(res.error || (isZh ? '创建定时计划失败' : 'Failed to create schedule'));
      } else {
        setSchedName('');
        setSchedPrompt('');
        setActionMsg(isZh ? '定时托管已生效，将按周期在云端自动执行并推送结果。' : 'Schedule active — will run automatically in the cloud.');
        await loadAll();
      }
    } finally {
      setSubmittingSched(false);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    await deleteRuntimeSchedule(id);
    await loadAll();
  };

  const handleRunOrchestrator = async (e: React.FormEvent) => {
    e.preventDefault();
    const goal = orchGoal.trim();
    if (!goal || runningOrch) return;
    setRunningOrch(true);
    setActionMsg(null);
    try {
      const res = await runOrchestratorTask({
        goal,
        sessionId,
        lang: isZh ? 'zh' : 'en',
        maxSubtasks: 5,
      });
      if (!res.ok) {
        setActionMsg(res.error || (isZh ? '多智能体协作执行失败' : 'Multi-agent execution failed'));
      } else if (res.data) {
        setOrchGoal('');
        setSelectedOrchRun({
          run: {
            id: res.data.runId,
            goal,
            status: res.data.status,
            report: res.data.report,
            createdAt: Date.now(),
          },
          subtasks: Array.isArray(res.data.subtasks) ? res.data.subtasks : [],
        });
        await loadAll(true);
      }
    } finally {
      setRunningOrch(false);
    }
  };

  const handleInspectOrchRun = async (id: string) => {
    const res = await getOrchestratorRun(id);
    if (res.ok && res.data?.run) {
      setSelectedOrchRun({
        run: res.data.run,
        subtasks: Array.isArray(res.data.subtasks) ? res.data.subtasks : [],
      });
    }
  };

  return (
    <div className="one-ai-surface one-ai-goals-surface min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[920px] space-y-6">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--i2-border)] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--i2-text-tertiary)]">
              <Target className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '云端自主执行 · Goals & Multi-Agent' : 'Autonomous Execution · Goals & Multi-Agent'}</span>
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? '目标、后台托管与多智能体协作' : 'Goals, Background Cloud & Multi-Agent'}
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">
              {isZh
                ? '关掉页面依然在云端持续运行的长周期目标、Cron 定时托管，以及 7 角色并行的深度协作引擎。'
                : 'Long-running cloud goals with live auto-tracking, Cron schedules, and 7-role parallel sub-agent orchestration.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {hasActiveTasks && (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--i2-brand-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--i2-brand)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{isZh ? '实时自动刷新中' : 'Live tracking'}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[12.5px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新状态' : 'Refresh'}</span>
            </button>
          </div>
        </header>

        {/* Sub-Nav Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--i2-border)] pb-3">
          {(
            [
              { id: 'goals', label: isZh ? `持久目标 (${tasks.length})` : `Goals (${tasks.length})`, icon: Activity },
              { id: 'orchestrator', label: isZh ? '多智能体深度协作' : 'Multi-Agent Contemplating', icon: Bot },
              { id: 'schedules', label: isZh ? `定时托管 (${schedules.length})` : `Schedules (${schedules.length})`, icon: CalendarClock },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--i2-gray-900)] text-white'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
          {workerHealth?.worker && (
            <span className="ml-auto hidden font-mono text-[11px] text-[var(--i2-text-tertiary)] sm:inline">
              {workerHealth.worker.running
                ? isZh
                  ? `云端执行器在线 · 活跃 ${workerHealth.worker.activeCount}/${workerHealth.worker.concurrency}`
                  : `Cloud Worker Online · ${workerHealth.worker.activeCount}/${workerHealth.worker.concurrency}`
                : isZh
                  ? '云端执行器待命'
                  : 'Worker Standby'}
            </span>
          )}
        </div>

        {actionMsg && (
          <div className="rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] px-4 py-3 text-[13px] text-[var(--i2-text)]">
            {actionMsg}
          </div>
        )}

        {authNeeded && (
          <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5 text-[13px] text-[var(--i2-text-secondary)]">
            {isZh
              ? '请先登录账号，以启用云端后台目标队列、Cron 定时计划和多智能体协作记录的个人隔离存储。'
              : 'Please sign in to create and persist cloud background goals, schedules, and multi-agent runs.'}
          </div>
        )}

        {/* TAB 1: Persistent Background Cloud Goals */}
        {tab === 'goals' && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleCreateGoal(e)}
              className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4"
            >
              <div className="text-[13px] font-semibold text-[var(--i2-text)]">
                {isZh ? '下达一个新的云端后台目标' : 'Launch a Background Cloud Goal'}
              </div>
              <input
                type="text"
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder={isZh ? '目标标题（可选），例如：对比 3 套阿语精读方案' : 'Goal title (optional)'}
                className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
              />
              <textarea
                rows={2}
                value={goalPrompt}
                onChange={(e) => setGoalPrompt(e.target.value)}
                placeholder={isZh ? '描述要 ONE AI 在后台独立完成的任务，关掉页面也会继续跑完并汇报…' : 'Describe what ONE AI should accomplish asynchronously in the background…'}
                className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-[var(--i2-text-tertiary)]">
                  {isZh ? '进入 One Runtime 队列 · 自动轮询进度并推送结果' : 'Runs in One Runtime · Auto-polls & notifies on completion'}
                </span>
                <button
                  type="submit"
                  disabled={!goalPrompt.trim() || submittingGoal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                >
                  {submittingGoal ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  <span>{isZh ? '交给后台执行' : 'Start Goal'}</span>
                </button>
              </div>
            </form>

            <div className="space-y-2.5">
              {tasks.length === 0 && !loading ? (
                <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center text-[13px] text-[var(--i2-text-secondary)]">
                  {isZh ? '暂无后台目标。上面输入任意任务即可让 ONE AI 在云端自主完成。' : 'No background goals yet.'}
                </div>
              ) : (
                tasks.map((t) => {
                  const s = String(t.status || '').toLowerCase();
                  const isOpen = expandedTaskId === t.id;
                  const logs = taskLogsMap[t.id] || [];
                  const resultStr =
                    typeof t.result === 'string'
                      ? t.result
                      : t.result?.summary || t.result?.report || t.result?.text || '';
                  return (
                    <div
                      key={t.id}
                      className="overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
                        <button
                          type="button"
                          onClick={() => void handleToggleTaskLogs(String(t.id))}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
                          ) : (
                            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-[14px] font-medium text-[var(--i2-text)]">
                                {t.title || t.prompt}
                              </span>
                              <span className={`text-[11.5px] font-medium ${statusTone(s)}`}>
                                · {statusLabel(s, isZh)}
                              </span>
                            </div>
                            {t.prompt && t.title && t.prompt !== t.title && (
                              <p className="mt-1 line-clamp-2 text-[12.5px] text-[var(--i2-text-secondary)]">
                                {t.prompt}
                              </p>
                            )}
                            <div className="mt-1.5 font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                              {formatTime(t.updatedAt || t.createdAt)}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          {resultStr && onContinueInChat && (
                            <button
                              type="button"
                              onClick={() =>
                                onContinueInChat(
                                  isZh
                                    ? `基于刚完成的后台目标「${t.title || ''}」的结果，帮我继续深入拆解下一步：\n\n${resultStr.slice(0, 1200)}`
                                    : `Continue from completed goal "${t.title || ''}":\n\n${resultStr.slice(0, 1200)}`
                                )
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--i2-border)] px-2.5 text-[11.5px] font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                            >
                              <MessageSquare className="h-3 w-3" />
                              <span>{isZh ? '发到对话' : 'Discuss'}</span>
                            </button>
                          )}
                          {(s === 'running' || s === 'queued') && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction(String(t.id), 'pause')}
                              title={isZh ? '暂停' : 'Pause'}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {s === 'paused' && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction(String(t.id), 'resume')}
                              title={isZh ? '继续' : 'Resume'}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {(s === 'failed' || s === 'cancelled') && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction(String(t.id), 'retry')}
                              title={isZh ? '重试' : 'Retry'}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {!['succeeded', 'completed', 'done', 'cancelled'].includes(s) && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction(String(t.id), 'cancel')}
                              title={isZh ? '取消' : 'Cancel'}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-rose-600 cursor-pointer"
                            >
                              <Square className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {resultStr && (
                        <div className="border-t border-[var(--i2-border)] bg-[var(--i2-fill-secondary)]/30 px-4 py-3">
                          <AiMessageRenderer
                            text={resultStr}
                            isZh={isZh}
                            onOpenUrl={onOpenUrl}
                            onSaveCodeToComputer={onSaveCodeToComputer}
                          />
                        </div>
                      )}

                      {isOpen && (
                        <div className="border-t border-[var(--i2-border)] bg-[var(--i2-bg)]/60 px-4 py-3">
                          <div className="mb-1.5 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                            {isZh ? '执行过程日志' : 'Execution Logs'}
                          </div>
                          {logs.length === 0 ? (
                            <div className="text-[12px] text-[var(--i2-text-tertiary)]">
                              {isZh ? '暂无步骤日志。' : 'No step logs recorded yet.'}
                            </div>
                          ) : (
                            <div className="space-y-1 font-mono text-[11.5px] text-[var(--i2-text-secondary)]">
                              {logs.map((l, idx) => (
                                <div key={l.id || idx} className="flex gap-2">
                                  <span className="shrink-0 text-[var(--i2-text-tertiary)]">
                                    {formatTime(l.createdAt || l.ts)}
                                  </span>
                                  <span className="break-words">{l.message || l.detail || JSON.stringify(l)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Contemplating Mode — Real Multi-Agent Parallel Orchestrator */}
        {tab === 'orchestrator' && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleRunOrchestrator(e)}
              className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4"
            >
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                  {isZh ? '多智能体深度协作 · Contemplating Mode' : 'Multi-Agent Parallel Contemplating Mode'}
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--i2-text-secondary)]">
                  {isZh
                    ? '输入一个复杂目标，ONE AI 会自动拆成子任务图（DAG），调度多个专业子智能体并行研究、执行与交叉核验。'
                    : 'Decomposes complex objectives into a parallel DAG across specialized sub-agents and synthesizes a verified final report.'}
                </p>
              </div>

              {roles.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {roles.map((r) => (
                    <span
                      key={r.id}
                      title={r.dutyZh}
                      className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1 text-[11.5px] text-[var(--i2-text-secondary)]"
                    >
                      {r.nameZh || r.id}
                    </span>
                  ))}
                </div>
              )}

              <textarea
                rows={3}
                value={orchGoal}
                onChange={(e) => setOrchGoal(e.target.value)}
                placeholder={isZh ? '例如：帮我深度对比 2026 年主流个人 AI 智能体的架构差异、安全性与落地体验，输出带结构化表格的调研报告…' : 'Describe a multi-step research, comparison, or planning objective for parallel sub-agents…'}
                className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[13px] text-[var(--i2-text)] outline-none focus:border-[var(--i2-border-strong)]"
              />
              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  disabled={!orchGoal.trim() || runningOrch}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                >
                  {runningOrch ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{runningOrch ? (isZh ? '多智能体协同中…' : 'Orchestrating…') : isZh ? '启动多智能体协作' : 'Run Multi-Agent'}</span>
                </button>
              </div>
            </form>

            {selectedOrchRun && (
              <div className="space-y-4 rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-[var(--i2-brand)]">
                      {isZh ? '多智能体协作报告' : 'Orchestrated Report'}
                    </div>
                    <h3 className="mt-0.5 text-[15px] font-semibold text-[var(--i2-text)]">
                      {selectedOrchRun.run.goal}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedOrchRun.run.report && onContinueInChat && (
                      <button
                        type="button"
                        onClick={() =>
                          onContinueInChat(
                            isZh
                              ? `基于这份多智能体调研报告「${selectedOrchRun.run.goal}」，请帮我进一步追问并提炼行动清单：\n\n${String(selectedOrchRun.run.report).slice(0, 1500)}`
                              : `Follow up on this multi-agent report "${selectedOrchRun.run.goal}":\n\n${String(selectedOrchRun.run.report).slice(0, 1500)}`
                          )
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] px-2.5 text-[12px] font-medium text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>{isZh ? '发到对话追问' : 'Continue in Chat'}</span>
                      </button>
                    )}
                    <span className={`text-[12px] font-medium ${statusTone(String(selectedOrchRun.run.status || ''))}`}>
                      {statusLabel(String(selectedOrchRun.run.status || ''), isZh)}
                    </span>
                  </div>
                </div>

                {selectedOrchRun.subtasks.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {selectedOrchRun.subtasks.map((st) => (
                      <div
                        key={st.id}
                        className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="font-semibold text-[var(--i2-text)]">{st.role}</span>
                          <span className={`font-mono text-[11px] ${statusTone(String(st.status || ''))}`}>
                            {st.status}
                          </span>
                        </div>
                        <div className="mt-1 text-[12.5px] font-medium text-[var(--i2-text)]">{st.title}</div>
                        {st.summary && (
                          <p className="mt-1 line-clamp-3 text-[12px] text-[var(--i2-text-secondary)]">
                            {st.summary}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {selectedOrchRun.run.report && (
                  <div className="border-t border-[var(--i2-border)] pt-4">
                    <AiMessageRenderer
                      text={String(selectedOrchRun.run.report)}
                      isZh={isZh}
                      onOpenUrl={onOpenUrl}
                      onSaveCodeToComputer={onSaveCodeToComputer}
                    />
                  </div>
                )}
              </div>
            )}

            {orchRuns.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-medium text-[var(--i2-text-tertiary)]">
                  {isZh ? '历史协作记录' : 'Recent Orchestration Runs'}
                </div>
                {orchRuns.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void handleInspectOrchRun(String(r.id))}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">{r.goal}</div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--i2-text-tertiary)]">
                        {isZh ? `${r.subtaskCount || 0} 个子任务` : `${r.subtaskCount || 0} subtasks`} · {formatTime(r.finishedAt || r.createdAt)}
                      </div>
                    </div>
                    <span className={`shrink-0 text-[11.5px] font-medium ${statusTone(String(r.status || ''))}`}>
                      {statusLabel(String(r.status || ''), isZh)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Recurring Schedules (Interval + Cron) */}
        {tab === 'schedules' && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleCreateSchedule(e)}
              className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4"
            >
              <div className="text-[13px] font-semibold text-[var(--i2-text)]">
                {isZh ? '新建云端定时托管计划（支持间隔与 Cron）' : 'New Cloud Schedule (Interval or Cron)'}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                  placeholder={isZh ? '计划名称，如：每日科技与汇率晨报' : 'Routine name'}
                  className="h-9 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none"
                />
                <select
                  value={schedPreset}
                  onChange={(e) => setSchedPreset(e.target.value as any)}
                  className="h-9 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none"
                >
                  <option value="daily">{isZh ? '每 24 小时执行一次' : 'Every 24 hours'}</option>
                  <option value="every6h">{isZh ? '每 6 小时执行一次' : 'Every 6 hours'}</option>
                  <option value="hourly">{isZh ? '每 1 小时执行一次' : 'Every 1 hour'}</option>
                  <option value="cron_morning">{isZh ? '每天早上 8:00 (Cron)' : 'Daily at 8:00 AM (Cron)'}</option>
                  <option value="cron_monday">{isZh ? '每周一早上 9:00 (Cron)' : 'Mondays at 9:00 AM (Cron)'}</option>
                  <option value="cron_custom">{isZh ? '自定义 Cron 表达式' : 'Custom Cron expression'}</option>
                </select>
              </div>
              {schedPreset === 'cron_custom' && (
                <input
                  type="text"
                  value={customCron}
                  onChange={(e) => setCustomCron(e.target.value)}
                  placeholder="0 9 * * *"
                  className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 font-mono text-[12.5px] text-[var(--i2-text)] outline-none"
                />
              )}
              <textarea
                rows={2}
                value={schedPrompt}
                onChange={(e) => setSchedPrompt(e.target.value)}
                placeholder={isZh ? '每次触发时要 ONE AI 自动查什么、整理什么并汇报给你…' : 'Prompt to run automatically on each trigger…'}
                className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[13px] text-[var(--i2-text)] outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!schedPrompt.trim() || submittingSched}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                >
                  {submittingSched ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />}
                  <span>{isZh ? '开启定时托管' : 'Save Schedule'}</span>
                </button>
              </div>
            </form>

            <div className="space-y-2.5">
              {schedules.length === 0 ? (
                <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center text-[13px] text-[var(--i2-text-secondary)]">
                  {isZh ? '还没有定时计划。添加一个每日简报或监控任务，让 ONE AI 按时主动向你汇报。' : 'No recurring schedules yet.'}
                </div>
              ) : (
                schedules.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span className="truncate text-[14px] font-medium text-[var(--i2-text)]">
                          {sc.name || (isZh ? '定时任务' : 'Schedule')}
                        </span>
                      </div>
                      {sc.taskTemplate?.prompt && (
                        <p className="mt-1 line-clamp-2 text-[12.5px] text-[var(--i2-text-secondary)]">
                          {sc.taskTemplate.prompt}
                        </p>
                      )}
                      <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                        <Clock className="h-3 w-3" />
                        <span>{sc.kind === 'cron' && sc.spec?.expr ? `cron (${sc.spec.expr})` : sc.kind}</span>
                        {sc.nextRunAt && <span>· {isZh ? '下次：' : 'Next: '}{formatTime(sc.nextRunAt)}</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSchedule(String(sc.id))}
                      aria-label={isZh ? '删除定时计划' : 'Delete schedule'}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

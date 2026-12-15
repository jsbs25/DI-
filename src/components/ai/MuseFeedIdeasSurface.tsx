import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Globe,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react';
import {
  listOrchestratorRuns,
  listRuntimeNotifications,
  listRuntimeSchedules,
  listRuntimeTasks,
  markNotificationRead,
  pickArray,
} from './agentWorkspaceApi.ts';
import { MuseLearningLoopPanel } from './MuseLearningLoopPanel.tsx';
import type { MuseMode, MuseSurface } from '../../utils/museThreads.ts';

interface MemoryPreview {
  id: string;
  category: string;
  summary: string;
}

interface MuseFeedIdeasSurfaceProps {
  isZh: boolean;
  companionName: string;
  memories: MemoryPreview[];
  onStartChat: (prompt: string, mode?: MuseMode) => void;
  onBuildSpace: (ideaPrompt: string) => void;
  onOpenSurface: (surface: MuseSurface) => void;
  onOpenBrowser: (urlOrQuery?: string) => void;
  onNavigateTab?: (tab: string) => void;
}

interface IdeaCard {
  id: string;
  tag: string;
  title: string;
  detail: string;
  actionLabel: string;
  kind: 'chat' | 'space' | 'goal' | 'browser';
  prompt: string;
  mode?: MuseMode;
}

function formatRelativeTime(ts: any, isZh: boolean): string {
  if (!ts) return '';
  const ms = typeof ts === 'number' ? ts : Date.parse(String(ts));
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return isZh ? '刚刚' : 'Just now';
  if (diffSec < 3600) return isZh ? `${Math.floor(diffSec / 60)} 分钟前` : `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return isZh ? `${Math.floor(diffSec / 3600)} 小时前` : `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function extractSummaryText(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    for (const k of ['summary', 'report', 'text', 'message', 'content', 'output']) {
      if (typeof val[k] === 'string' && val[k].trim()) return val[k].trim();
    }
  }
  return '';
}

export const MuseFeedIdeasSurface: React.FC<MuseFeedIdeasSurfaceProps> = ({
  isZh,
  companionName,
  memories,
  onStartChat,
  onBuildSpace,
  onOpenSurface,
  onOpenBrowser,
  onNavigateTab,
}) => {
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [orchRuns, setOrchRuns] = useState<any[]>([]);
  const [authNeeded, setAuthNeeded] = useState(false);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const [notifRes, taskRes, schedRes, orchRes] = await Promise.all([
        listRuntimeNotifications(),
        listRuntimeTasks(),
        listRuntimeSchedules(),
        listOrchestratorRuns(),
      ]);
      const anyUnauthorized = [notifRes, taskRes, schedRes, orchRes].some((r) => r.status === 401);
      setAuthNeeded(anyUnauthorized && !notifRes.ok && !taskRes.ok);
      setNotifications(notifRes.ok ? pickArray(notifRes.data, ['notifications', 'items']) : []);
      setTasks(taskRes.ok ? pickArray(taskRes.data, ['tasks', 'items']) : []);
      setSchedules(schedRes.ok ? pickArray(schedRes.data, ['schedules', 'items']) : []);
      setOrchRuns(orchRes.ok ? pickArray(orchRes.data, ['runs', 'items']) : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const handleReadNotif = async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true, readAt: Date.now() } : n)));
    await markNotificationRead(id);
  };

  // Proactive Ideas dynamically tailored to the user's real saved memories + time of day
  const ideas = useMemo<IdeaCard[]>(() => {
    const hr = new Date().getHours();
    const list: IdeaCard[] = [];

    // Surface memory-driven proactive ideas first if user has real memories
    const goalOrProjectMem = memories.find((m) => m.category === 'goal' || m.category === 'project');
    if (goalOrProjectMem) {
      list.push({
        id: `mem_${goalOrProjectMem.id}`,
        tag: isZh ? '基于你的长期记忆' : 'From your memory',
        title: isZh ? `推进你的目标：${goalOrProjectMem.summary.slice(0, 26)}` : `Advance: ${goalOrProjectMem.summary.slice(0, 34)}`,
        detail: isZh
          ? `让 ${companionName} 结合你之前记下的目标，直接拆成今天就能落地的 3 个具体步骤并帮你查齐资料。`
          : `Let ${companionName} break your saved goal into 3 concrete actions for today with live research.`,
        actionLabel: isZh ? '立即推进' : 'Continue',
        kind: 'chat',
        prompt: isZh
          ? `围绕我之前记下的目标「${goalOrProjectMem.summary}」，帮我拆解今天最该优先推进的 3 个动作，并在需要时直接联网查最新资料。`
          : `Based on my saved goal "${goalOrProjectMem.summary}", outline the top 3 concrete steps for today and fetch any current info needed.`,
        mode: 'deep',
      });
    }

    list.push(
      {
        id: 'idea_space_builder',
        tag: isZh ? '生成式微应用 · Space' : 'Generative Space',
        title: isZh ? '一句话为你定制专属微应用空间' : 'Generate a personal mini-app Space',
        detail: isZh
          ? '像 Muse Spaces 一样，描述你想要的工具（学习打卡、旅行行程、支出看板、比价清单），现场生成并永久固定在侧栏。'
          : 'Describe any personal tool — study tracker, trip planner, budget board — and pin it live to your sidebar.',
        actionLabel: isZh ? '去定制空间' : 'Create Space',
        kind: 'space',
        prompt: isZh
          ? '为我做一个极简高级的个人每日目标与阅读进度空间（支持添加今日重点、记录阅读页数与心情随笔，数据自动保存到本地）。'
          : 'Build a serene personal daily focus, reading progress, and quick journal Space with local storage.',
      },
      {
        id: 'idea_briefing',
        tag: hr < 12 ? (isZh ? '晨间脉搏' : 'Morning Pulse') : isZh ? '实时情报' : 'Live Pulse',
        title: isZh ? '多源实时简报：全球科技、天气与出行' : 'Live Multi-Source Brief: Tech, Weather & Travel',
        detail: isZh
          ? '自动调动联网搜索、天气雷达与新闻源，几秒内为你汇总今天真正值得关注的动态。'
          : 'Combines live web research, weather, and headlines into one calm, verified executive summary.',
        actionLabel: isZh ? '生成简报' : 'Run Brief',
        kind: 'chat',
        prompt: isZh
          ? '帮我生成今天的实时简报：包含全球重要科技与世界要闻、重点趋势摘要，以及 3 条实用的今日行动建议。'
          : 'Generate my live brief for today covering key global & tech developments with 3 actionable takeaways.',
        mode: 'research',
      },
      {
        id: 'idea_multi_agent',
        tag: isZh ? '多智能体协作' : 'Multi-Agent',
        title: isZh ? '把复杂调研交给多个子智能体并行完成' : 'Run parallel sub-agents on a complex decision',
        detail: isZh
          ? '自动拆分任务给研究员、规划师、核验员协同执行，比单轮问答更深、更准、带完整核验报告。'
          : 'Decompose complex research or comparisons across specialized sub-agents with verified synthesis.',
        actionLabel: isZh ? '启动协作' : 'Open Goals',
        kind: 'goal',
        prompt: '',
      },
      {
        id: 'idea_real_browser',
        tag: isZh ? '云端真浏览器' : 'Live Cloud Browser',
        title: isZh ? '一边对话一边用真浏览器查网页、比信息' : 'Browse & verify live pages side-by-side',
        detail: isZh
          ? '直接展开双栏实时浏览视图，让 ONE AI 帮你打开原网页、提取正文、核验事实，不错过细节。'
          : 'Open the live split-pane browser so ONE AI can inspect pages, verify facts, and summarize directly.',
        actionLabel: isZh ? '打开浏览器' : 'Open Browser',
        kind: 'browser',
        prompt: '',
      }
    );

    return list;
  }, [memories, companionName, isZh]);

  const unreadCount = notifications.filter((n) => !n.read && !n.readAt).length;
  const activeTaskCount = tasks.filter((t) => ['queued', 'running', 'waiting_confirm'].includes(String(t.status || '').toLowerCase())).length;

  return (
    <div className="one-ai-surface one-ai-feed-surface min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[880px] space-y-8">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--i2-border)] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--i2-text-tertiary)]">
              <Compass className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '主动脉搏 · Feed & Ideas' : 'Proactive Hub · Feed & Ideas'}</span>
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? '动态与灵感' : 'Feed & Ideas'}
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">
              {isZh
                ? `${companionName} 在后台为你持续追踪的进展、定时汇报与个性化行动灵感。`
                : `Live background progress, scheduled reports, and proactive ideas curated by ${companionName}.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadFeed()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[12.5px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新动态' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenSurface('goals')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12.5px] font-medium text-white hover:opacity-90 cursor-pointer"
            >
              <Target className="h-3.5 w-3.5" />
              <span>{isZh ? '新建后台目标' : 'New Goal'}</span>
            </button>
          </div>
        </header>

        {/* Quiet 3-Metric Strip */}
        <div className="grid grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onOpenSurface('goals')}
            className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 text-left transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
          >
            <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '进行中后台目标' : 'Active Goals'}</div>
            <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--i2-text)]">
              {activeTaskCount}
            </div>
          </button>
          <button
            type="button"
            onClick={() => onOpenSurface('goals')}
            className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 text-left transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
          >
            <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '定时托管任务' : 'Active Schedules'}</div>
            <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--i2-text)]">
              {schedules.length}
            </div>
          </button>
          <button
            type="button"
            onClick={() => onOpenSurface('vm')}
            className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 text-left transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
          >
            <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '已记住的长期记忆' : 'Active Memories'}</div>
            <div className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--i2-text)]">
              {memories.length}
            </div>
          </button>
        </div>

        {/* Section 0: Unified Learning Loop (Library <-> Language Center <-> Scheduled AI Review Papers) */}
        <MuseLearningLoopPanel
          isZh={isZh}
          onStartChat={onStartChat}
          onNavigateTab={onNavigateTab}
          onPapersChanged={() => void loadFeed()}
        />

        {/* Section 1: Muse Proactive Ideas */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? '为你准备的行动灵感 · Ideas' : 'Proactive Ideas'}
            </h2>
            <span className="text-[11.5px] text-[var(--i2-text-tertiary)]">
              {isZh ? '点击卡片即可直接执行' : 'Click any card to run'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {ideas.map((idea) => (
              <div
                key={idea.id}
                className="group flex flex-col justify-between rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 transition-all hover:border-[var(--i2-border-strong)] hover:shadow-[var(--i2-shadow-xs)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--i2-brand)]">{idea.tag}</span>
                    {idea.kind === 'space' ? (
                      <LayoutGrid className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                    ) : idea.kind === 'browser' ? (
                      <Globe className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                    ) : idea.kind === 'goal' ? (
                      <Bot className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                    )}
                  </div>
                  <h3 className="mt-1.5 text-[14.5px] font-semibold leading-snug text-[var(--i2-text)]">
                    {idea.title}
                  </h3>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                    {idea.detail}
                  </p>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (idea.kind === 'space') {
                        onBuildSpace(idea.prompt);
                      } else if (idea.kind === 'goal') {
                        onOpenSurface('goals');
                      } else if (idea.kind === 'browser') {
                        onOpenBrowser();
                      } else {
                        onStartChat(idea.prompt, idea.mode);
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--i2-fill-secondary)] px-3 text-[12px] font-medium text-[var(--i2-text)] transition-colors hover:bg-[var(--i2-gray-900)] hover:text-white cursor-pointer"
                  >
                    <span>{idea.actionLabel}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 2: Real Live Feed (Notifications, Background Tasks, Orchestrator Reports) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold tracking-tight text-[var(--i2-text)]">
                {isZh ? '实时动态流 · Live Feed' : 'Live Activity Feed'}
              </h2>
              {unreadCount > 0 && (
                <span className="rounded-full bg-[var(--i2-brand-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--i2-brand)] tabular-nums">
                  {unreadCount} {isZh ? '条未读' : 'unread'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenSurface('goals')}
              className="text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              {isZh ? '管理全部任务 →' : 'Manage all →'}
            </button>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-6 text-[13px] text-[var(--i2-text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isZh ? '正在汇总云端后台与多智能体动态…' : 'Loading cloud activity feed…'}</span>
            </div>
          ) : authNeeded ? (
            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5 text-[13px] text-[var(--i2-text-secondary)]">
              {isZh
                ? '登录后即可在动态流中查看你的云端后台任务、定时汇报与多智能体执行结果。你现在依然可以在「对话」和「专属空间」里直接与 ONE AI 协作。'
                : 'Sign in to view your persistent background tasks, scheduled reports, and multi-agent runs. Chat and Spaces work right away.'}
            </div>
          ) : notifications.length === 0 && tasks.length === 0 && orchRuns.length === 0 ? (
            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center">
              <Clock className="mx-auto h-5 w-5 text-[var(--i2-text-tertiary)]" />
              <div className="mt-2 text-[13.5px] font-medium text-[var(--i2-text)]">
                {isZh ? '还没有后台动态' : 'Your feed is clear'}
              </div>
              <p className="mt-1 text-[12.5px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '在「目标与后台」里交给 ONE AI 一个定时巡检或异步任务，跑完后它会自动把结果汇报到这里。'
                  : 'Assign a background goal or schedule — completed reports will appear here automatically.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {notifications.slice(0, 6).map((n) => {
                const isRead = Boolean(n.read || n.readAt);
                return (
                  <div
                    key={`notif_${n.id}`}
                    className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3.5 ${
                      isRead
                        ? 'border-[var(--i2-border)] bg-[var(--i2-surface)]'
                        : 'border-[var(--i2-border-strong)] bg-[var(--i2-surface)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <Bell className={`mt-0.5 h-4 w-4 shrink-0 ${isRead ? 'text-[var(--i2-text-tertiary)]' : 'text-[var(--i2-brand)]'}`} />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-[var(--i2-text)]">
                          {n.title || (isZh ? '后台任务主动汇报' : 'Background Report')}
                        </div>
                        {n.body && (
                          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                            {String(n.body)}
                          </p>
                        )}
                        <div className="mt-1 text-[11px] text-[var(--i2-text-tertiary)]">
                          {formatRelativeTime(n.createdAt || n.created_at, isZh)}
                        </div>
                      </div>
                    </div>
                    {!isRead && (
                      <button
                        type="button"
                        onClick={() => void handleReadNotif(String(n.id))}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--i2-border)] px-2.5 text-[11.5px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        <Check className="h-3 w-3" />
                        <span>{isZh ? '标为已读' : 'Read'}</span>
                      </button>
                    )}
                  </div>
                );
              })}

              {tasks.slice(0, 5).map((t) => {
                const summary = extractSummaryText(t.result || t.output);
                const status = String(t.status || '').toLowerCase();
                return (
                  <div
                    key={`task_${t.id}`}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3.5"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      {status === 'succeeded' || status === 'completed' || status === 'done' ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : status === 'running' ? (
                        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--i2-brand)]" />
                      ) : (
                        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">
                          {t.title || t.prompt || (isZh ? '后台任务' : 'Background Task')}
                        </div>
                        {summary && (
                          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                            {summary}
                          </p>
                        )}
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--i2-text-tertiary)]">
                          <span className="font-mono">{status || 'queued'}</span>
                          <span>·</span>
                          <span>{formatRelativeTime(t.updatedAt || t.createdAt, isZh)}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSurface('goals')}
                      className="shrink-0 rounded-xl px-2.5 py-1 text-[11.5px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                    >
                      {isZh ? '查看' : 'View'}
                    </button>
                  </div>
                );
              })}

              {orchRuns.slice(0, 4).map((r) => (
                <div
                  key={`orch_${r.id}`}
                  className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3.5"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <Bot className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-medium text-[var(--i2-text)]">
                        {r.goal || (isZh ? '多智能体协作任务' : 'Multi-Agent Run')}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--i2-text-tertiary)]">
                        <span>{isZh ? `${r.subtaskCount || 0} 个子智能体协同` : `${r.subtaskCount || 0} sub-agents`}</span>
                        <span>·</span>
                        <span className="font-mono">{r.status}</span>
                        <span>·</span>
                        <span>{formatRelativeTime(r.finishedAt || r.createdAt, isZh)}</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenSurface('goals')}
                    className="shrink-0 rounded-xl px-2.5 py-1 text-[11.5px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                  >
                    {isZh ? '报告' : 'Report'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

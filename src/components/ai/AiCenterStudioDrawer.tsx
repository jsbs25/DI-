import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Cpu,
  Globe,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';
import { AiOverlay } from './AiOverlay.tsx';

export type AiStudioTab = 'tools' | 'traces' | 'health';

interface ToolAvailability {
  available: boolean;
  reason?: string;
  degraded?: boolean;
}

interface ToolMetrics {
  invocations: number;
  successes: number;
  failures: number;
  retries: number;
  activeCalls: number;
  successRate: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  lastDurationMs: number | null;
  lastStatus: 'idle' | 'running' | 'succeeded' | 'failed';
  lastError: string | null;
  lastInvokedAt: string | null;
}

interface UnifiedToolDescriptor {
  id: string;
  name: string;
  category: 'browser' | 'container' | 'research' | 'file' | 'system' | 'app';
  description: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, { type?: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
  executor: string;
  channels: string[];
  permissions: {
    requiresAuth: boolean;
    bossOnly: boolean;
    coupleOnly: boolean;
    requiresConfirm: boolean;
    sideEffect: string;
  };
  timeoutMs?: number;
  retryPolicy?: { maxRetries: number; backoffMs?: number };
  availability: ToolAvailability;
  metrics?: ToolMetrics;
}

interface TracedToolEvent {
  step: number;
  toolId: string;
  toolName: string;
  category: string;
  lifecycle: 'available' | 'selected' | 'invoked' | 'completed' | 'failed' | 'verified';
  parallelBatchId?: string;
  redactedArgs: Record<string, unknown>;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  retries: number;
  ok?: boolean;
  verified?: boolean;
  verificationEvidence?: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  resultSummary?: string;
  backend?: string;
}

interface ExecutionTraceRecord {
  traceId: string;
  taskId: string;
  userId: string;
  sessionId: string;
  requestSummary: string;
  mode: string;
  modelEndpointId: string | null;
  providerId: string | null;
  availableToolsCount: number;
  selectedTools: string[];
  planGoal: string | null;
  planStepCount: number;
  toolEvents: TracedToolEvent[];
  status: 'running' | 'completed' | 'paused' | 'waiting_confirm' | 'failed' | 'cancelled';
  stoppedReason: string | null;
  verified: boolean | null;
  verificationGaps: string[];
  totalTokens: number;
  ttftMs: number | null;
  totalMs: number | null;
  startedAt: string;
  finishedAt: string | null;
}

interface RuntimeHealthPayload {
  success: boolean;
  hasLiveEngine: boolean;
  toolHealth?: {
    total: number;
    healthy: number;
    issues: Array<{ tool: string; issue: string }>;
  };
  browserPool?: {
    warmBrowserAlive: boolean;
    warmBrowserAgeMs: number;
    activeSessions: number;
    runningTasks: number;
    browserLaunches: number;
    browserCrashRecoveries: number;
    sessionHits: number;
    sessionMisses: number;
    sessionReuseRate: number;
  };
  commandRunner?: {
    backend: 'remote' | 'container' | 'process';
    totalRuns: number;
    failedRuns: number;
    cancelledRuns: number;
    activeUsers: number;
    p50Ms: number;
    p95Ms: number;
  };
  toolMetrics?: Record<string, ToolMetrics>;
}

interface AiCenterStudioDrawerProps {
  open: boolean;
  isZh: boolean;
  initialTab?: AiStudioTab;
  isAdmin?: boolean;
  agentRuntimeEnabled?: boolean;
  onClose: () => void;
  onTryPrompt: (prompt: string, mode?: 'general' | 'deep' | 'research' | 'code' | 'translate') => void;
  onOpenAgentWorkspace?: () => void;
  onOpenAdminConsole?: () => void;
}

type ToolCategoryFilter = 'all' | 'browser' | 'container' | 'research' | 'file' | 'system' | 'app';

const CATEGORY_META: Record<ToolCategoryFilter, { zh: string; en: string }> = {
  all: { zh: '全部', en: 'All' },
  browser: { zh: '浏览器', en: 'Browser' },
  container: { zh: '容器与代码', en: 'Container' },
  research: { zh: '深度研究', en: 'Research' },
  file: { zh: '文件处理', en: 'Files' },
  system: { zh: '系统调度', en: 'System' },
  app: { zh: 'ONE 生态', en: 'ONE Apps' },
};

function authHeaders(): Record<string, string> {
  try {
    const token = localStorage.getItem('earth_one_token');
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {}
  return {};
}

async function studioFetch<T>(path: string): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await fetch(apiUrl(path), {
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...authHeaders(),
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: data?.error || data?.message || `HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 0, data: null, error: err?.message || 'Network error' };
  }
}

function formatMs(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatRelativeTime(iso?: string | null, isZh = true): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (diffSec < 60) return isZh ? `${diffSec} 秒前` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isZh ? `${diffHr} 小时前` : `${diffHr}h ago`;
  return new Date(t).toLocaleDateString(isZh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' });
}

function buildStarterPromptForTool(tool: UnifiedToolDescriptor, isZh: boolean): {
  prompt: string;
  mode?: 'general' | 'deep' | 'research' | 'code' | 'translate';
} {
  const n = tool.name;
  if (n === 'browser_automate' || n === 'open_url' || tool.category === 'browser') {
    return {
      prompt: isZh
        ? `用浏览器打开 https://news.ycombinator.com 并提取排名前 5 的热点条目和核心要点`
        : `Use the browser to open https://news.ycombinator.com and extract the top 5 stories with key takeaways`,
      mode: 'research',
    };
  }
  if (n === 'workspace_exec' || n === 'workspace_project' || tool.category === 'container') {
    return {
      prompt: isZh
        ? `在隔离沙盒里写一段 Python 脚本计算前 20 个斐波那契数并执行验证输出结果`
        : `Write and execute a Python script in the isolated sandbox to compute and verify the first 20 Fibonacci numbers`,
      mode: 'code',
    };
  }
  if (n === 'web_research' || tool.category === 'research') {
    return {
      prompt: isZh
        ? `深度调研 2026 年主流开源 AI Agent 运行时架构对比，给出关键来源链接与结构化对比表`
        : `Run deep web research comparing 2026 open-source AI Agent runtime architectures with sources and a comparison table`,
      mode: 'research',
    };
  }
  if (n.includes('flight')) {
    return {
      prompt: isZh ? '查询迪拜国际机场 (DXB) 附近此刻的实时航班动态并在地图上展示' : 'Check live flights near Dubai International Airport (DXB) on the map',
      mode: 'general',
    };
  }
  if (n.includes('weather') || n.includes('radar')) {
    return {
      prompt: isZh ? '查看东京现在的实时天气、降雨雷达和未来几小时趋势' : 'Show real-time weather and precipitation radar for Tokyo',
      mode: 'general',
    };
  }
  if (n.includes('library') || n.includes('book')) {
    return {
      prompt: isZh ? '在 ONE 图书馆里帮我找几本关于历史与哲学的精选书籍并总结亮点' : 'Search the ONE Library for top history and philosophy books and summarize highlights',
      mode: 'general',
    };
  }
  return {
    prompt: isZh
      ? `请调用 ${tool.name} 工具完成一次实用演示：${tool.description.slice(0, 70)}`
      : `Demonstrate the ${tool.name} capability: ${tool.description.slice(0, 70)}`,
    mode: 'general',
  };
}

export const AiCenterStudioDrawer: React.FC<AiCenterStudioDrawerProps> = ({
  open,
  isZh,
  initialTab = 'tools',
  isAdmin = false,
  agentRuntimeEnabled = false,
  onClose,
  onTryPrompt,
  onOpenAgentWorkspace,
  onOpenAdminConsole,
}) => {
  const [activeTab, setActiveTab] = useState<AiStudioTab>(initialTab);
  const [loading, setLoading] = useState<boolean>(true);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Tools Catalog state
  const [tools, setTools] = useState<UnifiedToolDescriptor[]>([]);
  const [toolSearch, setToolSearch] = useState<string>('');
  const [toolCategory, setToolCategory] = useState<ToolCategoryFilter>('all');
  const [onlyAvailable, setOnlyAvailable] = useState<boolean>(false);
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  // Execution Traces state
  const [traces, setTraces] = useState<ExecutionTraceRecord[]>([]);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [selectedTraceDetail, setSelectedTraceDetail] = useState<ExecutionTraceRecord | null>(null);
  const [traceDetailLoading, setTraceDetailLoading] = useState<boolean>(false);
  const [exportingTraceId, setExportingTraceId] = useState<string | null>(null);

  // Runtime Health state
  const [health, setHealth] = useState<RuntimeHealthPayload | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const loadTabData = useCallback(async (tab: AiStudioTab) => {
    setLoading(true);
    setErrorMsg(null);
    setAuthRequired(false);

    if (tab === 'tools') {
      const res = await studioFetch<{ success: boolean; total: number; availableCount: number; tools: UnifiedToolDescriptor[] }>(
        '/api/one-ai/tools/catalog'
      );
      if (res.status === 401) {
        setAuthRequired(true);
      } else if (!res.ok || !res.data) {
        setErrorMsg(res.error || (isZh ? '读取工具目录失败' : 'Failed to load tool catalog'));
      } else {
        setTools(Array.isArray(res.data.tools) ? res.data.tools : []);
      }
    } else if (tab === 'traces') {
      const res = await studioFetch<{ success: boolean; count: number; traces: ExecutionTraceRecord[] }>(
        '/api/one-ai/traces?limit=40'
      );
      if (res.status === 401) {
        setAuthRequired(true);
      } else if (!res.ok || !res.data) {
        setErrorMsg(res.error || (isZh ? '读取执行追踪失败' : 'Failed to load execution traces'));
      } else {
        const list = Array.isArray(res.data.traces) ? res.data.traces : [];
        setTraces(list);
        if (list.length > 0 && !selectedTraceId) {
          setSelectedTraceId(list[0].traceId);
          setSelectedTraceDetail(list[0]);
        }
      }
    } else if (tab === 'health') {
      const res = await studioFetch<RuntimeHealthPayload>('/api/one-ai/runtime/health');
      if (res.status === 401) {
        setAuthRequired(true);
      } else if (!res.ok || !res.data) {
        setErrorMsg(res.error || (isZh ? '读取引擎运行状态失败' : 'Failed to load runtime health'));
      } else {
        setHealth(res.data);
      }
    }
    setLoading(false);
  }, [isZh, selectedTraceId]);

  useEffect(() => {
    if (!open) return;
    void loadTabData(activeTab);
  }, [open, activeTab, loadTabData]);

  const handleSelectTrace = useCallback(async (trace: ExecutionTraceRecord) => {
    setSelectedTraceId(trace.traceId);
    setSelectedTraceDetail(trace);
    setTraceDetailLoading(true);
    const res = await studioFetch<{ success: boolean; trace: ExecutionTraceRecord }>(
      `/api/one-ai/traces/${encodeURIComponent(trace.traceId)}`
    );
    if (res.ok && res.data?.trace) {
      setSelectedTraceDetail(res.data.trace);
    }
    setTraceDetailLoading(false);
  }, []);

  const handleExportTraceCase = useCallback(async () => {
    if (!selectedTraceId || exportingTraceId) return;
    setExportingTraceId(selectedTraceId);
    const res = await studioFetch<{ success: boolean; evaluationCase: Record<string, unknown> }>(
      `/api/one-ai/traces/${encodeURIComponent(selectedTraceId)}/eval-case`
    );
    if (res.ok && res.data?.evaluationCase) {
      const blob = new Blob([JSON.stringify(res.data.evaluationCase, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `one-ai-eval-${selectedTraceId}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      setErrorMsg(res.error || (isZh ? '评测用例导出失败' : 'Failed to export eval case'));
    }
    setExportingTraceId(null);
  }, [selectedTraceId, exportingTraceId, isZh]);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    return tools.filter((t) => {
      if (toolCategory !== 'all' && t.category !== toolCategory) return false;
      if (onlyAvailable && !t.availability?.available) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [tools, toolSearch, toolCategory, onlyAvailable]);

  const categoryCounts = useMemo(() => {
    const counts: Record<ToolCategoryFilter, number> = {
      all: tools.length,
      browser: 0,
      container: 0,
      research: 0,
      file: 0,
      system: 0,
      app: 0,
    };
    for (const t of tools) {
      if (t.category in counts) counts[t.category] += 1;
    }
    return counts;
  }, [tools]);

  const availableToolsCount = useMemo(
    () => tools.filter((t) => t.availability?.available).length,
    [tools]
  );

  const sortedMetricsRows = useMemo(() => {
    if (!health?.toolMetrics) return [];
    return Object.entries(health.toolMetrics)
      .filter(([, m]) => m && m.invocations > 0)
      .sort((a, b) => b[1].invocations - a[1].invocations);
  }, [health]);

  return (
    <AiOverlay
      open={open}
      onClose={onClose}
      ariaLabel={isZh ? 'ONE AI 中心 2.0 控制台' : 'ONE AI Center 2.0 Studio'}
      side="right"
      zIndex={95}
      panelClassName="h-full w-full max-w-[960px]"
    >
      <div className="flex h-full w-full flex-col border-l border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)]">
        {/* Top Bar Contract: Breadcrumb/Title on left, Refresh & Close on right */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--i2-border)] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-[16px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? 'ONE AI 中心 · 执行与能力控制台' : 'ONE AI Center · Capabilities & Execution Studio'}
            </h2>
            <p className="mt-0.5 truncate text-[12px] text-[var(--i2-text-tertiary)]">
              {isZh
                ? '全域工具注册中心 · 实时执行追踪 · 常驻浏览器池与沙盒运行时'
                : 'Universal tool registry · Live execution traces · Warm browser pool & sandbox runtime'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void loadTabData(activeTab)}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] px-3 text-[12px] font-medium text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isZh ? '关闭控制台' : 'Close studio'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Segmented Tab Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--i2-border)] px-5 py-3 sm:px-6">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--i2-fill-secondary)] p-1">
            {(
              [
                { id: 'tools', icon: Wrench, zh: '全域能力目录', en: 'Tool Catalog' },
                { id: 'traces', icon: Activity, zh: '执行追踪', en: 'Execution Traces' },
                { id: 'health', icon: Cpu, zh: '引擎健康', en: 'Runtime Health' },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[var(--i2-bg)] text-[var(--i2-text)] shadow-xs'
                      : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 opacity-80" />
                  <span>{isZh ? tab.zh : tab.en}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {agentRuntimeEnabled && onOpenAgentWorkspace && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAgentWorkspace();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>{isZh ? '后台任务与定时' : 'Background Tasks'}</span>
              </button>
            )}
            {isAdmin && onOpenAdminConsole && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdminConsole();
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{isZh ? '模型路由管理' : 'Model Routing'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Viewport */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {authRequired ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <ShieldCheck className="mb-3 h-8 w-8 text-[var(--i2-text-tertiary)]" />
              <p className="text-[14px] font-medium text-[var(--i2-text)]">
                {isZh ? '请先登录后查看实时能力目录与执行追踪' : 'Sign in to inspect live tool catalog and execution traces'}
              </p>
              <p className="mt-1 max-w-md text-[12.5px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '每个账号的执行记录、沙盒工作空间与浏览器会话均严格隔离保护。'
                  : 'Execution traces, isolated sandboxes, and browser sessions are strictly scoped to your account.'}
              </p>
            </div>
          ) : errorMsg ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <p className="text-[14px] font-medium text-[var(--i2-danger,#dc2626)]">{errorMsg}</p>
              <button
                type="button"
                onClick={() => void loadTabData(activeTab)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--i2-gray-900)] px-4 py-2 text-[12.5px] font-medium text-white hover:opacity-90 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{isZh ? '重新加载' : 'Retry'}</span>
              </button>
            </div>
          ) : loading && activeTab === 'tools' && tools.length === 0 ? (
            <div className="space-y-3 py-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]" />
              ))}
            </div>
          ) : activeTab === 'tools' ? (
            <div className="space-y-4">
              {/* Summary line — clean unboxed metadata */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--i2-text-secondary)]">
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  <span className="font-medium text-[var(--i2-text)]">
                    {isZh ? `已注册 ${tools.length} 项工具` : `${tools.length} Registered Tools`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isZh ? `${availableToolsCount} 项当前可用` : `${availableToolsCount} Available`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isZh ? `显示 ${filteredTools.length} 项` : `Showing ${filteredTools.length}`}
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] text-[var(--i2-text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyAvailable}
                    onChange={(e) => setOnlyAvailable(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[var(--i2-gray-900)]"
                  />
                  <span>{isZh ? '仅显示当前可用' : 'Available only'}</span>
                </label>
              </div>

              {/* Search & Category Filters */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
                  <input
                    type="text"
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder={isZh ? '按工具名称、功能或能力域检索…' : 'Filter by tool name, capability, or domain…'}
                    className="h-9 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] pl-9 pr-3 text-[13px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none focus:border-[var(--i2-border-strong)]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--i2-fill-secondary)] p-1">
                  {(Object.keys(CATEGORY_META) as ToolCategoryFilter[]).map((cat) => {
                    const active = toolCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setToolCategory(cat)}
                        className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[var(--i2-bg)] text-[var(--i2-text)] shadow-xs'
                            : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                        }`}
                      >
                        {isZh ? CATEGORY_META[cat].zh : CATEGORY_META[cat].en} {categoryCounts[cat]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* High-Density Single-Elevation Tool List */}
              {filteredTools.length === 0 ? (
                <div className="rounded-xl border border-[var(--i2-border)] py-12 text-center text-[13px] text-[var(--i2-text-secondary)]">
                  {isZh ? '没有匹配的工具，试试清空筛选条件。' : 'No matching tools. Try clearing your filter.'}
                </div>
              ) : (
                <div className="divide-y divide-[var(--i2-border)] overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]">
                  {filteredTools.map((tool) => {
                    const expanded = expandedToolId === tool.id;
                    const propsObj = tool.inputSchema?.properties || {};
                    const propKeys = Object.keys(propsObj);
                    const requiredSet = new Set(tool.inputSchema?.required || []);
                    const m = tool.metrics;
                    return (
                      <div key={tool.id} className="transition-colors hover:bg-[var(--i2-surface-elevated)]/60">
                        <div className="flex items-start gap-3 px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedToolId(expanded ? null : tool.id)}
                            aria-expanded={expanded}
                            aria-label={isZh ? '展开参数定义' : 'Toggle schema details'}
                            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                          >
                            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                              <span className="font-mono text-[13px] font-semibold text-[var(--i2-text)]">
                                {tool.name}
                              </span>
                              <span className="text-[11.5px] text-[var(--i2-text-tertiary)]">
                                {isZh ? CATEGORY_META[tool.category]?.zh || tool.category : CATEGORY_META[tool.category]?.en || tool.category}
                              </span>
                              <span className="text-[11.5px] text-[var(--i2-text-tertiary)]" aria-hidden="true">·</span>
                              <span
                                className={`text-[11.5px] font-medium ${
                                  tool.availability.available
                                    ? 'text-[#16a34a] dark:text-emerald-400'
                                    : 'text-[#d97706] dark:text-amber-400'
                                }`}
                              >
                                {tool.availability.available
                                  ? isZh ? '可用' : 'Available'
                                  : isZh ? '降级/受限' : 'Unavailable'}
                              </span>
                              {tool.permissions.requiresConfirm && (
                                <>
                                  <span className="text-[11.5px] text-[var(--i2-text-tertiary)]" aria-hidden="true">·</span>
                                  <span className="text-[11.5px] text-[var(--i2-text-secondary)]">
                                    {isZh ? '需用户确认' : 'Confirm required'}
                                  </span>
                                </>
                              )}
                              {m && m.invocations > 0 && (
                                <>
                                  <span className="text-[11.5px] text-[var(--i2-text-tertiary)]" aria-hidden="true">·</span>
                                  <span className="font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                                    {m.invocations}x · P50 {formatMs(m.p50Ms)} · {Math.round(m.successRate * 100)}%
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                              {tool.description}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const starter = buildStarterPromptForTool(tool, isZh);
                              onClose();
                              onTryPrompt(starter.prompt, starter.mode);
                            }}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--i2-border)] px-2.5 text-[12px] font-medium text-[var(--i2-text)] transition-colors hover:bg-[var(--i2-gray-900)] hover:text-white cursor-pointer whitespace-nowrap"
                          >
                            <span>{isZh ? '调用' : 'Try'}</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {expanded && (
                          <div className="border-t border-[var(--i2-border)] bg-[var(--i2-bg)]/60 px-4 py-3 pl-13 text-[12px]">
                            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[var(--i2-text-tertiary)] tabular-nums">
                              <span>ID: <span className="font-mono text-[var(--i2-text-secondary)]">{tool.id}</span></span>
                              <span>{isZh ? '执行端' : 'Executor'}: {tool.executor}</span>
                              <span>{isZh ? '副作用级别' : 'Side Effect'}: {tool.permissions.sideEffect}</span>
                              {tool.timeoutMs && <span>{isZh ? '超时' : 'Timeout'}: {formatMs(tool.timeoutMs)}</span>}
                              {tool.retryPolicy && <span>{isZh ? '重试上限' : 'Retries'}: {tool.retryPolicy.maxRetries}</span>}
                            </div>
                            {tool.availability.reason && !tool.availability.available && (
                              <p className="mb-2 text-[12px] text-[#d97706] dark:text-amber-400">
                                {isZh ? '受限说明：' : 'Availability note: '}
                                {tool.availability.reason}
                              </p>
                            )}
                            {propKeys.length > 0 ? (
                              <div className="space-y-1">
                                <div className="text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                                  {isZh ? '输入参数结构' : 'Input Parameters'}
                                </div>
                                <div className="divide-y divide-[var(--i2-border)] rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]">
                                  {propKeys.map((k) => {
                                    const p = propsObj[k];
                                    return (
                                      <div key={k} className="flex flex-wrap items-baseline gap-2 px-3 py-1.5 text-[11.5px]">
                                        <span className="font-mono font-medium text-[var(--i2-text)]">{k}</span>
                                        <span className="font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                                          {p?.type || 'any'}
                                        </span>
                                        {requiredSet.has(k) && (
                                          <span className="text-[10.5px] font-medium text-[var(--i2-seal,#c84b31)]">
                                            {isZh ? '必填' : 'required'}
                                          </span>
                                        )}
                                        {p?.description && (
                                          <span className="text-[var(--i2-text-secondary)]">{p.description}</span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : (
                              <p className="text-[11.5px] text-[var(--i2-text-tertiary)]">
                                {isZh ? '无额外必填参数' : 'No required parameters'}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === 'traces' ? (
            <div className="h-full">
              {loading && traces.length === 0 ? (
                <div className="space-y-2.5">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-16 animate-pulse rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)]" />
                  ))}
                </div>
              ) : traces.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--i2-border)] py-16 text-center">
                  <Clock className="mb-2.5 h-7 w-7 text-[var(--i2-text-tertiary)]" />
                  <p className="text-[14px] font-medium text-[var(--i2-text)]">
                    {isZh ? '还没有自主执行记录' : 'No execution traces yet'}
                  </p>
                  <p className="mt-1 max-w-sm text-[12.5px] text-[var(--i2-text-secondary)]">
                    {isZh
                      ? '在 AI 中心发起一次联网调研、浏览器操作或沙盒代码任务后，每一步工具调用、并行批次与耗时都会自动记录在这里。'
                      : 'Once you run a research, browser, or sandbox task in AI Center, every tool step, parallel batch, and latency breakdown appears here.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onTryPrompt(
                        isZh
                          ? '请帮我并行查询东京和迪拜的实时天气，并汇总对比穿衣建议'
                          : 'Check live weather in Tokyo and Dubai in parallel and summarize clothing recommendations',
                        'research'
                      );
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--i2-gray-900)] px-4 py-2 text-[12.5px] font-medium text-white hover:opacity-90 cursor-pointer"
                  >
                    <span>{isZh ? '立即运行一次多步任务' : 'Run a Multi-Step Task'}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  {/* Left: Trace List */}
                  <div className="divide-y divide-[var(--i2-border)] overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] lg:col-span-5">
                    {traces.map((tr) => {
                      const active = selectedTraceId === tr.traceId;
                      return (
                        <button
                          key={tr.traceId}
                          type="button"
                          onClick={() => void handleSelectTrace(tr)}
                          className={`block w-full px-3.5 py-3 text-left transition-colors cursor-pointer ${
                            active ? 'bg-[var(--i2-fill-secondary)]' : 'hover:bg-[var(--i2-surface-elevated)]/60'
                          }`}
                        >
                          <div className="line-clamp-2 text-[13px] font-medium text-[var(--i2-text)]">
                            {tr.requestSummary || (isZh ? '未命名任务' : 'Untitled run')}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                            <span
                              className={
                                tr.status === 'completed'
                                  ? 'font-medium text-[#16a34a] dark:text-emerald-400'
                                  : tr.status === 'failed'
                                    ? 'font-medium text-[#dc2626] dark:text-red-400'
                                    : 'font-medium text-[#d97706] dark:text-amber-400'
                              }
                            >
                              {tr.status === 'completed'
                                ? isZh ? '已完成' : 'Completed'
                                : tr.status === 'failed'
                                  ? isZh ? '失败' : 'Failed'
                                  : tr.status === 'running'
                                    ? isZh ? '运行中' : 'Running'
                                    : tr.status}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{isZh ? `${tr.toolEvents.length} 步` : `${tr.toolEvents.length} steps`}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{formatMs(tr.totalMs)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatRelativeTime(tr.startedAt, isZh)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Right: Selected Trace Waterfall */}
                  <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 lg:col-span-7">
                    {!selectedTraceDetail ? (
                      <p className="py-10 text-center text-[13px] text-[var(--i2-text-tertiary)]">
                        {isZh ? '从左侧选择一条执行记录查看详细步骤' : 'Select a trace to inspect step details'}
                      </p>
                    ) : (
                      <div className="space-y-4">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-[14px] font-semibold leading-snug text-[var(--i2-text)]">
                              {selectedTraceDetail.requestSummary}
                            </h3>
                            {traceDetailLoading && (
                              <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--i2-text-tertiary)]" />
                            )}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] tabular-nums text-[var(--i2-text-secondary)]">
                            <span className="font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                              {selectedTraceDetail.traceId}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{isZh ? `总耗时 ${formatMs(selectedTraceDetail.totalMs)}` : `Total ${formatMs(selectedTraceDetail.totalMs)}`}</span>
                            {selectedTraceDetail.ttftMs != null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>TTFT {formatMs(selectedTraceDetail.ttftMs)}</span>
                              </>
                            )}
                            {selectedTraceDetail.verified !== null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    selectedTraceDetail.verified
                                      ? 'font-medium text-[#16a34a] dark:text-emerald-400'
                                      : 'font-medium text-[#d97706] dark:text-amber-400'
                                  }
                                >
                                  {selectedTraceDetail.verified
                                    ? isZh ? '结果已核验' : 'Verified'
                                    : isZh ? '存在核验缺口' : 'Verification gaps'}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 flex justify-end">
                          <button
                            type="button"
                            onClick={() => void handleExportTraceCase()}
                            disabled={exportingTraceId === selectedTraceDetail.traceId}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] px-3 text-[11.5px] font-medium text-[var(--i2-text-secondary)] transition-colors hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>{exportingTraceId === selectedTraceDetail.traceId ? (isZh ? '正在脱敏导出…' : 'Exporting…') : (isZh ? '脱敏导出评测用例' : 'Export redacted eval case')}</span>
                          </button>
                        </div>

                        {selectedTraceDetail.verificationGaps.length > 0 && (
                          <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-[12px] text-[var(--i2-text-secondary)]">
                            <span className="font-medium text-[#d97706] dark:text-amber-400">
                              {isZh ? '核验提示：' : 'Verification notes: '}
                            </span>
                            {selectedTraceDetail.verificationGaps.join('；')}
                          </div>
                        )}

                        {selectedTraceDetail.toolEvents.length === 0 ? (
                          <p className="py-6 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                            {isZh ? '本轮对话未触发外部工具调用（直接推理回复）。' : 'Direct reasoning turn without external tool calls.'}
                          </p>
                        ) : (
                          <div className="divide-y divide-[var(--i2-border)] overflow-hidden rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)]">
                            {selectedTraceDetail.toolEvents.map((ev, idx) => {
                              const totalRef = Math.max(selectedTraceDetail.totalMs || 1, ev.durationMs || 1);
                              const widthPct = Math.max(4, Math.min(100, Math.round(((ev.durationMs || 0) / totalRef) * 100)));
                              return (
                                <div key={`${ev.step}-${ev.toolName}-${idx}`} className="px-3.5 py-2.5 text-[12px]">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                                        #{ev.step}
                                      </span>
                                      <span className="truncate font-mono font-semibold text-[var(--i2-text)]">
                                        {ev.toolName}
                                      </span>
                                      {ev.parallelBatchId && (
                                        <span className="text-[10.5px] text-[var(--i2-text-tertiary)]">
                                          {isZh ? '并行批次' : 'parallel'}
                                        </span>
                                      )}
                                      {ev.retries > 0 && (
                                        <span className="text-[10.5px] text-[#d97706] dark:text-amber-400 tabular-nums">
                                          {isZh ? `重试 ${ev.retries}` : `retry ${ev.retries}`}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                                      <span
                                        className={
                                          ev.ok === false
                                            ? 'text-[#dc2626] dark:text-red-400'
                                            : 'text-[#16a34a] dark:text-emerald-400'
                                        }
                                      >
                                        {ev.ok === false ? (isZh ? '失败' : 'FAIL') : ev.verified ? (isZh ? '已核验' : 'OK') : 'DONE'}
                                      </span>
                                      <span className="text-[var(--i2-text-secondary)]">{formatMs(ev.durationMs)}</span>
                                    </div>
                                  </div>
                                  {/* Latency proportion bar */}
                                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--i2-fill-secondary)]">
                                    <div
                                      className={`h-full rounded-full ${
                                        ev.ok === false ? 'bg-[#dc2626]' : 'bg-[var(--i2-gray-900)] dark:bg-white/80'
                                      }`}
                                      style={{ width: `${widthPct}%` }}
                                    />
                                  </div>
                                  {ev.resultSummary && (
                                    <p className="mt-1.5 line-clamp-2 text-[11.5px] text-[var(--i2-text-secondary)]">
                                      {ev.resultSummary}
                                    </p>
                                  )}
                                  {ev.errorMessage && (
                                    <p className="mt-1 text-[11.5px] text-[#dc2626] dark:text-red-400">
                                      {ev.errorMessage}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Runtime Health Tab */
            <div className="space-y-5">
              {loading && !health ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-24 animate-pulse rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]" />
                  ))}
                </div>
              ) : health ? (
                <>
                  {/* Top-Level Single-Elevation Metric Grid */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                      <div className="flex items-center justify-between text-[12px] text-[var(--i2-text-tertiary)]">
                        <span>{isZh ? '推理引擎状态' : 'AI Engine'}</span>
                        <Cpu className="h-3.5 w-3.5" />
                      </div>
                      <div
                        className={`mt-2 text-[18px] font-semibold tracking-tight ${
                          health.hasLiveEngine
                            ? 'text-[#16a34a] dark:text-emerald-400'
                            : 'text-[#d97706] dark:text-amber-400'
                        }`}
                      >
                        {health.hasLiveEngine ? (isZh ? '在线运行' : 'Online') : isZh ? '未配置通道' : 'Offline'}
                      </div>
                      <p className="mt-1 text-[11.5px] text-[var(--i2-text-tertiary)]">
                        {isZh ? '多通道容错与并行调用' : 'Multi-provider routing active'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                      <div className="flex items-center justify-between text-[12px] text-[var(--i2-text-tertiary)]">
                        <span>{isZh ? '全域工具健康' : 'Tool Registry'}</span>
                        <Layers className="h-3.5 w-3.5" />
                      </div>
                      <div className="mt-2 font-mono text-[18px] font-semibold tabular-nums text-[var(--i2-text)]">
                        {health.toolHealth ? `${health.toolHealth.healthy} / ${health.toolHealth.total}` : '—'}
                      </div>
                      <p className="mt-1 text-[11.5px] text-[var(--i2-text-tertiary)]">
                        {health.toolHealth?.issues?.length
                          ? isZh
                            ? `${health.toolHealth.issues.length} 项需关注`
                            : `${health.toolHealth.issues.length} issues`
                          : isZh
                            ? '全部结构校验通过'
                            : 'All schemas verified'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                      <div className="flex items-center justify-between text-[12px] text-[var(--i2-text-tertiary)]">
                        <span>{isZh ? '常驻浏览器池' : 'Browser Pool'}</span>
                        <Globe className="h-3.5 w-3.5" />
                      </div>
                      <div className="mt-2 text-[18px] font-semibold tracking-tight text-[var(--i2-text)]">
                        {health.browserPool?.warmBrowserAlive
                          ? isZh ? '热池就绪' : 'Warm Ready'
                          : isZh ? '按需唤醒' : 'On Demand'}
                      </div>
                      <p className="mt-1 font-mono text-[11.5px] tabular-nums text-[var(--i2-text-tertiary)]">
                        {isZh
                          ? `会话 ${health.browserPool?.activeSessions ?? 0} · 复用 ${Math.round((health.browserPool?.sessionReuseRate ?? 0) * 100)}%`
                          : `Sessions ${health.browserPool?.activeSessions ?? 0} · Reuse ${Math.round((health.browserPool?.sessionReuseRate ?? 0) * 100)}%`}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                      <div className="flex items-center justify-between text-[12px] text-[var(--i2-text-tertiary)]">
                        <span>{isZh ? '沙盒命令引擎' : 'Sandbox Runner'}</span>
                        <Terminal className="h-3.5 w-3.5" />
                      </div>
                      <div className="mt-2 font-mono text-[18px] font-semibold tabular-nums text-[var(--i2-text)]">
                        {health.commandRunner?.backend || 'process'}
                      </div>
                      <p className="mt-1 font-mono text-[11.5px] tabular-nums text-[var(--i2-text-tertiary)]">
                        {isZh
                          ? `执行 ${health.commandRunner?.totalRuns ?? 0} 次 · P50 ${formatMs(health.commandRunner?.p50Ms)}`
                          : `${health.commandRunner?.totalRuns ?? 0} runs · P50 ${formatMs(health.commandRunner?.p50Ms)}`}
                      </p>
                    </div>
                  </div>

                  {/* Per-Tool Live Performance Table */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                        {isZh ? '工具实时性能统计' : 'Live Tool Performance Metrics'}
                      </h3>
                      <span className="text-[11.5px] tabular-nums text-[var(--i2-text-tertiary)]">
                        {isZh ? `本次启动以来共 ${sortedMetricsRows.length} 个活跃工具` : `${sortedMetricsRows.length} active tools since boot`}
                      </span>
                    </div>

                    {sortedMetricsRows.length === 0 ? (
                      <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-8 text-center text-[12.5px] text-[var(--i2-text-secondary)]">
                        {isZh
                          ? '服务启动后尚未触发工具调用，发送一条带联网、代码或浏览器需求的指令即可看到真实 P50/P95 延迟统计。'
                          : 'No tool executions recorded yet since server start. Run any browser, research, or code prompt to populate live P50/P95 telemetry.'}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]">
                        <table className="w-full border-collapse text-left text-[12.5px]">
                          <thead>
                            <tr className="border-b border-[var(--i2-border)] text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                              <th className="px-4 py-2.5">{isZh ? '工具名' : 'Tool'}</th>
                              <th className="px-3 py-2.5 text-right">{isZh ? '调用次数' : 'Calls'}</th>
                              <th className="px-3 py-2.5 text-right">{isZh ? '成功率' : 'Success'}</th>
                              <th className="px-3 py-2.5 text-right">P50</th>
                              <th className="px-3 py-2.5 text-right">P95</th>
                              <th className="px-4 py-2.5 text-right">{isZh ? '最近状态' : 'Last Status'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--i2-border)]">
                            {sortedMetricsRows.map(([name, m]) => (
                              <tr key={name} className="hover:bg-[var(--i2-surface-elevated)]/60">
                                <td className="px-4 py-2.5 font-mono font-medium text-[var(--i2-text)]">{name}</td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--i2-text-secondary)]">
                                  {m.invocations}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--i2-text-secondary)]">
                                  {Math.round(m.successRate * 100)}%
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--i2-text-secondary)]">
                                  {formatMs(m.p50Ms)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--i2-text-secondary)]">
                                  {formatMs(m.p95Ms)}
                                </td>
                                <td className="px-4 py-2.5 text-right text-[11.5px]">
                                  <span
                                    className={
                                      m.lastStatus === 'succeeded'
                                        ? 'inline-flex items-center gap-1 text-[#16a34a] dark:text-emerald-400'
                                        : m.lastStatus === 'failed'
                                          ? 'text-[#dc2626] dark:text-red-400'
                                          : 'text-[var(--i2-text-tertiary)]'
                                    }
                                  >
                                    {m.lastStatus === 'succeeded' && <Check className="h-3 w-3" />}
                                    {m.lastStatus}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </AiOverlay>
  );
};

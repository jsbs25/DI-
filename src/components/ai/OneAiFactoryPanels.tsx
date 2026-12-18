import React, { useCallback, useEffect, useState } from 'react';
import { Play, RefreshCw, ShieldAlert } from 'lucide-react';

interface Props {
  isZh: boolean;
}

type FactorySection = 'overview' | 'pool' | 'routing' | 'credits' | 'traces' | 'evals' | 'controls';

const CAP_TAGS: Array<{ id: string; zh: string; en: string }> = [
  { id: '', zh: '全部', en: 'All' },
  { id: 'coding', zh: '代码工程', en: 'Coding' },
  { id: 'reasoning', zh: '逻辑推理', en: 'Reasoning' },
  { id: 'arabic_multilingual', zh: '阿语与多语', en: 'Arabic/Multi' },
  { id: 'chinese', zh: '中文', en: 'Chinese' },
  { id: 'research', zh: '搜索与研究', en: 'Research' },
  { id: 'fast', zh: '快速响应', en: 'Fast' },
  { id: 'long_context', zh: '长文本', en: 'Long Context' },
  { id: 'vision', zh: '视觉', en: 'Vision' },
  { id: 'audio', zh: '音频', en: 'Audio' },
  { id: 'general', zh: '通用', en: 'General' },
];

const STAGE_LABEL: Record<string, { zh: string; en: string }> = {
  candidate: { zh: '候选接入', en: 'Candidate' },
  basic_tested: { zh: '基础测试', en: 'Basic Tested' },
  specialized_tested: { zh: '专项测试', en: 'Specialized' },
  canary: { zh: '小流量验证', en: 'Canary' },
  stable: { zh: '稳定使用', en: 'Stable' },
  review_due: { zh: '待复核', en: 'Review Due' },
};

const apiHeaders = { 'Content-Type': 'application/json', 'X-Requested-With': 'one-ai-factory' };

function fmtPct(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.0%';
  return `${(n * 100).toFixed(1)}%`;
}

function fmtNum(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function statusTone(status: string): string {
  const low = status.toLowerCase();
  if (low === 'healthy' || low === 'success' || low === 'completed' || low === 'stable' || low === 'closed') {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (low === 'degraded' || low === 'cooldown' || low === 'half_open' || low === 'review_due' || low === 'retried' || low === 'canary') {
    return 'text-amber-700 dark:text-amber-400';
  }
  if (low === 'offline' || low === 'down' || low === 'failed' || low === 'open' || low === 'blocked') {
    return 'text-rose-700 dark:text-rose-400';
  }
  return 'text-slate-600 dark:text-slate-400';
}

export const OneAiFactoryPanels: React.FC<Props> = ({ isZh }) => {
  const [section, setSection] = useState<FactorySection>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<any | null>(null);
  const [models, setModels] = useState<any[]>([]);
  const [tagFilter, setTagFilter] = useState('');
  const [freeOnly, setFreeOnly] = useState(true);

  const [decisions, setDecisions] = useState<any[]>([]);
  const [simPrompt, setSimPrompt] = useState('修复 TypeScript 数组越界并给出中阿双语说明');
  const [simTools, setSimTools] = useState(false);
  const [simResult, setSimResult] = useState<any | null>(null);

  const [creditsOverview, setCreditsOverview] = useState<any | null>(null);
  const [creditTxs, setCreditTxs] = useState<any[]>([]);
  const [adjustUserId, setAdjustUserId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('100');
  const [adjustNote, setAdjustNote] = useState('admin_grant');

  const [traces, setTraces] = useState<any[]>([]);
  const [evalRuns, setEvalRuns] = useState<any[]>([]);
  const [controls, setControls] = useState<any | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);

  const loadSection = useCallback(async (target: FactorySection) => {
    setLoading(true);
    setError(null);
    try {
      if (target === 'overview') {
        const res = await fetch('/api/admin/ai/factory/overview');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load factory overview');
        setOverview(data);
      } else if (target === 'pool') {
        const q = new URLSearchParams();
        if (tagFilter) q.set('tag', tagFilter);
        if (freeOnly) q.set('freeOnly', '1');
        const res = await fetch(`/api/admin/ai/factory/model-pool?${q.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load model pool');
        setModels(data.models || []);
      } else if (target === 'routing') {
        const res = await fetch('/api/admin/ai/factory/routing-decisions?limit=30');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load routing decisions');
        setDecisions(data.decisions || []);
      } else if (target === 'credits') {
        const [ovRes, txRes] = await Promise.all([
          fetch('/api/admin/ai/factory/credits/overview'),
          fetch('/api/admin/ai/factory/credits/transactions?limit=40'),
        ]);
        const [ov, tx] = await Promise.all([ovRes.json(), txRes.json()]);
        if (!ovRes.ok || !ov.success) throw new Error(ov.error || 'Failed to load credits overview');
        setCreditsOverview(ov);
        setCreditTxs(tx.transactions || []);
      } else if (target === 'traces') {
        const res = await fetch('/api/admin/ai/factory/traces?limit=25');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load traces');
        setTraces(data.traces || []);
      } else if (target === 'evals') {
        const res = await fetch('/api/admin/ai/factory/evals');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load offline evals');
        setEvalRuns(data.runs || []);
      } else if (target === 'controls') {
        const res = await fetch('/api/admin/ai/factory/controls');
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load controls');
        setControls(data.controls || null);
      }
    } catch (err: any) {
      setError(String(err?.message || 'Request failed'));
    } finally {
      setLoading(false);
    }
  }, [freeOnly, tagFilter]);

  useEffect(() => {
    void loadSection(section);
  }, [section, loadSection]);

  const runRouteSimulation = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai/factory/simulate-route', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ prompt: simPrompt, requiresTools: simTools }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Simulation failed');
      setSimResult(data);
    } catch (err: any) {
      setError(String(err?.message || 'Simulation failed'));
    }
  };

  const runOfflineEval = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai/factory/evals/run-offline', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Offline evaluation failed');
      setNotice(isZh ? `离线磁带评测完成：流水线通过 ${data.report.pipeline.passedCases}/${data.report.pipeline.totalCases}，付费调用 0` : `Offline eval complete: ${data.report.pipeline.passedCases}/${data.report.pipeline.totalCases} passed, 0 paid calls`);
      await loadSection('evals');
    } catch (err: any) {
      setError(String(err?.message || 'Offline evaluation failed'));
      setLoading(false);
    }
  };

  const promoteModel = async (endpointId: string, targetStage: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/ai/factory/model-pool/${encodeURIComponent(endpointId)}/promote`, {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ targetStage }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Promotion blocked');
      setNotice(isZh ? `已更新晋级状态：${endpointId} → ${targetStage}` : `Updated ${endpointId} -> ${targetStage}`);
      await loadSection('pool');
    } catch (err: any) {
      setError(String(err?.message || 'Promotion failed'));
    }
  };

  const submitCreditAdjust = async () => {
    setError(null);
    setNotice(null);
    try {
      const delta = Number(adjustDelta);
      const res = await fetch('/api/admin/ai/factory/credits/adjust', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({
          userId: adjustUserId.trim(),
          txType: delta >= 0 ? 'grant' : 'adjust',
          creditsDelta: delta,
          note: adjustNote.trim() || 'admin_adjust',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Adjustment failed');
      setNotice(isZh ? `已记录原子调整流水 ${data.tx?.txId}` : `Recorded transaction ${data.tx?.txId}`);
      setAdjustUserId('');
      await loadSection('credits');
    } catch (err: any) {
      setError(String(err?.message || 'Adjustment failed'));
    }
  };

  const refundTx = async (txId: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai/factory/credits/refund', {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ refTxId: txId, note: 'admin_console_refund' }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Refund failed');
      setNotice(isZh ? `已冲正交易 ${txId}` : `Refunded ${txId}`);
      await loadSection('credits');
    } catch (err: any) {
      setError(String(err?.message || 'Refund failed'));
    }
  };

  const applyControlUpdate = async (patch: Record<string, unknown>) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai/factory/controls', {
        method: 'PATCH',
        headers: apiHeaders,
        body: JSON.stringify({ ...patch, confirmed: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Control update failed');
      setControls(data.controls);
      setNotice(isZh ? '控制策略已更新并写入管理员审计日志' : 'Control updated and logged to audit');
    } catch (err: any) {
      setError(String(err?.message || 'Update failed'));
    }
  };

  const navItems: Array<{ id: FactorySection; zh: string; en: string }> = [
    { id: 'overview', zh: '工厂总览', en: 'Overview' },
    { id: 'pool', zh: '模型资源池', en: 'Model Pool' },
    { id: 'routing', zh: '智能路由', en: 'Routing' },
    { id: 'credits', zh: '内部 Credits', en: 'Credits (Admin)' },
    { id: 'traces', zh: '加工流水线', en: 'Pipeline Traces' },
    { id: 'evals', zh: '离线评测矩阵', en: 'Offline Evals' },
    { id: 'controls', zh: '系统控制', en: 'Controls' },
  ];

  const latestEval = evalRuns[0] || overview?.latestOfflineEval || null;

  return (
    <div className="space-y-5 text-slate-900 dark:text-slate-100">
      {/* Hairline section nav — zero pills, crisp underline */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-0">
        <div className="flex items-center gap-4 overflow-x-auto">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => { setNotice(null); setError(null); setSection(item.id); }}
                className={`min-h-[40px] shrink-0 border-b-2 px-1 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'border-slate-900 text-slate-900 dark:border-slate-100 dark:text-slate-100'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {isZh ? item.zh : item.en}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => void loadSection(section)}
          className="mb-1.5 inline-flex min-h-[34px] items-center gap-1.5 border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {isZh ? '刷新' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="border border-emerald-300 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Confirmation gate modal */}
      {confirmAction && (
        <div className="border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{isZh ? `确认执行受审计操作：${confirmAction.label}` : `Confirm audited action: ${confirmAction.label}`}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs cursor-pointer"
            >
              {isZh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={async () => {
                const fn = confirmAction.run;
                setConfirmAction(null);
                await fn();
              }}
              className="bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              {isZh ? '确认执行' : 'Confirm'}
            </button>
          </div>
        </div>
      )}

      {/* 1. OVERVIEW */}
      {section === 'overview' && (
        <div className="space-y-5">
          {!overview ? (
            <div className="border border-slate-200 dark:border-slate-800 p-6 text-xs text-slate-500">
              {loading ? (isZh ? '正在读取真实运行指标…' : 'Loading real runtime metrics…') : (isZh ? '暂无指标数据' : 'No metrics available')}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 border border-slate-200 dark:border-slate-800 divide-x divide-y md:divide-y-0 divide-slate-200 dark:divide-slate-800">
                {[
                  { label: isZh ? '在线模型 / 总数' : 'Healthy / Total Models', value: `${overview.kpis.healthyModels} / ${overview.kpis.totalModels}`, sub: `${isZh ? '免费池' : 'Free'} ${overview.kpis.freeModels}` },
                  { label: isZh ? '可用服务商 / 熔断节点' : 'Active Providers / Open Circuits', value: `${overview.kpis.activeProviders} / ${overview.kpis.totalProviders}`, sub: `${isZh ? '熔断中' : 'Open'} ${overview.kpis.openCircuits}` },
                  { label: isZh ? '24h 成功率 / 故障切换' : '24h Success / Failover', value: overview.kpis.sampleCount24h ? fmtPct(overview.kpis.successRate24h) : '—', sub: `${isZh ? '样本' : 'n'}=${overview.kpis.sampleCount24h} · ${isZh ? '切换' : 'FO'} ${fmtPct(overview.kpis.failoverRate24h)}` },
                  { label: isZh ? 'P50 / P95 延迟 (ms)' : 'P50 / P95 Latency (ms)', value: overview.kpis.sampleCount24h ? `${overview.kpis.p50Ms} / ${overview.kpis.p95Ms}` : '—', sub: `${isZh ? '并发上限' : 'Max Experts'} ≤ ${overview.kpis.maxConcurrentExperts}` },
                ].map((kpi) => (
                  <div key={kpi.label} className="p-4">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{kpi.label}</div>
                    <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{kpi.value}</div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800">
                  <div className="border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium flex justify-between">
                    <span>{isZh ? '最近 24h 故障记录' : 'Recent Failures (24h)'}</span>
                    <span className="font-mono text-slate-500 tabular-nums">{overview.recentFailures?.length || 0}</span>
                  </div>
                  {!overview.recentFailures?.length ? (
                    <div className="px-3 py-6 text-xs text-slate-500">{isZh ? '近 24 小时无失败记录。' : 'No failures recorded in the last 24 hours.'}</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                          <th className="px-3 py-2 font-normal">{isZh ? '任务' : 'Task'}</th>
                          <th className="px-3 py-2 font-normal">{isZh ? '端点' : 'Endpoint'}</th>
                          <th className="px-3 py-2 font-normal">{isZh ? '错误类别' : 'Error'}</th>
                          <th className="px-3 py-2 font-normal text-right">{isZh ? '时间' : 'Time'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                        {overview.recentFailures.map((f: any) => (
                          <tr key={f.requestId} className="h-9">
                            <td className="px-3 font-mono">{f.taskType}</td>
                            <td className="px-3 font-mono truncate max-w-[160px]">{f.endpointId || '—'}</td>
                            <td className="px-3 font-mono text-rose-700 dark:text-rose-400">{f.errorCategory || 'unknown'}</td>
                            <td className="px-3 text-right font-mono tabular-nums text-slate-500">{String(f.createdAt || '').slice(11, 19)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="border border-slate-200 dark:border-slate-800">
                  <div className="border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium flex justify-between">
                    <span>{isZh ? '网关统一健康节点' : 'Unified Circuit Snapshots'}</span>
                    <span className="font-mono text-slate-500 tabular-nums">{overview.healthNodes?.length || 0}</span>
                  </div>
                  {!overview.healthNodes?.length ? (
                    <div className="px-3 py-6 text-xs text-slate-500">{isZh ? '尚无外部节点健康事件上报。' : 'No external node health events reported yet.'}</div>
                  ) : (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                          <th className="px-3 py-2 font-normal">{isZh ? '节点 / 来源' : 'Node / Source'}</th>
                          <th className="px-3 py-2 font-normal">{isZh ? '熔断状态' : 'Circuit'}</th>
                          <th className="px-3 py-2 font-normal text-right">{isZh ? '成功 / 失败' : 'OK / Fail'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                        {overview.healthNodes.slice(0, 10).map((n: any) => (
                          <tr key={n.id} className="h-9">
                            <td className="px-3 font-mono truncate max-w-[200px]">{n.id} · <span className="text-slate-500">{n.source}</span></td>
                            <td className={`px-3 font-mono ${statusTone(n.circuitState)}`}>{n.circuitState}</td>
                            <td className="px-3 text-right font-mono tabular-nums">{n.successCount} / {n.failureCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. MODEL POOL */}
      {section === 'pool' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {CAP_TAGS.map((t) => (
                <button
                  key={t.id || 'all'}
                  type="button"
                  onClick={() => setTagFilter(t.id)}
                  className={`border px-2 py-1 text-[11px] cursor-pointer ${
                    tagFilter === t.id
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {isZh ? t.zh : t.en}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
              <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} />
              {isZh ? '仅显示免费层' : 'Free tier only'}
            </label>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                  <th className="px-3 py-2 font-normal">{isZh ? '服务商 / 模型' : 'Provider / Model'}</th>
                  <th className="px-3 py-2 font-normal">{isZh ? '能力标签 (可重叠)' : 'Capabilities'}</th>
                  <th className="px-3 py-2 font-normal">{isZh ? '状态 · 阶段' : 'Health · Stage'}</th>
                  <th className="px-3 py-2 font-normal text-right">{isZh ? '上下文' : 'Context'}</th>
                  <th className="px-3 py-2 font-normal text-right">{isZh ? 'TTFT (ms)' : 'TTFT'}</th>
                  <th className="px-3 py-2 font-normal text-right">{isZh ? '质量分' : 'Quality'}</th>
                  <th className="px-3 py-2 font-normal text-right">{isZh ? '操作' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                {models.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      {isZh ? '当前筛选条件下无匹配模型。' : 'No models match the active filters.'}
                    </td>
                  </tr>
                ) : (
                  models.map((m) => (
                    <tr key={m.endpointId} className="h-10 hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                      <td className="px-3">
                        <div className="font-mono text-[11px] text-slate-900 dark:text-slate-100">{m.providerId} / {m.upstreamModelId}</div>
                        <div className="text-[11px] text-slate-500">
                          {[
                            m.supportsStreaming ? 'stream' : null,
                            m.supportsTools ? 'tools' : null,
                            m.supportsStructuredOutput ? 'json' : null,
                            m.supportsImages ? 'vision' : null,
                          ].filter(Boolean).join(' · ') || 'text'}
                        </div>
                      </td>
                      <td className="px-3 text-[11px] text-slate-600 dark:text-slate-400">
                        {(m.capabilityTags || []).join(' / ')}
                      </td>
                      <td className="px-3 text-[11px] whitespace-nowrap">
                        <span className={statusTone(m.healthStatus)}>{m.healthStatus}</span>
                        {' · '}
                        <span className={statusTone(m.promotionStage)}>
                          {isZh ? (STAGE_LABEL[m.promotionStage]?.zh || m.promotionStage) : (STAGE_LABEL[m.promotionStage]?.en || m.promotionStage)}
                        </span>
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums">{fmtNum(m.contextLength)}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{fmtNum(m.avgTtftMs)}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{Number(m.qualityScore || 0).toFixed(1)}</td>
                      <td className="px-3 text-right whitespace-nowrap">
                        {m.promotionEligibleNext ? (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({
                              label: `${m.upstreamModelId} → ${m.promotionEligibleNext}`,
                              run: () => promoteModel(m.endpointId, m.promotionEligibleNext),
                            })}
                            className="border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {isZh ? `晋级 ${STAGE_LABEL[m.promotionEligibleNext]?.zh || m.promotionEligibleNext}` : `Promote -> ${m.promotionEligibleNext}`}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">{m.promotionBlockers?.[0] || '—'}</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. ROUTING */}
      {section === 'routing' && (
        <div className="space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="text-xs font-medium">{isZh ? '11 维可解释路由演练' : '11-Factor Explainable Route Simulator'}</div>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                value={simPrompt}
                onChange={(e) => setSimPrompt(e.target.value)}
                className="flex-1 min-w-[240px] border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
                placeholder={isZh ? '输入测试任务…' : 'Enter test task…'}
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input type="checkbox" checked={simTools} onChange={(e) => setSimTools(e.target.checked)} />
                {isZh ? '需要工具' : 'Requires tools'}
              </label>
              <button
                type="button"
                onClick={() => void runRouteSimulation()}
                className="inline-flex items-center gap-1.5 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                {isZh ? '模拟决策' : 'Simulate'}
              </button>
            </div>
            {simResult?.decision && (
              <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">{simResult.decision.reason}</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                        <th className="py-1.5 pr-3 font-normal">{isZh ? '候选端点' : 'Candidate'}</th>
                        <th className="py-1.5 pr-3 font-normal">{isZh ? '兼容性' : 'Compat'}</th>
                        <th className="py-1.5 pr-3 font-normal text-right">{isZh ? '能力匹配' : 'CapFit'}</th>
                        <th className="py-1.5 pr-3 font-normal text-right">{isZh ? '健康' : 'Health'}</th>
                        <th className="py-1.5 pr-3 font-normal text-right">{isZh ? '延迟' : 'Latency'}</th>
                        <th className="py-1.5 pr-3 font-normal text-right">{isZh ? '成本' : 'Cost'}</th>
                        <th className="py-1.5 font-normal text-right">{isZh ? '总分' : 'Total'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-900 font-mono tabular-nums">
                      {(simResult.decision.candidates || []).map((c: any) => (
                        <tr key={c.endpointId} className="h-8">
                          <td className="pr-3">{c.providerId}/{c.upstreamModelId}</td>
                          <td className={`pr-3 ${c.compatible ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                            {c.compatible ? 'ok' : (c.compatibilityNotes || []).join(',')}
                          </td>
                          <td className="pr-3 text-right">{c.factors.taskCapabilityFit}</td>
                          <td className="pr-3 text-right">{c.factors.healthReliability}</td>
                          <td className="pr-3 text-right">{c.factors.latencyScore}</td>
                          <td className="pr-3 text-right">{c.factors.tokenCostScore}</td>
                          <td className="text-right font-semibold">{c.totalScore}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <div className="border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium">
              {isZh ? '近期真实路由决策轨迹' : 'Recent Persisted Routing Decisions'}
            </div>
            {!decisions.length ? (
              <div className="px-3 py-6 text-xs text-slate-500">{isZh ? '尚无持久化路由决策记录。' : 'No persisted routing decisions yet.'}</div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                    <th className="px-3 py-2 font-normal">{isZh ? '任务' : 'Task'}</th>
                    <th className="px-3 py-2 font-normal">{isZh ? '选中模型' : 'Selected'}</th>
                    <th className="px-3 py-2 font-normal">{isZh ? '理由' : 'Reason'}</th>
                    <th className="px-3 py-2 font-normal text-right">{isZh ? '切换/耗时' : 'FO / ms'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                  {decisions.map((d) => (
                    <tr key={d.decisionId} className="h-9">
                      <td className="px-3 font-mono">{d.taskType}</td>
                      <td className="px-3 font-mono text-[11px]">{d.selectedProviderId}/{d.selectedModelId || '—'}</td>
                      <td className="px-3 text-[11px] text-slate-600 dark:text-slate-400 truncate max-w-[360px]">{d.reason}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{d.failoverCount} / {d.totalMs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* 4. ADMIN-ONLY CREDITS CENTER */}
      {section === 'credits' && (
        <div className="space-y-4">
          <div className="border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
            {isZh
              ? '仅管理员后台可见：ONE Credits 为内部计量与预算审计单位，与上游服务商免费额度严格分离；普通用户前台不展示 Credits 概念。'
              : 'Admin-only view: ONE Credits are internal accounting units strictly separated from upstream provider quotas and hidden from user-facing UI.'}
          </div>

          {creditsOverview && (
            <div className="grid grid-cols-2 md:grid-cols-4 border border-slate-200 dark:border-slate-800 divide-x divide-y md:divide-y-0 divide-slate-200 dark:divide-slate-800">
              <div className="p-3.5">
                <div className="text-[11px] text-slate-500">{isZh ? '内部账户 / 余额合计' : 'Accounts / Total Balance'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtNum(creditsOverview.totals.accounts)} · {fmtNum(creditsOverview.totals.totalBalanceCredits)}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-500">{isZh ? '累计消耗 / 冲正 Credits' : 'Spent / Refunded Credits'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtNum(creditsOverview.totals.totalCreditsSpent)} / {fmtNum(creditsOverview.totals.totalCreditsRefunded)}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-500">{isZh ? '上游 Input / Output Token' : 'Upstream In / Out Tokens'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtNum(creditsOverview.totals.totalInputTokens)} / {fmtNum(creditsOverview.totals.totalOutputTokens)}</div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-500">{isZh ? '规则版本 · 缓存 Token' : 'Policy · Cached Tokens'}</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{creditsOverview.policy.policyVersion} · {fmtNum(creditsOverview.totals.totalCachedTokens)}</div>
              </div>
            </div>
          )}

          <div className="border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center gap-2 text-xs">
            <input
              value={adjustUserId}
              onChange={(e) => setAdjustUserId(e.target.value)}
              placeholder={isZh ? '用户 ID' : 'User ID'}
              className="border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs w-44"
            />
            <input
              type="number"
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
              className="border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs font-mono tabular-nums w-28"
            />
            <input
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              placeholder={isZh ? '审计备注' : 'Audit note'}
              className="border border-slate-300 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs flex-1 min-w-[160px]"
            />
            <button
              type="button"
              onClick={() => setConfirmAction({
                label: `${adjustUserId} (${adjustDelta} credits)`,
                run: submitCreditAdjust,
              })}
              className="bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              {isZh ? '原子调整' : 'Apply Adjustment'}
            </button>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <div className="border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium">
              {isZh ? '近期原子交易流水' : 'Atomic Credit Ledger Transactions'}
            </div>
            {!creditTxs.length ? (
              <div className="px-3 py-6 text-xs text-slate-500">{isZh ? '尚无内部 Credits 交易记录。' : 'No credit ledger transactions recorded yet.'}</div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                    <th className="px-3 py-2 font-normal">{isZh ? '交易 ID' : 'TX ID'}</th>
                    <th className="px-3 py-2 font-normal">{isZh ? '用户 · 类型' : 'User · Type'}</th>
                    <th className="px-3 py-2 font-normal text-right">{isZh ? 'Credits 变动' : 'Delta'}</th>
                    <th className="px-3 py-2 font-normal text-right">{isZh ? '余额' : 'Balance'}</th>
                    <th className="px-3 py-2 font-normal text-right">{isZh ? 'Token (in/out/cache)' : 'Tokens'}</th>
                    <th className="px-3 py-2 font-normal text-right">{isZh ? '操作' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-900 font-mono text-[11px] tabular-nums">
                  {creditTxs.map((tx) => (
                    <tr key={tx.txId} className="h-9">
                      <td className="px-3">{tx.txId}</td>
                      <td className="px-3">{tx.userId} · {tx.txType} · {tx.status}</td>
                      <td className={`px-3 text-right ${tx.creditsDelta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>{tx.creditsDelta}</td>
                      <td className="px-3 text-right">{tx.balanceAfter}</td>
                      <td className="px-3 text-right">{tx.inputTokens}/{tx.outputTokens}/{tx.cachedTokens}</td>
                      <td className="px-3 text-right">
                        {tx.txType === 'charge' && tx.status === 'settled' ? (
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ label: `Refund ${tx.txId}`, run: () => refundTx(tx.txId) })}
                            className="border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[11px] cursor-pointer"
                          >
                            {isZh ? '冲正' : 'Refund'}
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* 5. CAPABILITY PIPELINE TRACES */}
      {section === 'traces' && (
        <div className="space-y-3">
          {!traces.length ? (
            <div className="border border-slate-200 dark:border-slate-800 px-4 py-8 text-xs text-slate-500">
              {isZh ? '尚无能力加工流水线执行轨迹。' : 'No capability pipeline traces recorded yet.'}
            </div>
          ) : (
            traces.map((tr) => (
              <div key={tr.traceId} className="border border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2 text-xs">
                  <div className="font-mono">
                    {tr.traceId} · {tr.taskType} · <span className={statusTone(tr.overallStatus)}>{tr.overallStatus}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {isZh ? '并发' : 'Conc'} {tr.concurrencyUsed}/{tr.maxConcurrencyAllowed} · FO {tr.fallbackCount} · {tr.totalMs}ms
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-slate-100 dark:divide-slate-900">
                  {(tr.stages || []).map((st: any) => (
                    <div key={st.stage} className="p-2 text-[11px]">
                      <div className="font-medium truncate">{isZh ? st.labelZh : st.labelEn}</div>
                      <div className={`font-mono ${statusTone(st.status)}`}>{st.status}</div>
                      <div className="font-mono text-slate-500 tabular-nums">{st.durationMs}ms</div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 6. OFFLINE MOCK CASSETTE EVALS */}
      {section === 'evals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 dark:border-slate-800 p-3 text-xs">
            <div>
              <div className="font-medium">{isZh ? '零成本离线 Mock Cassette 回归评测' : 'Zero-Burn Offline Mock Cassette Evaluation'}</div>
              <div className="text-[11px] text-slate-500">
                {isZh ? '重点覆盖：代码安全修复 · 复杂推理 · 阿语与中阿互译 · 防注入检索 · 429 容错不重放副作用' : 'Covers coding, reasoning, Arabic/Zh-Ar translation, prompt-injection defense, and 429 safe failover'}
              </div>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void runOfflineEval()}
              className="inline-flex items-center gap-1.5 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {isZh ? '运行离线评测 (0 费用)' : 'Run Offline Eval ($0)'}
            </button>
          </div>

          {!latestEval ? (
            <div className="border border-slate-200 dark:border-slate-800 px-4 py-8 text-xs text-slate-500">
              {isZh ? '尚未运行离线评测，请点击右上角按钮执行。真机模型评测当前标记为“待评测”。' : 'No offline eval run yet. Live model evaluation is marked pending_live_eval.'}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 border border-slate-200 dark:border-slate-800 divide-x divide-y md:divide-y-0 divide-slate-200 dark:divide-slate-800 text-xs">
                <div className="p-3">
                  <div className="text-[11px] text-slate-500">{isZh ? '单模型 vs 加工流水线通过率' : 'Baseline vs Pipeline Pass'}</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtPct(latestEval.baseline.successRate)} → {fmtPct(latestEval.pipeline.successRate)}</div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-slate-500">{isZh ? '事实有据率 / 工具成功率' : 'Groundedness / Tool Success'}</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtPct(latestEval.pipeline.groundednessRate)} / {fmtPct(latestEval.pipeline.toolSuccessRate)}</div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-slate-500">{isZh ? '恢复率 / P95 延迟' : 'Recovery / P95 ms'}</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{fmtPct(latestEval.pipeline.recoveryRate)} · {latestEval.pipeline.p95Ms}ms</div>
                </div>
                <div className="p-3">
                  <div className="text-[11px] text-slate-500">{isZh ? '付费调用 / 真机评测' : 'Paid Calls / Live Status'}</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums">{latestEval.pipeline.paidCalls} · {latestEval.liveEvalStatus}</div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] text-slate-500">
                      <th className="px-3 py-2 font-normal">{isZh ? '能力维度' : 'Category'}</th>
                      <th className="px-3 py-2 font-normal text-right">{isZh ? '单模型基线' : 'Baseline'}</th>
                      <th className="px-3 py-2 font-normal text-right">{isZh ? '加工流水线' : 'Pipeline'}</th>
                      <th className="px-3 py-2 font-normal text-right">{isZh ? '平均 Token' : 'Avg Tokens'}</th>
                      <th className="px-3 py-2 font-normal text-right">{isZh ? '平均耗时 (ms)' : 'Avg ms'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-900 font-mono tabular-nums">
                    {(latestEval.categories || []).map((cat: any) => (
                      <tr key={cat.category} className="h-9">
                        <td className="px-3 font-sans">{isZh ? cat.labelZh : cat.labelEn} ({cat.passed}/{cat.total})</td>
                        <td className="px-3 text-right text-slate-500">{fmtPct(cat.baselineScore)}</td>
                        <td className="px-3 text-right text-emerald-700 dark:text-emerald-400 font-medium">{fmtPct(cat.pipelineScore)}</td>
                        <td className="px-3 text-right">{fmtNum(cat.avgTokens)}</td>
                        <td className="px-3 text-right">{fmtNum(cat.avgMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. SYSTEM CONTROLS */}
      {section === 'controls' && controls && (
        <div className="border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
          {[
            { key: 'strictCapabilityFallback', labelZh: '严格备用能力兼容性校验', labelEn: 'Strict capability match on failover', descZh: '需要工具/视觉/长上下文的任务绝不回退到不兼容模型', val: controls.strictCapabilityFallback },
            { key: 'maintenanceMode', labelZh: '维护模式', labelEn: 'Maintenance mode', descZh: '高风险开关，开启后暂停非管理流量', val: controls.maintenanceMode },
            { key: 'liveEvalEnabled', labelZh: '允许受限真机评测', labelEn: 'Enable capped live provider evals', descZh: '默认关闭；关闭时 CI 与控制台仅跑零成本离线磁带', val: controls.liveEvalEnabled },
            { key: 'allowPaidOverflowGlobal', labelZh: '全局允许付费溢流', labelEn: 'Allow global paid overflow', descZh: '默认关闭，严守免费资源边界', val: controls.allowPaidOverflowGlobal },
          ].map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-4 p-3.5">
              <div>
                <div className="font-medium">{isZh ? row.labelZh : row.labelEn}</div>
                <div className="text-[11px] text-slate-500">{row.descZh}</div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction({
                  label: `${row.key} = ${!row.val}`,
                  run: () => applyControlUpdate({ [row.key]: !row.val }),
                })}
                className={`min-w-[84px] border px-3 py-1.5 font-mono text-[11px] cursor-pointer ${
                  row.val
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {row.val ? 'ON' : 'OFF'}
              </button>
            </div>
          ))}
          <div className="flex items-center justify-between gap-4 p-3.5 font-mono text-[11px] text-slate-500">
            <span>{isZh ? `专家并发上限 ≤ ${controls.maxConcurrentExperts} · 真机评测日上限 ${controls.liveEvalDailyCap}` : `Max experts <= ${controls.maxConcurrentExperts} · Live eval daily cap ${controls.liveEvalDailyCap}`}</span>
            <span>{controls.updatedBy} · {String(controls.updatedAt || '').slice(0, 19)}</span>
          </div>
        </div>
      )}
    </div>
  );
};

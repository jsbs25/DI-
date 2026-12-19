/**
 * ONE CORE — Hidden Governance Panel (001 & 002 / Admin Only)
 *
 * Design Constitution:
 * - Invisible to normal users (embedded strictly inside OneAiAdminConsole).
 * - Quiet Intelligence + Swiss precision industrial typography (`tabular-nums`, zero static pills,
 *   single-elevation 1px hairline borders, 100% real SQLite runtime telemetry — never fabricated).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Pause, Play, Plus, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, Zap } from 'lucide-react';

interface OneCoreGovernancePanelProps {
  isZh: boolean;
}

type SubView = 'overview' | 'pool' | 'leaderboards' | 'benchmarks' | 'council' | 'evolution';

const TIER_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  A: { zh: 'A级 · 正式', en: 'Tier A · Prod', cls: 'text-emerald-700 dark:text-emerald-400' },
  B: { zh: 'B级 · 观察', en: 'Tier B · Probation', cls: 'text-amber-700 dark:text-amber-400' },
  C: { zh: 'C级 · 隔离', en: 'Tier C · Isolated', cls: 'text-rose-700 dark:text-rose-400' },
};

export const OneCoreGovernancePanel: React.FC<OneCoreGovernancePanelProps> = ({ isZh }) => {
  const [view, setView] = useState<SubView>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState<any | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [runningEvolution, setRunningEvolution] = useState(false);
  const [exportingLora, setExportingLora] = useState(false);
  const [togglingScheduler, setTogglingScheduler] = useState(false);

  // Register external model form (backend-only encrypted storage)
  const [showRegister, setShowRegister] = useState(false);
  const [regName, setRegName] = useState('');
  const [regProvider, setRegProvider] = useState('');
  const [regAdapter, setRegAdapter] = useState('openai_compatible');
  const [regModel, setRegModel] = useState('');
  const [regBaseUrl, setRegBaseUrl] = useState('');
  const [regIsOpenWeight, setRegIsOpenWeight] = useState(true);
  const [registering, setRegistering] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/one-core/overview', { credentials: 'include' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setData(json);
    } catch (err: any) {
      setError(err?.message || (isZh ? '无法加载 ONE CORE 实时状态' : 'Failed to load ONE CORE status'));
    } finally {
      setLoading(false);
    }
  }, [isZh]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleBenchmark = async (modelId: string) => {
    setBusyModelId(modelId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/one-core/benchmarks/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId, applyRecommendedTier: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const r = json.report;
      setNotice(
        isZh
          ? `考核完成（${r.modelId}）：综合 ${r.overallScore}/100 · 通过 ${r.casesPassed}/${r.casesTotal} · 评级 ${r.recommendedTier}`
          : `Benchmark complete (${r.modelId}): ${r.overallScore}/100 · ${r.casesPassed}/${r.casesTotal} passed · Tier ${r.recommendedTier}`,
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Benchmark failed');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleTierChange = async (modelId: string, tier: 'A' | 'B' | 'C') => {
    setBusyModelId(modelId);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch(`/api/one-core/models/${encodeURIComponent(modelId)}/tier`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, reason: `Governor adjusted tier to ${tier}` }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setNotice(isZh ? `已将 ${modelId} 调整为 ${tier} 级。` : `Updated ${modelId} to Tier ${tier}.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Tier update failed');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleToggleEnabled = async (modelId: string, enabled: boolean) => {
    setBusyModelId(modelId);
    setNotice(null);
    try {
      const res = await fetch(`/api/one-core/models/${encodeURIComponent(modelId)}/enabled`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Toggle failed');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRunEvolution = async () => {
    setRunningEvolution(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/one-core/evolution/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setNotice(
        json.result?.changed
          ? isZh
            ? `自主进化已生效：策略 v${json.result.policy.version}（${json.result.policy.summary}）`
            : `Autonomous evolution applied: Policy v${json.result.policy.version}`
          : isZh
            ? '自主进化巡检完成：当前策略已是最优，无需变更。'
            : 'Evolution scan complete: active routing policy already nominal.',
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Evolution run failed');
    } finally {
      setRunningEvolution(false);
    }
  };

  const handleRollback = async (version: number) => {
    setRunningEvolution(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/one-core/evolution/rollback', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setNotice(isZh ? `已回滚至策略版本 v${version}。` : `Rolled back to Policy v${version}.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Rollback failed');
    } finally {
      setRunningEvolution(false);
    }
  };

  const handleToggleScheduler = async (enabled: boolean) => {
    setTogglingScheduler(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/one-core/scheduler/toggle', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setNotice(
        enabled
          ? isZh
            ? '后台配额感知自动巡检调度器已启动。'
            : 'Background quota-aware scheduler resumed.'
          : isZh
            ? '后台自动巡检调度器已暂停。'
            : 'Background scheduler paused.',
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Scheduler toggle failed');
    } finally {
      setTogglingScheduler(false);
    }
  };

  const handleExportLora = async () => {
    setExportingLora(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/one-core/lora/export', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const m = json.manifest;
      setNotice(
        isZh
          ? `已导出脱敏开放权重微调包（${m.exportId}）：SFT ${m.sftCount} 条 · DPO ${m.dpoCount} 条 · 脱敏 ${m.scrubbedPatternsCount} 处`
          : `Exported scrubbed open-weight bundle (${m.exportId}): SFT ${m.sftCount} · DPO ${m.dpoCount} · redacted ${m.scrubbedPatternsCount}`,
      );
    } catch (err: any) {
      setError(err?.message || 'LoRA export failed');
    } finally {
      setExportingLora(false);
    }
  };

  const handleRegisterModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regName.trim() || !regProvider.trim() || !regModel.trim()) return;
    setRegistering(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/one-core/models', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: regName.trim(),
          provider: regProvider.trim(),
          adapterType: regAdapter,
          upstreamModel: regModel.trim(),
          baseUrl: regBaseUrl.trim() || undefined,
          isFree: true,
          isOpenWeight: regIsOpenWeight,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setRegName('');
      setRegProvider('');
      setRegModel('');
      setRegBaseUrl('');
      setShowRegister(false);
      setNotice(
        isZh
          ? `模型已注册进入 B 级观察池（${json.model.id}），请运行真实考核以参与 A 级竞争。`
          : `Model registered into Tier B probation (${json.model.id}). Run benchmark to qualify for Tier A.`,
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Registration failed');
    } finally {
      setRegistering(false);
    }
  };

  const summary = data?.summary;
  const models: any[] = Array.isArray(data?.models) ? data.models : [];
  const domains: string[] = Array.isArray(data?.domains) ? data.domains : [];
  const domainLabels: Record<string, { zh: string; en: string }> = data?.domainLabels || {};

  return (
    <div className="space-y-6 p-5 text-[var(--qi-ink,#1C1B19)] dark:text-slate-100">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 pb-4 dark:border-neutral-800">
        <div>
          <h3 className="text-base font-semibold tracking-tight">
            {isZh ? 'ONE CORE · 统一智能控制引擎' : 'ONE CORE · Universal Intelligence Control Engine'}
          </h3>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {isZh
              ? '仅 001 / 002 可见 · 后台静默赋能全站 · 零新增成本 · 100% 真实运行账本'
              : '001 & 002 Governance Only · Silent Background Runtime · Zero-Cost Policy · Live Telemetry'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunEvolution()}
            disabled={runningEvolution}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <Zap className="h-3.5 w-3.5" />
            {isZh ? '触发进化巡检' : 'Run Evolution'}
          </button>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isZh ? '刷新' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1 border-b border-neutral-200 pb-2 text-xs dark:border-neutral-800">
        {(
          [
            ['overview', isZh ? '运行总览' : 'Overview'],
            ['pool', isZh ? '模型池与分级' : 'Model Pool'],
            ['leaderboards', isZh ? '七大领域榜' : '7-Domain Ranks'],
            ['benchmarks', isZh ? '智能考核证据' : 'Benchmarks'],
            ['council', isZh ? '评审委员会' : 'Council'],
            ['evolution', isZh ? '自主进化与回滚' : 'Evolution'],
          ] as Array<[SubView, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setView(id)}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors cursor-pointer ${
              view === id
                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-300/60 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-300/60 bg-rose-50/70 px-3.5 py-2 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-12 text-center text-xs text-neutral-500">
          {isZh ? '正在读取 ONE CORE SQLite 实时账本…' : 'Loading live ONE CORE ledger…'}
        </div>
      ) : null}

      {/* VIEW 1: OVERVIEW */}
      {data && view === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <div className="text-xs text-neutral-500">{isZh ? '接入模型总数' : 'Registered Models'}</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">{summary?.totalModels ?? 0}</div>
              <div className="mt-1 text-[11px] text-neutral-500 font-mono tabular-nums">
                A:{summary?.tierACount ?? 0} · B:{summary?.tierBCount ?? 0} · C:{summary?.tierCCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <div className="text-xs text-neutral-500">{isZh ? '今日真实请求' : 'Requests Today'}</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">{summary?.todayCalls ?? 0}</div>
              <div className="mt-1 text-[11px] text-neutral-500 font-mono tabular-nums">
                {(summary?.todayTokens ?? 0).toLocaleString()} tokens
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <div className="text-xs text-neutral-500">{isZh ? '评审委员会记录' : 'Council Reviews'}</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">{data.councilRuns?.length ?? 0}</div>
              <div className="mt-1 text-[11px] text-neutral-500">
                {isZh ? '编程 / 研究 / 推理默认开启' : 'Default on Code · Research · Reason'}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <div className="text-xs text-neutral-500">{isZh ? '当前演进策略' : 'Active Policy'}</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">v{summary?.activePolicyVersion ?? 1}</div>
              <div className="mt-1 text-[11px] text-neutral-500">
                {isZh ? '自动生效 · 可随时回滚' : 'Auto-applied · Revertible'}
              </div>
            </div>
          </div>

          {/* Live Request Stream */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">
              {isZh ? '实时请求流（最新 15 条）' : 'Live Request Stream (Latest 15)'}
            </h4>
            {!data.recentTraces?.length ? (
              <div className="rounded-lg border border-neutral-200 p-6 text-center text-xs text-neutral-500 dark:border-neutral-800">
                {isZh ? '暂无经过 ONE CORE 的实时请求记录。' : 'No live requests recorded yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50">
                    <tr>
                      <th className="px-3 py-2 font-medium">{isZh ? '时间' : 'Time'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '领域' : 'Domain'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '模型' : 'Model'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '状态' : 'Result'}</th>
                      <th className="px-3 py-2 text-right font-medium">TTFT</th>
                      <th className="px-3 py-2 text-right font-medium">{isZh ? '总耗时' : 'Total'}</th>
                      <th className="px-3 py-2 text-right font-medium">Tokens</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {data.recentTraces.slice(0, 15).map((tr: any) => (
                      <tr key={tr.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40">
                        <td className="px-3 py-2 font-mono tabular-nums text-neutral-500">
                          {String(tr.createdAt).slice(11, 19)}
                        </td>
                        <td className="px-3 py-2">
                          {domainLabels[tr.domain]?.[isZh ? 'zh' : 'en'] || tr.domain}
                          {tr.councilUsed ? <span className="ml-1.5 text-neutral-500">· Council</span> : null}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">{tr.selectedModelId}</td>
                        <td className={`px-3 py-2 font-medium ${tr.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                          {tr.ok ? (isZh ? '成功' : 'OK') : tr.errorCode || 'ERR'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{Math.round(tr.ttftMs)}ms</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{Math.round(tr.totalMs)}ms</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {tr.tokensIn + tr.tokensOut}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: MODEL POOL */}
      {data && view === 'pool' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-xs text-neutral-500">
              {isZh
                ? '新模型默认进入 B 级观察池；被隔离至 C 级的模型保留完整历史并可重新考核竞争。'
                : 'New models enter Tier B probation; isolated Tier C models retain full history and can re-compete via benchmark.'}
            </div>
            <button
              type="button"
              onClick={() => setShowRegister((v) => !v)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {isZh ? '注册模型' : 'Register Model'}
            </button>
          </div>

          {showRegister && (
            <form
              onSubmit={handleRegisterModel}
              className="grid grid-cols-1 gap-3 rounded-lg border border-neutral-200 p-4 sm:grid-cols-2 dark:border-neutral-800"
            >
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder={isZh ? '显示名称（如 Local Qwen 2.5）' : 'Display name'}
                required
                className="rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-xs outline-none dark:border-neutral-700"
              />
              <input
                value={regProvider}
                onChange={(e) => setRegProvider(e.target.value)}
                placeholder={isZh ? '提供商（如 Ollama / OpenRouter）' : 'Provider'}
                required
                className="rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-xs outline-none dark:border-neutral-700"
              />
              <select
                value={regAdapter}
                onChange={(e) => setRegAdapter(e.target.value)}
                className="rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-xs outline-none dark:border-neutral-700"
              >
                <option value="local_ollama">local_ollama (127.0.0.1)</option>
                <option value="local_llamacpp">local_llamacpp (127.0.0.1)</option>
                <option value="openai_compatible">openai_compatible (HTTPS)</option>
                <option value="gemini">gemini (Free Tier)</option>
              </select>
              <input
                value={regModel}
                onChange={(e) => setRegModel(e.target.value)}
                placeholder={isZh ? '上游模型标识（如 qwen2.5:7b）' : 'Upstream model ID'}
                required
                className="rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-xs outline-none dark:border-neutral-700"
              />
              <input
                value={regBaseUrl}
                onChange={(e) => setRegBaseUrl(e.target.value)}
                placeholder={isZh ? '端点 Base URL（可选，如 http://127.0.0.1:11434/v1）' : 'Base URL (optional)'}
                className="rounded-md border border-neutral-300 bg-transparent px-3 py-1.5 text-xs outline-none sm:col-span-2 dark:border-neutral-700"
              />
              <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={regIsOpenWeight}
                  onChange={(e) => setRegIsOpenWeight(e.target.checked)}
                />
                {isZh ? '开放权重模型（支持 LoRA/QLoRA 研究）' : 'Open-weight model'}
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRegister(false)}
                  className="rounded-md px-3 py-1.5 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={registering}
                  className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 cursor-pointer"
                >
                  {registering ? (isZh ? '提交中…' : 'Saving…') : isZh ? '注册至观察池' : 'Register'}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50">
                <tr>
                  <th className="px-3 py-2 font-medium">{isZh ? '模型与适配器' : 'Model'}</th>
                  <th className="px-3 py-2 font-medium">{isZh ? '分级' : 'Tier'}</th>
                  <th className="px-3 py-2 font-medium">{isZh ? '状态' : 'Status'}</th>
                  <th className="px-3 py-2 text-right font-medium">{isZh ? '调用 / 错误' : 'Calls / Err'}</th>
                  <th className="px-3 py-2 text-right font-medium">TTFT</th>
                  <th className="px-3 py-2 text-right font-medium">{isZh ? '治理操作' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {models.map((m) => {
                  const tMeta = TIER_LABEL[m.tier] || TIER_LABEL.B;
                  const busy = busyModelId === m.id;
                  return (
                    <tr key={m.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40">
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{m.displayName}</div>
                        <div className="text-[11px] text-neutral-500 font-mono">
                          {m.id} · {m.provider} · {m.adapterType} · v{m.version}
                        </div>
                      </td>
                      <td className={`px-3 py-2.5 font-medium whitespace-nowrap ${tMeta.cls}`}>
                        {isZh ? tMeta.zh : tMeta.en}
                      </td>
                      <td className="px-3 py-2.5 text-neutral-600 dark:text-neutral-300">
                        {m.enabled ? m.lastStatus : isZh ? '已停用' : 'disabled'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {m.totalCalls} / {m.totalErrors}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {m.avgTtftMs > 0 ? `${Math.round(m.avgTtftMs)}ms` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleBenchmark(m.id)}
                            className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[11px] hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
                          >
                            <Play className="h-3 w-3" />
                            {isZh ? '考核' : 'Test'}
                          </button>
                          {m.tier !== 'C' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTierChange(m.id, 'C')}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/30 cursor-pointer"
                            >
                              <ShieldAlert className="h-3 w-3" />
                              {isZh ? '隔离' : 'Isolate'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTierChange(m.id, 'B')}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 px-2 py-1 text-[11px] text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/30 cursor-pointer"
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {isZh ? '回观察池' : 'Restore B'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleEnabled(m.id, !m.enabled)}
                            className="rounded border border-neutral-300 px-2 py-1 text-[11px] text-neutral-600 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800 cursor-pointer"
                          >
                            {m.enabled ? (isZh ? '停用' : 'Disable') : isZh ? '启用' : 'Enable'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 3: 7-DOMAIN LEADERBOARDS */}
      {data && view === 'leaderboards' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {domains.map((dom) => {
            const rows: any[] = data.leaderboards?.[dom] || [];
            const champ = data.champions?.[dom];
            return (
              <div key={dom} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <div className="flex items-baseline justify-between border-b border-neutral-200 pb-2 dark:border-neutral-800">
                  <div className="text-xs font-semibold">{domainLabels[dom]?.[isZh ? 'zh' : 'en'] || dom}</div>
                  <div className="text-[11px] text-neutral-500">
                    {champ
                      ? `${isZh ? '冠军' : 'Champion'}: ${champ.displayName} (${champ.score})`
                      : isZh
                        ? '尚未产生考核冠军'
                        : 'No verified champion yet'}
                  </div>
                </div>
                {rows.length === 0 ? (
                  <div className="py-4 text-xs text-neutral-500">
                    {isZh ? '尚无真实考核成绩，请先在模型池运行考核。' : 'No verified benchmark records yet.'}
                  </div>
                ) : (
                  <div className="mt-2 divide-y divide-neutral-200 text-xs dark:divide-neutral-800">
                    {rows.slice(0, 5).map((r) => (
                      <div key={r.modelId} className="flex items-center justify-between py-1.5">
                        <div className="min-w-0 truncate">
                          <span className="mr-2 font-mono text-neutral-400">#{r.rank}</span>
                          <span className="font-medium">{r.displayName}</span>
                          <span className="ml-1.5 text-[11px] text-neutral-500">· Tier {r.tier}</span>
                        </div>
                        <div className="ml-3 shrink-0 font-mono tabular-nums">
                          {r.score} <span className="text-[11px] text-neutral-400">({Math.round(r.avgTtftMs)}ms)</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW 4: BENCHMARK EVIDENCE */}
      {data && view === 'benchmarks' && (
        <div className="space-y-3">
          {!data.benchmarks?.length ? (
            <div className="rounded-lg border border-neutral-200 p-8 text-center text-xs text-neutral-500 dark:border-neutral-800">
              {isZh
                ? '尚无考核记录。请在“模型池与分级”中对任意模型点击“考核”生成可追溯六维评测证据。'
                : 'No benchmark runs yet. Run a benchmark from Model Pool to collect verifiable 6-dimension evidence.'}
            </div>
          ) : (
            data.benchmarks.map((rep: any) => (
              <div key={rep.runId} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2 text-xs dark:border-neutral-800">
                  <div>
                    <span className="font-semibold font-mono">{rep.modelId}</span>
                    <span className="mx-2 text-neutral-400">·</span>
                    <span className="text-neutral-500 font-mono">{rep.runId}</span>
                  </div>
                  <div className="font-mono tabular-nums">
                    {rep.overallScore}/100 · {rep.casesPassed}/{rep.casesTotal} · Tier {rep.recommendedTier} ·{' '}
                    {Math.round(rep.avgTtftMs)}ms
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-neutral-600 dark:text-neutral-300 font-mono tabular-nums">
                  {Object.entries(rep.dimensionScores || {}).map(([dim, sc]) => (
                    <span key={dim}>
                      {dim}: {String(sc)}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* VIEW 5: COUNCIL */}
      {data && view === 'council' && (
        <div className="space-y-3">
          <div className="text-xs text-neutral-500">
            {isZh
              ? '已按策略默认在编程、研究与推理任务启用双模型交叉审核；普通日常对话走单模型极速通道以保护免费额度。'
              : 'Dual-model cross-review is enabled by default for coding, research, and reasoning; simple chat uses single-model fast lane.'}
          </div>
          {!data.councilRuns?.length ? (
            <div className="rounded-lg border border-neutral-200 p-8 text-center text-xs text-neutral-500 dark:border-neutral-800">
              {isZh ? '暂无多模型交叉审核记录。' : 'No council cross-review runs recorded yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50">
                  <tr>
                    <th className="px-3 py-2 font-medium">{isZh ? '时间' : 'Time'}</th>
                    <th className="px-3 py-2 font-medium">{isZh ? '领域' : 'Domain'}</th>
                    <th className="px-3 py-2 font-medium">{isZh ? '主模型 → 审核模型' : 'Primary → Reviewer'}</th>
                    <th className="px-3 py-2 font-medium">{isZh ? '结论' : 'Verdict'}</th>
                    <th className="px-3 py-2 text-right font-medium">{isZh ? '额外耗时' : 'Extra ms'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {data.councilRuns.map((c: any) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2 font-mono tabular-nums text-neutral-500">{String(c.createdAt).slice(11, 19)}</td>
                      <td className="px-3 py-2">{domainLabels[c.domain]?.[isZh ? 'zh' : 'en'] || c.domain}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {c.primaryModelId} → {c.reviewerModelId}
                      </td>
                      <td className="px-3 py-2">
                        {c.revised
                          ? isZh
                            ? `已修订 (${c.severity})`
                            : `Revised (${c.severity})`
                          : isZh
                            ? '核验通过'
                            : 'Approved'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{Math.round(c.extraLatencyMs)}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* VIEW 6: EVOLUTION & ROLLBACK */}
      {data && view === 'evolution' && (
        <div className="space-y-4">
          {data.scheduler && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 p-4 text-xs dark:border-neutral-800">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {isZh ? '后台配额感知自动考核与进化调度器' : 'Quota-Aware Background Scheduler'}
                </div>
                <div className="mt-1 text-neutral-500">
                  {data.scheduler.lastNote}
                </div>
                <div className="mt-1.5 font-mono tabular-nums text-[11px] text-neutral-600 dark:text-neutral-300">
                  {data.scheduler.enabled ? (isZh ? '运行中' : 'Active') : isZh ? '已暂停' : 'Paused'} ·{' '}
                  {isZh ? '进化巡检' : 'Evo ticks'}: {data.scheduler.totalEvolutionTicks} ·{' '}
                  {isZh ? '自动复测' : 'Probes'}: {data.scheduler.totalProbeTicks} ·{' '}
                  {isZh ? '配额跳过' : 'Quota skips'}: {data.scheduler.skippedForQuotaCount}
                </div>
              </div>
              <button
                type="button"
                disabled={togglingScheduler}
                onClick={() => void handleToggleScheduler(!data.scheduler.enabled)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
              >
                {data.scheduler.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {data.scheduler.enabled ? (isZh ? '暂停调度' : 'Pause') : isZh ? '启动调度' : 'Resume'}
              </button>
            </div>
          )}

          {data.openWeightDistillation && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 p-4 text-xs dark:border-neutral-800">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{isZh ? '开放权重 LoRA / QLoRA 语料状态与导出' : 'Open-Weight LoRA / QLoRA Readiness & Export'}</div>
                <div className="mt-1 text-neutral-500">{data.openWeightDistillation.note}</div>
                <div className="mt-2 font-mono tabular-nums text-[11px] text-neutral-600 dark:text-neutral-300">
                  Open-weight models: {data.openWeightDistillation.openWeightModelsRegistered} · SFT:{' '}
                  {data.openWeightDistillation.distilledSftSamples} · DPO: {data.openWeightDistillation.distilledDpoSamples}
                </div>
              </div>
              <button
                type="button"
                disabled={exportingLora}
                onClick={() => void handleExportLora()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                {exportingLora ? (isZh ? '脱敏导出中…' : 'Exporting…') : isZh ? '导出开放权重微调包' : 'Export LoRA Bundle'}
              </button>
            </div>
          )}

          <div className="space-y-2">
            {(data.policies || []).map((p: any) => (
              <div
                key={p.version}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 p-3.5 text-xs dark:border-neutral-800"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">v{p.version}</span>
                    <span className={p.active ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-neutral-500'}>
                      {p.active ? (isZh ? '当前生效' : 'Active') : isZh ? '历史版本' : 'Archived'}
                    </span>
                    <span className="text-neutral-400">·</span>
                    <span className="truncate font-medium">{p.summary}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-neutral-500">{p.triggerEvidence}</div>
                </div>
                {!p.active && (
                  <button
                    type="button"
                    disabled={runningEvolution}
                    onClick={() => void handleRollback(p.version)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-neutral-300 px-2.5 py-1 text-[11px] hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {isZh ? '回滚到此版本' : 'Rollback'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

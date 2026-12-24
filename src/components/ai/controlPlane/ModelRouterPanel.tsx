import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  ZapOff,
} from 'lucide-react';

export interface SovereignModelItem {
  modelId: string;
  provider: string;
  upstreamModelId: string;
  family: string;
  tier: 'lightweight' | 'balanced' | 'strong' | 'local';
  capabilities: {
    reasoning: boolean;
    coding: boolean;
    research: boolean;
    tools: boolean;
    structuredOutput: boolean;
    multilingual: boolean;
  };
  contextLength: number;
  modalities: string[];
  avgLatencyMs: number;
  qualityScore: number;
  availability: 'healthy' | 'degraded' | 'cooldown' | 'offline';
  cooldownUntil: number;
  costPer1mTokensUsd: number;
  license: string;
  localCapable: boolean;
  safetyConstraints: { zdrSupported: boolean; noTraining: boolean };
}

interface RoutingDecision {
  primary: SovereignModelItem;
  fallbacks: SovereignModelItem[];
  independentVerifier: SovereignModelItem | null;
  rationale: string;
}

interface ModelRouterPanelProps {
  apiFetch: (path: string, init?: RequestInit) => Promise<any>;
  flash: (kind: 'ok' | 'err', text: string) => void;
  onRefreshOverview: () => void;
}

const CAPABILITY_OPTIONS: Array<{ key: keyof SovereignModelItem['capabilities']; label: string }> = [
  { key: 'reasoning', label: '深度推理' },
  { key: 'coding', label: '代码工程' },
  { key: 'research', label: '研究分析' },
  { key: 'tools', label: '工具调用' },
  { key: 'structuredOutput', label: '结构化输出' },
];

export const ModelRouterPanel: React.FC<ModelRouterPanelProps> = ({
  apiFetch,
  flash,
  onRefreshOverview,
}) => {
  const [models, setModels] = useState<SovereignModelItem[]>([]);
  const [stats, setStats] = useState({ total: 0, healthy: 0, cooldown: 0, offline: 0, freeCount: 0, localCount: 0 });
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<string>('all');

  // Routing Simulator State
  const [complexity, setComplexity] = useState<'simple' | 'standard' | 'complex'>('complex');
  const [selectedCaps, setSelectedCaps] = useState<Array<keyof SovereignModelItem['capabilities']>>([
    'reasoning',
    'tools',
  ]);
  const [estimatedTokens, setEstimatedTokens] = useState(8192);
  const [maxCost, setMaxCost] = useState('0');
  const [requireZdr, setRequireZdr] = useState(false);
  const [preferLocal, setPreferLocal] = useState(false);
  const [decision, setDecision] = useState<RoutingDecision | null>(null);

  // Register Custom Model State
  const [showRegister, setShowRegister] = useState(false);
  const [newModelId, setNewModelId] = useState('');
  const [newProvider, setNewProvider] = useState('ollama_local');
  const [newTier, setNewTier] = useState<'lightweight' | 'balanced' | 'strong' | 'local'>('local');
  const [newContext, setNewContext] = useState(65536);
  const [newCost, setNewCost] = useState('0');
  const [newLatency, setNewLatency] = useState(620);
  const [newQuality, setNewQuality] = useState(86);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch('/api/control-plane/models');
      setModels(data.models || []);
      if (data.stats) setStats(data.stats);
    } catch (err: any) {
      flash('err', err?.message || '加载多模型注册表失败');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, flash]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (tierFilter !== 'all' && m.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        m.modelId.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q)
      );
    });
  }, [models, query, tierFilter]);

  const toggleCap = (cap: keyof SovereignModelItem['capabilities']) => {
    setSelectedCaps((prev) => (prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]));
  };

  const handleSimulateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('route');
    try {
      const res = await apiFetch('/api/control-plane/models/route', {
        method: 'POST',
        body: JSON.stringify({
          complexity,
          requiredCapabilities: selectedCaps,
          estimatedInputTokens: estimatedTokens,
          maxCostPer1mUsd: Number(maxCost || 0),
          requireZdr,
          preferLocal,
        }),
      });
      setDecision(res.decision);
      flash('ok', `已路由至主模型 ${res.decision.primary.modelId}`);
    } catch (err: any) {
      flash('err', err?.message || '模型路由模拟失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleHealthToggle = async (model: SovereignModelItem) => {
    const action = model.availability === 'cooldown' ? 'recover' : 'cooldown';
    setBusyKey(`health:${model.modelId}`);
    try {
      await apiFetch('/api/control-plane/models/health', {
        method: 'POST',
        body: JSON.stringify({ modelId: model.modelId, action, cooldownMs: 60_000 }),
      });
      flash(
        'ok',
        action === 'cooldown'
          ? `已对 ${model.modelId} 触发 60 秒熔断冷却，路由将自动切换降级链`
          : `已恢复 ${model.modelId} 为健康可用状态`,
      );
      await loadModels();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '切换模型健康状态失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncRegistry = async () => {
    setBusyKey('sync');
    try {
      await apiFetch('/api/control-plane/models/sync', { method: 'POST', body: JSON.stringify({}) });
      flash('ok', '已从 ONE AI 数据库同步最新模型配置');
      await loadModels();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '同步模型注册表失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModelId.trim() || !newProvider.trim()) {
      flash('err', '请填写模型 ID 与提供商标识。');
      return;
    }
    setBusyKey('register');
    try {
      await apiFetch('/api/control-plane/models/register', {
        method: 'POST',
        body: JSON.stringify({
          modelId: newModelId.trim(),
          provider: newProvider.trim(),
          tier: newTier,
          contextLength: Number(newContext) || 65536,
          costPer1mTokensUsd: Number(newCost) || 0,
          avgLatencyMs: Number(newLatency) || 600,
          qualityScore: Number(newQuality) || 85,
          localCapable: newTier === 'local',
        }),
      });
      flash('ok', `已注册模型 ${newModelId.trim()}`);
      setNewModelId('');
      setShowRegister(false);
      await loadModels();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '注册模型失败');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">已注册模型池</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{stats.total}</span>
            <span className="text-xs text-slate-500 tabular-nums">{stats.localCount} 支持本地</span>
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">健康可用节点</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.healthy}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">熔断冷却中</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.cooldown}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">零成本免费层模型</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{stats.freeCount}</div>
        </div>
      </div>

      {/* Live Routing Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleSimulateRoute}
          className="lg:col-span-6 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Route className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              多模型实时路由决策模拟器
            </h2>
            <span className="text-[11px] text-slate-500">免费优先 · 独立验证者隔离</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">任务复杂度</label>
              <select
                value={complexity}
                onChange={(e) => setComplexity(e.target.value as 'simple' | 'standard' | 'complex')}
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              >
                <option value="simple">简单（轻量高速）</option>
                <option value="standard">标准（均衡路由）</option>
                <option value="complex">复杂（强推理优先）</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">预估输入 Token</label>
              <input
                type="number"
                min={512}
                max={1000000}
                value={estimatedTokens}
                onChange={(e) => setEstimatedTokens(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">成本上限 ($/1M)</label>
              <input
                type="number"
                step="0.05"
                min={0}
                value={maxCost}
                onChange={(e) => setMaxCost(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
            </div>
          </div>

          <div>
            <div className="text-[11px] text-slate-500 mb-1.5">必选能力约束</div>
            <div className="flex flex-wrap gap-1.5">
              {CAPABILITY_OPTIONS.map((cap) => {
                const active = selectedCaps.includes(cap.key);
                return (
                  <button
                    key={cap.key}
                    type="button"
                    onClick={() => toggleCap(cap.key)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                        : 'border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                    }`}
                  >
                    {cap.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireZdr}
                  onChange={(e) => setRequireZdr(e.target.checked)}
                />
                要求零数据留存 (ZDR)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferLocal}
                  onChange={(e) => setPreferLocal(e.target.checked)}
                />
                优先本地模型
              </label>
            </div>
            <button
              type="submit"
              disabled={busyKey === 'route'}
              className="px-4 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
            >
              {busyKey === 'route' ? '路由推演中...' : '推演路由方案'}
            </button>
          </div>
        </form>

        {/* Routing Decision Result */}
        <div className="lg:col-span-6 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              路由决策结果与独立校验隔离
            </h3>
            {decision && (
              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                generator !== verifier
              </span>
            )}
          </div>

          {!decision ? (
            <div className="py-8 text-center text-xs text-slate-500">
              在左侧配置任务复杂度与成本预算，点击“推演路由方案”即可查看实时选型与降级链。
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-md bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10">
                  <div className="text-[11px] text-slate-500">主执行模型 (Primary)</div>
                  <div className="mt-1 font-mono font-semibold text-sm truncate">{decision.primary.modelId}</div>
                  <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    {decision.primary.provider} · 延迟 {decision.primary.avgLatencyMs}ms · 质量 {decision.primary.qualityScore} · ${decision.primary.costPer1mTokensUsd}/1M
                  </div>
                </div>
                <div className="p-3 rounded-md bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10">
                  <div className="text-[11px] text-slate-500">独立验证模型 (Independent Judge)</div>
                  <div className="mt-1 font-mono font-semibold text-sm truncate">
                    {decision.independentVerifier ? decision.independentVerifier.modelId : '无可用异构验证者'}
                  </div>
                  {decision.independentVerifier && (
                    <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                      {decision.independentVerifier.provider} · 延迟 {decision.independentVerifier.avgLatencyMs}ms · 质量 {decision.independentVerifier.qualityScore}
                    </div>
                  )}
                </div>
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-medium text-slate-800 dark:text-slate-100">自动降级链：</span>
                {decision.fallbacks.length > 0
                  ? decision.fallbacks.map((f) => `${f.modelId} (${f.avgLatencyMs}ms)`).join(' → ')
                  : '无备选降级节点'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{decision.rationale}</div>
            </div>
          )}
        </div>
      </div>

      {/* Toolbar & Optional Custom Model Form */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-white/5 rounded-lg">
          {[
            { key: 'all', label: '全部层级' },
            { key: 'strong', label: '强推理' },
            { key: 'balanced', label: '均衡' },
            { key: 'lightweight', label: '轻量高速' },
            { key: 'local', label: '本地模型' },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTierFilter(t.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap ${
                tierFilter === t.key
                  ? 'bg-white dark:bg-[#111622] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选模型或提供商"
              className="pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
            />
          </div>
          <button
            type="button"
            disabled={busyKey === 'sync'}
            onClick={() => void handleSyncRegistry()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622] hover:bg-slate-50 dark:hover:bg-white/5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            同步数据库
          </button>
          <button
            type="button"
            onClick={() => setShowRegister((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-medium whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showRegister ? '收起注册' : '注册自定义模型'}
          </button>
        </div>
      </div>

      {showRegister && (
        <form
          onSubmit={handleRegisterModel}
          className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end"
        >
          <div className="lg:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">模型 ID</label>
            <input
              type="text"
              value={newModelId}
              onChange={(e) => setNewModelId(e.target.value)}
              placeholder="local/qwen3-coder-32b"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">提供商</label>
            <input
              type="text"
              value={newProvider}
              onChange={(e) => setNewProvider(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">层级</label>
            <select
              value={newTier}
              onChange={(e) => setNewTier(e.target.value as any)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
            >
              <option value="local">本地 (local)</option>
              <option value="lightweight">轻量</option>
              <option value="balanced">均衡</option>
              <option value="strong">强推理</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">上下文 / 质量</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                value={newContext}
                onChange={(e) => setNewContext(Number(e.target.value))}
                className="w-1/2 px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
              <input
                type="number"
                min={1}
                max={100}
                value={newQuality}
                onChange={(e) => setNewQuality(Number(e.target.value))}
                className="w-1/2 px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">成本($) / 延迟(ms)</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                step="0.05"
                value={newCost}
                onChange={(e) => setNewCost(e.target.value)}
                className="w-1/2 px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
              <input
                type="number"
                value={newLatency}
                onChange={(e) => setNewLatency(Number(e.target.value))}
                className="w-1/2 px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busyKey === 'register'}
            className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap"
          >
            确认注册
          </button>
        </form>
      )}

      {/* High-Density Model Registry Table */}
      <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">正在读取模型路由矩阵...</div>
        ) : filteredModels.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">无匹配的模型档案。</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-white/10 text-[11px] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">模型档案</th>
                <th className="py-2.5 px-3 font-medium">层级 / 能力</th>
                <th className="py-2.5 px-3 font-medium text-right">上下文</th>
                <th className="py-2.5 px-3 font-medium text-right">平均延迟</th>
                <th className="py-2.5 px-3 font-medium text-right">质量分</th>
                <th className="py-2.5 px-3 font-medium text-right">成本 / 1M</th>
                <th className="py-2.5 px-3 font-medium">健康态</th>
                <th className="py-2.5 px-4 font-medium text-right">熔断控制</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {filteredModels.map((m) => {
                const capText = [
                  m.capabilities.reasoning && '推理',
                  m.capabilities.coding && '代码',
                  m.capabilities.research && '研究',
                  m.capabilities.tools && '工具',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const isCooling = m.availability === 'cooldown';
                return (
                  <tr key={m.modelId} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-medium text-slate-900 dark:text-slate-100">{m.modelId}</div>
                      <div className="text-[11px] text-slate-500">
                        {m.provider} · {m.license}
                        {m.safetyConstraints.zdrSupported ? ' · ZDR' : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium">{m.tier}</div>
                      <div className="text-[11px] text-slate-500">{capText || '基础对话'}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Math.round(m.contextLength / 1000)}K
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.avgLatencyMs}ms</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.qualityScore}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {m.costPer1mTokensUsd <= 0 ? '$0.00' : `$${m.costPer1mTokensUsd.toFixed(2)}`}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={
                          m.availability === 'healthy'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : m.availability === 'cooldown'
                              ? 'text-amber-600 dark:text-amber-400 font-medium'
                              : 'text-red-600 dark:text-red-400 font-medium'
                        }
                      >
                        {m.availability === 'healthy'
                          ? '健康'
                          : m.availability === 'cooldown'
                            ? '熔断冷却'
                            : m.availability}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyKey === `health:${m.modelId}`}
                        onClick={() => void handleHealthToggle(m)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium transition ${
                          isCooling
                            ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                            : 'border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
                        }`}
                      >
                        {isCooling ? <Activity className="w-3 h-3" /> : <ZapOff className="w-3 h-3" />}
                        {isCooling ? '恢复健康' : '触发熔断'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

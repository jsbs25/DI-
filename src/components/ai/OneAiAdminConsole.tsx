import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  FlaskConical,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  Shield,
  Sliders,
  X,
  XCircle,
} from 'lucide-react';
import { SelfDevStudio } from './SelfDevStudio.tsx';
import { OneCoreGovernancePanel } from './OneCoreGovernancePanel.tsx';

interface OneAiAdminConsoleProps {
  isZh: boolean;
  onClose?: () => void;
  embedded?: boolean;
  initialTab?: AdminTab;
}

type AdminTab = 'core' | 'onecore' | 'overview' | 'providers' | 'catalog' | 'policies' | 'audit' | 'selfdev' | 'evalsuite' | 'knowledge';

export const OneAiAdminConsole: React.FC<OneAiAdminConsoleProps> = ({
  isZh,
  onClose,
  embedded = false,
  initialTab = 'overview',
}) => {
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [canonicalModels, setCanonicalModels] = useState<any[]>([]);
  const [endpoints, setEndpoints] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [discoveryRuns, setDiscoveryRuns] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any[]>([]);
  const [adminAudit, setAdminAudit] = useState<any[]>([]);
  const [providersGuide, setProvidersGuide] = useState<any[]>([]);
  const [coreSnapshot, setCoreSnapshot] = useState<any | null>(null);
  const [coreLoading, setCoreLoading] = useState(false);

  const [catalogFilter, setCatalogFilter] = useState<string>('all');
  const [discovering, setDiscovering] = useState(false);
  const [autoActivating, setAutoActivating] = useState(false);
  const [busyEndpointId, setBusyEndpointId] = useState<string | null>(null);

  // Provider edit form
  const [editingProvider, setEditingProvider] = useState<any | null>(null);
  const [provKeyInput, setProvKeyInput] = useState('');
  const [provBillingMode, setProvBillingMode] = useState<'free_only' | 'capped_prepaid'>('free_only');
  const [provDailyCap, setProvDailyCap] = useState('0');
  const [provMonthlyCap, setProvMonthlyCap] = useState('0');
  const [provZdr, setProvZdr] = useState(false);
  const [provStatus, setProvStatus] = useState<'active' | 'paused'>('active');
  // Cloudflare Workers AI 需要 Account ID + Token 两项（2026-12-03 补）
  const [provAccountId, setProvAccountId] = useState('');
  const [busyProviderId, setBusyProviderId] = useState<string | null>(null);

  // Route simulator
  const [simPrompt, setSimPrompt] = useState('用 TypeScript 写一个二分查找并分析时间复杂度');
  const [simResult, setSimResult] = useState<any | null>(null);
  const [simRunning, setSimRunning] = useState(false);

  // System eval suite （评测基线）
  const [evalMeta, setEvalMeta] = useState<any | null>(null);
  const [evalRuns, setEvalRuns] = useState<any[]>([]);
  const [evalRunning, setEvalRunning] = useState(false);
  const [evalDetail, setEvalDetail] = useState<any | null>(null);
  const [evalDetailId, setEvalDetailId] = useState<string | null>(null);
  const [evalPaidCalls, setEvalPaidCalls] = useState<number | null>(null);

  // 里程碑⑤ 知识沉淀条目
  const [knowledgeEntries, setKnowledgeEntries] = useState<any[]>([]);
  const [knowledgeQuery, setKnowledgeQuery] = useState('');
  const [knowledgeEnabled, setKnowledgeEnabled] = useState(false);
  const [knowledgeBusyId, setKnowledgeBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, catRes, audRes, guideRes] = await Promise.all([
        fetch('/api/admin/ai/overview'),
        fetch('/api/admin/ai/catalog'),
        fetch('/api/admin/ai/audit'),
        fetch('/api/admin/ai/providers-guide'),
      ]);
      if (!ovRes.ok) {
        const d = await ovRes.json().catch(() => ({}));
        throw new Error(d?.error || `HTTP ${ovRes.status}`);
      }
      const ov = await ovRes.json();
      const cat = await catRes.json();
      const aud = await audRes.json();
      const gd = guideRes.ok ? await guideRes.json().catch(() => ({})) : {};
      setMetrics(ov.metrics || null);
      setProviders(Array.isArray(ov.providers) ? ov.providers : []);
      setPolicies(Array.isArray(ov.policies) ? ov.policies : []);
      setDiscoveryRuns(Array.isArray(ov.discoveryRuns) ? ov.discoveryRuns : []);
      setCanonicalModels(Array.isArray(cat.canonicalModels) ? cat.canonicalModels : []);
      setEndpoints(Array.isArray(cat.endpoints) ? cat.endpoints : []);
      setLedger(Array.isArray(aud.ledger) ? aud.ledger : []);
      setAdminAudit(Array.isArray(aud.adminAudit) ? aud.adminAudit : []);
      setProvidersGuide(Array.isArray(gd.guides) ? gd.guides : []);
    } catch (err: any) {
      setError(err?.message || '无法加载 ONE AI 管理数据');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadCoreSnapshot = useCallback(async () => {
    setCoreLoading(true);
    try {
      const res = await fetch('/api/admin/ai/core/snapshot');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data?.error || `HTTP ${res.status}`);
      setCoreSnapshot(data.snapshot || null);
    } catch (err: any) {
      setError(err?.message || '无法加载 ONE CORE 状态');
    } finally {
      setCoreLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'core') void loadCoreSnapshot();
  }, [tab, loadCoreSnapshot]);

  const loadEvalSuite = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/ai/eval-suite');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setEvalMeta(data.meta || null);
      setEvalRuns(Array.isArray(data.runs) ? data.runs : []);
      setEvalRunning(Boolean(data.running));
    } catch (err: any) {
      setError(err?.message || '无法加载评测数据');
    }
  }, []);

  useEffect(() => {
    if (tab === 'evalsuite') void loadEvalSuite();
  }, [tab, loadEvalSuite]);

  const loadKnowledge = useCallback(async (q = '') => {
    try {
      const params = new URLSearchParams({ status: 'all', limit: '200' });
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/admin/ai/knowledge-entries?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setKnowledgeEntries(Array.isArray(data.entries) ? data.entries : []);
      setKnowledgeEnabled(Boolean(data.teacherDistillEnabled));
    } catch (err: any) {
      setError(err?.message || '无法加载知识条目');
    }
  }, []);

  useEffect(() => {
    if (tab === 'knowledge') void loadKnowledge();
  }, [tab, loadKnowledge]);

  const handleDeleteKnowledge = async (id: string) => {
    setKnowledgeBusyId(id);
    try {
      const res = await fetch(`/api/admin/ai/knowledge-entries/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data?.error || '删除失败');
      notify(isZh ? '知识条目已删除' : 'Knowledge entry deleted');
      await loadKnowledge(knowledgeQuery);
    } catch (err: any) {
      notify(err?.message || '删除失败');
    } finally {
      setKnowledgeBusyId(null);
    }
  };

  const handleRetireKnowledge = async (id: string) => {
    setKnowledgeBusyId(id);
    try {
      const res = await fetch(`/api/admin/ai/knowledge-entries/${encodeURIComponent(id)}/retire`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data?.error || '退役失败');
      notify(isZh ? '知识条目已退役（不再注入）' : 'Knowledge entry retired');
      await loadKnowledge(knowledgeQuery);
    } catch (err: any) {
      notify(err?.message || '退役失败');
    } finally {
      setKnowledgeBusyId(null);
    }
  };

  const handleRunEvalSuite = async () => {
    setEvalRunning(true);
    setEvalPaidCalls(null);
    try {
      const res = await fetch('/api/admin/ai/eval-suite/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setEvalPaidCalls(typeof data.paidCalls === 'number' ? data.paidCalls : null);
      notify(isZh ? '评测完成' : 'Eval finished');
      await loadEvalSuite();
      if (data.run?.id) void handleLoadEvalDetail(data.run.id);
    } catch (err: any) {
      setError(err?.message || '评测运行失败');
    } finally {
      setEvalRunning(false);
    }
  };

  const handleLoadEvalDetail = async (runId: string) => {
    setEvalDetailId(runId);
    try {
      const res = await fetch(`/api/admin/ai/eval-suite/runs/${encodeURIComponent(runId)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setEvalDetail(data.detail || null);
    } catch (err: any) {
      setError(err?.message || '无法加载评测明细');
    }
  };

  const notify = (msg: string) => {
    setActionBanner(msg);
    setTimeout(() => setActionBanner(null), 4000);
  };

  const editPanelRef = useRef<HTMLDivElement | null>(null);
  const provKeyInputRef = useRef<HTMLInputElement | null>(null);

  const handleOpenEditProvider = (p: any) => {
    setEditingProvider(p);
    setProvKeyInput('');
    setProvBillingMode(p.billingMode || 'free_only');
    setProvDailyCap(String(p.dailyUsdCap ?? 0));
    setProvMonthlyCap(String(p.monthlyUsdCap ?? 0));
    setProvZdr(Boolean(p.zdrEnabledAccount));
    setProvStatus(p.status || 'active');
    setProvAccountId('');
  };

  // 打开配置面板后自动滚到面板并聚焦密钥输入框，避免面板在屏幕外看起来像没反应
  useEffect(() => {
    if (!editingProvider) return;
    const t = setTimeout(() => {
      editPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      provKeyInputRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
  }, [editingProvider]);

  const handleSaveProvider = async () => {
    if (!editingProvider) return;
    try {
      const res = await fetch('/api/admin/ai/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingProvider.id,
          apiKey: provKeyInput.trim() || undefined,
          billingMode: provBillingMode,
          allowPaidOverflow: false,
          dailyUsdCap: Number(provDailyCap) || 0,
          monthlyUsdCap: Number(provMonthlyCap) || 0,
          zdrEnabledAccount: provZdr,
          status: provStatus,
          // Cloudflare 需 Account ID；留空表示保留原值（不发送，避免清空）
          ...(editingProvider.id === 'workers_ai' && provAccountId.trim()
            ? { accountId: provAccountId.trim() }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '保存失败');
      setEditingProvider(null);
      const act = data?.activation;
      const actNote = act
        ? isZh
          ? `；已自动探测 ${act.probed} 个引擎并成功上线 ${act.activated} 个`
          : `; auto-probed ${act.probed}, activated ${act.activated}`
        : '';
      notify(
        isZh
          ? `已加密更新 ${editingProvider.name} 配置与预算硬锁${actNote}`
          : `Updated ${editingProvider.name}${actNote}`
      );
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '更新失败');
    }
  };

  const handleAutoActivate = async (providerId?: string) => {
    setAutoActivating(true);
    try {
      const res = await fetch('/api/admin/ai/auto-activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(providerId ? { providerId } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '自动激活失败');
      notify(
        isZh
          ? `自动探测完成：实测 ${data.probed} 个，新激活上线 ${data.activated} 个，已在线 ${data.alreadyApproved} 个${data.failed ? `（${data.failed} 个暂不可用已跳过）` : ''}`
          : `Auto-activate: probed ${data.probed}, activated ${data.activated}, already approved ${data.alreadyApproved}`
      );
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '自动探测激活失败');
    } finally {
      setAutoActivating(false);
    }
  };

  const handleDiscoverNow = async () => {
    setDiscovering(true);
    try {
      const res = await fetch('/api/admin/ai/catalog/discover', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '发现任务失败');
      notify(
        isZh
          ? `发现完成：扫描 ${data.totalFetched} 个模型，新增 ${data.totalNew} 个待验证接入渠道`
          : `Discovered ${data.totalFetched} models (${data.totalNew} new)`
      );
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '发现失败');
    } finally {
      setDiscovering(false);
    }
  };

  // 单卡实测激活（2026-12-03）：对该服务商的免费端点逐个真发探针请求，
  // 通过即上线（discovered 端点由服务端探针自动晋升），失败如实报原因。
  const handleProbeProvider = async (p: any) => {
    const targets = endpoints
      .filter((ep) => ep.providerId === p.id && ep.isFreeTier && ep.approvalStatus !== 'rejected' && ep.approvalStatus !== 'retired')
      .slice(0, 3);
    if (targets.length === 0) {
      notify(isZh ? `${p.name} 暂无可探测的免费端点` : `No free endpoints for ${p.name}`);
      return;
    }
    setBusyProviderId(p.id);
    try {
      let passed = 0;
      let lastError = '';
      let bestTtft = 0;
      for (const ep of targets) {
        const res = await fetch(`/api/admin/ai/endpoints/${encodeURIComponent(ep.endpointId)}/probe`, { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
          passed += 1;
          if (!bestTtft || (data.ttftMs && data.ttftMs < bestTtft)) bestTtft = data.ttftMs || 0;
        } else {
          lastError = data.error || '不可用';
        }
      }
      notify(
        passed > 0
          ? isZh
            ? `${p.name} 实测通过 ${passed}/${targets.length} 个端点（最快首字 ${bestTtft}ms），已上线`
            : `${p.name}: ${passed}/${targets.length} endpoints passed (${bestTtft}ms)`
          : isZh
            ? `${p.name} 实测未通过：${lastError}`
            : `${p.name} probe failed: ${lastError}`
      );
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '探针异常');
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleProbeEndpoint = async (endpointId: string) => {
    setBusyEndpointId(endpointId);
    try {
      const res = await fetch(`/api/admin/ai/endpoints/${encodeURIComponent(endpointId)}/probe`, { method: 'POST' });
      const data = await res.json();
      notify(
        data.ok
          ? `探针通过 (${data.ttftMs}ms): ${data.sampleOutput || 'READY'}`
          : `探针失败: ${data.error || '不可用'}`
      );
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '探针异常');
    } finally {
      setBusyEndpointId(null);
    }
  };

  const handleEvaluateEndpoint = async (endpointId: string) => {
    setBusyEndpointId(endpointId);
    try {
      const res = await fetch(`/api/admin/ai/endpoints/${encodeURIComponent(endpointId)}/evaluate`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '评测失败');
      const ev = data.evaluation;
      notify(`黄金基准评测完成：总分 ${ev.overallScore}/100 (${ev.passedCases}/${ev.totalCases} 题通过，平均 ${ev.avgTtftMs}ms)`);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '评测异常');
    } finally {
      setBusyEndpointId(null);
    }
  };

  const handleApprovalChange = async (endpointId: string, status: 'approved' | 'rejected' | 'retired') => {
    setBusyEndpointId(endpointId);
    try {
      const res = await fetch(`/api/admin/ai/endpoints/${encodeURIComponent(endpointId)}/approval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, enabled: status === 'approved' }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '操作失败');
      notify(`接入渠道状态已变更为: ${status}`);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '操作失败');
    } finally {
      setBusyEndpointId(null);
    }
  };

  const handleResetHealth = async (endpointId: string) => {
    setBusyEndpointId(endpointId);
    try {
      const res = await fetch(`/api/admin/ai/endpoints/${encodeURIComponent(endpointId)}/reset-health`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error || '重置健康状态失败');
      notify('已手动清除冷却并恢复节点健康状态');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || '重置失败');
    } finally {
      setBusyEndpointId(null);
    }
  };

  const handleUpdatePolicy = async (taskType: string, patch: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/admin/ai/policies/${encodeURIComponent(taskType)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        notify(`已更新任务 ${taskType} 路由策略`);
        await loadAll();
      }
    } catch {}
  };

  const handleRunSimulation = async () => {
    if (!simPrompt.trim()) return;
    setSimRunning(true);
    try {
      const res = await fetch('/api/admin/ai/simulate-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: simPrompt }),
      });
      const data = await res.json();
      setSimResult(data.simulation || data);
      await loadAll();
    } catch (err: any) {
      setSimResult({ success: false, errorMessage: err?.message });
    } finally {
      setSimRunning(false);
    }
  };

  const groupedCatalog = useMemo(() => {
    const filtered = endpoints.filter((ep) => catalogFilter === 'all' || ep.approvalStatus === catalogFilter);
    const byCanonical = new Map<string, any[]>();
    for (const ep of filtered) {
      if (!byCanonical.has(ep.canonicalId)) byCanonical.set(ep.canonicalId, []);
      byCanonical.get(ep.canonicalId)!.push(ep);
    }
    const canonMap = new Map(canonicalModels.map((c) => [c.canonicalId, c]));
    return Array.from(byCanonical.entries()).map(([canonicalId, eps]) => ({
      canonicalId,
      canonical: canonMap.get(canonicalId),
      endpoints: eps,
    }));
  }, [endpoints, canonicalModels, catalogFilter]);

  const innerContent = (
    <div
      className={
        embedded
          ? 'flex w-full flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d121c] text-slate-900 dark:text-slate-100'
          : 'flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#0b1322] text-slate-900 dark:text-slate-100 '
      }
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
            <Shield className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight">
              {isZh ? 'ONE AI 全球智能调度管理控制台' : 'ONE AI Global Control Plane'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isZh
                ? '管理员专用 · AES-256-GCM 密钥库 / 跨平台去重目录 / 11步准入与零意外扣费锁'
                : 'Admin Only · Encrypted Vault / Canonical Catalog / Zero-Surprise Billing Lock'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/15 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isZh ? '刷新' : 'Refresh'}
          </button>
          {!embedded && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-white/10 px-5 py-2 text-xs">
          {[
            { id: 'core', label: isZh ? 'ONE CORE 总引擎' : 'ONE CORE', icon: Cpu },
            { id: 'overview', label: isZh ? '运行概览与路由演练' : 'Overview', icon: Activity },
            { id: 'onecore', label: isZh ? 'ONE CORE 引擎治理' : 'ONE CORE Engine', icon: Cpu },
            { id: 'providers', label: isZh ? '服务商与预算锁' : 'Providers & Caps', icon: KeyRound },
            { id: 'catalog', label: isZh ? '全球模型发现与审批' : 'Discovery & Approval', icon: Layers },
            { id: 'policies', label: isZh ? '15类任务调度矩阵' : 'Task Policies (A-O)', icon: Sliders },
            { id: 'audit', label: isZh ? '账本与安全审计' : 'Ledger & Audit', icon: Database },
            { id: 'evalsuite', label: isZh ? '评测基线' : 'Eval Baseline', icon: FlaskConical },
            { id: 'knowledge', label: isZh ? '知识沉淀' : 'Knowledge', icon: Database },
            { id: 'selfdev', label: isZh ? '自我开发引擎' : 'Self-Dev Engine', icon: Code2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as AdminTab)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 font-medium transition ${
                  active
                    ? 'bg-sky-500/15 text-sky-500'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {actionBanner && (
          <div className="border-b border-sky-500/20 bg-sky-500/10 px-5 py-2 text-xs text-sky-400">
            {actionBanner}
          </div>
        )}
        {error && (
          <div className="border-b border-rose-500/20 bg-rose-500/10 px-5 py-2 text-xs text-rose-400">
            {error}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5">
          {tab === 'onecore' && <OneCoreGovernancePanel isZh={isZh} />}
          {tab === 'core' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/10 p-4">
                <div>
                  <h3 className="text-sm font-semibold">ONE CORE · {isZh ? '统一智能控制引擎' : 'Universal Intelligence Control Engine'}</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {isZh
                      ? '基于现有统一路由、模型目录与真实黄金基准构建。专业成绩辅助调度，不会仅凭一次评测自动封禁模型。'
                      : 'Built on the existing gateway, catalog and saved benchmarks. Specialist scores inform routing; a single evaluation never auto-bans a model.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={coreLoading}
                  onClick={() => void loadCoreSnapshot()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${coreLoading ? 'animate-spin' : ''}`} />
                  {coreLoading ? (isZh ? '读取中…' : 'Loading…') : (isZh ? '刷新核心状态' : 'Refresh core')}
                </button>
              </div>

              {coreSnapshot && (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    {[
                      { label: isZh ? '服务商' : 'Providers', value: coreSnapshot.metrics?.providers ?? 0 },
                      { label: isZh ? '模型端点' : 'Endpoints', value: coreSnapshot.metrics?.endpoints ?? 0 },
                      { label: isZh ? '正式准入' : 'Approved', value: coreSnapshot.metrics?.approved ?? 0 },
                      { label: isZh ? '基础可用模型' : 'Ready endpoints', value: coreSnapshot.metrics?.routable ?? 0 },
                      { label: isZh ? '已有实测' : 'Benchmarked', value: coreSnapshot.metrics?.benchmarked ?? 0 },
                      { label: isZh ? '尚未实测' : 'Unbenchmarked', value: coreSnapshot.metrics?.unbenchmarked ?? 0 },
                    ].map((item) => (
                      <div key={item.label} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] p-3">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</div>
                        <div className="mt-1 font-mono text-xl font-semibold">{item.value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold">{isZh ? '模型模态能力覆盖' : 'Model Modality Coverage'}</h3>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {isZh ? '统计来自模型目录的明确能力声明；实际调度仍会逐项检查任务、隐私、用户等级和预算。' : 'Counts use explicit catalog metadata; actual routing still checks task, privacy, user tier and budget.'}
                        </p>
                      </div>
                      <span className="text-[10px] text-slate-500">{isZh ? '目录声明 · 非实时探针' : 'Catalog declarations · not live probes'}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                      {[
                        { key: 'images', label: isZh ? '图像' : 'Vision' },
                        { key: 'audio', label: isZh ? '音频' : 'Audio' },
                        { key: 'video', label: isZh ? '视频' : 'Video' },
                        { key: 'streaming', label: isZh ? '流式' : 'Streaming' },
                        { key: 'tools', label: isZh ? '工具' : 'Tools' },
                        { key: 'structuredOutput', label: isZh ? '结构化' : 'JSON' },
                        { key: 'code', label: isZh ? '代码' : 'Code' },
                      ].map((item) => (
                        <div key={item.key} className="rounded-lg bg-slate-50 dark:bg-white/[0.03] px-2 py-2">
                          <div className="text-[10px] text-slate-500">{item.label}</div>
                          <div className="mt-1 font-mono text-lg font-semibold">{coreSnapshot.metrics?.modalityCoverage?.[item.key] ?? 0}</div>
                          <div className="text-[9px] text-slate-400">{isZh ? '个端点' : 'endpoints'}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold">{isZh ? '专业能力排行榜' : 'Specialist Capability Boards'}</h3>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {isZh ? coreSnapshot.policy?.noteZh : coreSnapshot.policy?.noteEn}
                        </p>
                      </div>
                      <span className="rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-[10px] text-slate-500">
                        {isZh ? '只显示真实评测记录' : 'Measured results only'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {(coreSnapshot.capabilityBoards || []).map((board: any) => (
                        <section key={board.key} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.02] p-3">
                          <div className="mb-2">
                            <h4 className="text-xs font-semibold">{isZh ? board.titleZh : board.titleEn}</h4>
                            <p className="mt-1 text-[10px] text-slate-500">{isZh ? board.descriptionZh : board.descriptionEn}</p>
                          </div>
                          {board.models?.length ? (
                            <div className="space-y-2">
                              {board.models.slice(0, 5).map((model: any, index: number) => (
                                <div key={model.endpointId} className="flex items-center gap-3 border-t border-slate-200/70 dark:border-white/10 pt-2">
                                  <span className="w-5 font-mono text-[11px] text-slate-400">{String(index + 1).padStart(2, '0')}</span>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs font-medium">{model.modelName}</div>
                                    <div className="truncate text-[10px] text-slate-500">{model.providerName} · {model.endpointId}</div>
                                  </div>
                                  <div className="text-right">
                                    <div className="font-mono text-sm font-semibold">{model.score}<span className="text-[10px] text-slate-400">/100</span></div>
                                    <div className="text-[10px] text-slate-500">{model.avgTtftMs}ms</div>
                                    <div className={`text-[9px] ${model.routingQualified ? 'text-emerald-500' : 'text-amber-500'}`}>
                                      {model.routingQualified
                                        ? (isZh ? '已满足调度证据门槛' : 'Routing evidence qualified')
                                        : (isZh ? '初测成绩 · 暂不影响调度' : 'Preliminary · routing unaffected')}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="rounded-lg bg-slate-100 dark:bg-white/[0.03] px-3 py-4 text-center text-[11px] text-slate-500">
                              {isZh ? '暂无真实评测成绩；不会虚构排名。' : 'No saved benchmark yet; no ranking is fabricated.'}
                            </div>
                          )}
                        </section>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-white/10">
                    <div className="border-b border-slate-200 dark:border-white/10 px-4 py-3">
                      <h3 className="text-sm font-semibold">{isZh ? '模型准入与评估建议' : 'Model Admission & Evaluation'}</h3>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {isZh ? '建议状态只供决策参考；当前版本不会自动退役、删除或改写模型准入状态。' : 'Recommendations are advisory; this version never auto-retires, deletes or changes endpoint approval.'}
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                          <tr>
                            <th className="px-3 py-2">{isZh ? '模型 / 服务商' : 'Model / Provider'}</th>
                            <th className="px-3 py-2">{isZh ? '模态能力' : 'Capabilities'}</th>
                            <th className="px-3 py-2">{isZh ? '准入' : 'Approval'}</th>
                            <th className="px-3 py-2">{isZh ? '健康' : 'Health'}</th>
                            <th className="px-3 py-2">{isZh ? '最近总分' : 'Latest score'}</th>
                            <th className="px-3 py-2">{isZh ? '建议' : 'Recommendation'}</th>
                            <th className="px-3 py-2">{isZh ? '评测时间' : 'Evaluated'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                          {(coreSnapshot.models || []).map((model: any) => (
                            <tr key={model.endpointId}>
                              <td className="px-3 py-2">
                                <div className="font-medium">{model.modelName}</div>
                                <div className="font-mono text-[10px] text-slate-500">{model.providerName} · {model.endpointId}</div>
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex max-w-[240px] flex-wrap gap-1">
                                  {[
                                    ['images', isZh ? '图像' : 'Vision'],
                                    ['audio', isZh ? '音频' : 'Audio'],
                                    ['video', isZh ? '视频' : 'Video'],
                                    ['tools', isZh ? '工具' : 'Tools'],
                                    ['structuredOutput', 'JSON'],
                                    ['streaming', isZh ? '流式' : 'Stream'],
                                    ['code', isZh ? '代码' : 'Code'],
                                  ].filter(([key]) => model.capabilities?.[key as string]).map(([key, label]) => (
                                    <span key={key as string} className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-600 dark:text-sky-400">{label as string}</span>
                                  ))}
                                  {!Object.values(model.capabilities || {}).some((value: any) => value === true) && (
                                    <span className="text-[10px] text-slate-400">{isZh ? '目录未标注' : 'Not declared'}</span>
                                  )}
                                </div>
                                <div className="mt-1 text-[9px] text-slate-400">{model.capabilities?.contextLength ? `${(model.capabilities.contextLength / 1000).toFixed(0)}K context` : ''}</div>
                              </td>
                              <td className="px-3 py-2">{model.approvalStatus}</td>
                              <td className="px-3 py-2">{model.healthStatus}</td>
                              <td className="px-3 py-2 font-mono">{model.latestEvaluation ? `${model.latestEvaluation.overallScore}/100` : '—'}</td>
                              <td className="px-3 py-2">
                                <span className={model.recommendation === 'primary_candidate' ? 'text-emerald-500' : model.recommendation === 'review' ? 'text-rose-500' : 'text-amber-500'}>
                                  {model.recommendation === 'primary_candidate'
                                    ? (isZh ? '主力候选' : 'Primary candidate')
                                    : model.recommendation === 'watch'
                                      ? (isZh ? '观察' : 'Watch')
                                      : model.recommendation === 'not_routable'
                                        ? (isZh ? '当前不可路由' : 'Not routable')
                                        : model.recommendation === 'review'
                                          ? (isZh ? '需要复核' : 'Review')
                                          : model.recommendation === 'insufficient_evidence'
                                            ? (isZh ? '初测证据不足' : 'Insufficient evidence')
                                            : (isZh ? '尚未实测' : 'Unbenchmarked')}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-500">{model.latestEvaluation?.runAt ? new Date(model.latestEvaluation.runAt).toLocaleString() : '—'}</td>
                            </tr>
                          ))}
                          {(!coreSnapshot.models || coreSnapshot.models.length === 0) && (
                            <tr><td colSpan={7} className="px-3 py-4 text-center text-slate-500">{isZh ? '模型目录为空。' : 'No model endpoints registered.'}</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {isZh ? '快照生成时间：' : 'Snapshot generated: '}{new Date(coreSnapshot.generatedAt).toLocaleString()}
                  </div>
                </>
              )}

              {!coreSnapshot && !coreLoading && (
                <div className="rounded-xl border border-slate-200 dark:border-white/10 px-4 py-8 text-center text-xs text-slate-500">
                  {isZh ? '尚未取得引擎快照。请刷新后查看错误提示。' : 'No engine snapshot available. Refresh to retry.'}
                </div>
              )}
            </div>
          )}
          {tab === 'overview' && metrics && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: isZh ? '今日调度请求' : 'Today Requests', val: metrics.todayRequests },
                  { label: isZh ? '今日成功数' : 'Today Success', val: metrics.todaySuccess },
                  { label: isZh ? '自动故障切换' : 'Failovers', val: metrics.todayFailovers },
                  { label: isZh ? '平均首字延迟' : 'Avg TTFT', val: `${metrics.avgTtftMs} ms` },
                  { label: isZh ? '今日估算花费' : 'Today Cost', val: `$${metrics.todayCostUsd}` },
                  {
                    label: isZh ? '已审批在线端点' : 'Approved / Total',
                    val: `${metrics.endpoints.approved} / ${metrics.endpoints.total}`,
                  },
                ].map((card, i) => (
                  <div key={i} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{card.label}</div>
                    <div className="mt-1 font-mono text-lg font-semibold">{card.val}</div>
                  </div>
                ))}
              </div>

              {/* Route Simulator */}
              <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <Play className="h-4 w-4 text-sky-400" />
                  {isZh ? '智能调度沙盒实测（实时检验任务分类、ZDR 隐私过滤与 Failover）' : 'Live Router Simulation'}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={simPrompt}
                    onChange={(e) => setSimPrompt(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-3 text-sm outline-none"
                    placeholder={isZh ? '输入测试提示词...' : 'Enter test prompt...'}
                  />
                  <button
                    type="button"
                    disabled={simRunning}
                    onClick={() => void handleRunSimulation()}
                    className="h-10 rounded-xl bg-sky-600 px-4 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {simRunning ? (isZh ? '调度中...' : 'Running...') : (isZh ? '执行实时路由测试' : 'Run Route Test')}
                  </button>
                </div>
                {simResult && (
                  <div className="mt-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-black/30 p-3 font-mono text-xs">
                    <div>
                      status: {simResult.success ? 'SUCCESS' : 'FAILED'} | taskType: {simResult.taskType} | privacy: {simResult.privacyMode} | endpoint: {simResult.selectedEndpointId || 'none'} | failovers: {simResult.failoverCount} | ttft: {simResult.ttftMs}ms
                    </div>
                    <div className="mt-2 whitespace-pre-wrap text-slate-600 dark:text-slate-300">
                      {simResult.content || simResult.errorMessage}
                    </div>
                  </div>
                )}
              </div>

              {/* Discovery Runs */}
              <div>
                <h3 className="mb-2 text-sm font-medium">{isZh ? '最近全局发现拉取记录' : 'Recent Discovery Runs'}</h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Source</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Fetched</th>
                        <th className="px-3 py-2">New</th>
                        <th className="px-3 py-2">Finished</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                      {discoveryRuns.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                            {isZh ? '尚无手动/定时发现记录，可在“全球模型发现与审批”一键触发' : 'No discovery runs yet.'}
                          </td>
                        </tr>
                      ) : (
                        discoveryRuns.map((r) => (
                          <tr key={r.runId}>
                            <td className="px-3 py-2 font-mono">{r.sourceName}</td>
                            <td className="px-3 py-2">{r.status}</td>
                            <td className="px-3 py-2">{r.modelsFetched}</td>
                            <td className="px-3 py-2">{r.newEndpointsFound}</td>
                            <td className="px-3 py-2 text-slate-400">{new Date(r.finishedAt).toLocaleString()}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'providers' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {isZh ? '免密免费池 + 已配密钥通道一键实测激活' : 'One-Click Live Probe & Auto-Activation'}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    {isZh
                      ? '自动拉取最新目录并对所有就绪引擎（Kilo 免密免费池与已填 Key 平台）发起真实推理探针，实测通过即自动批准上线。'
                      : 'Discovers latest catalogs, runs real inference probes across ready providers, and promotes passing endpoints.'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={autoActivating}
                  onClick={() => void handleAutoActivate()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Activity className={`h-3.5 w-3.5 ${autoActivating ? '' : ''}`} />
                  {autoActivating
                    ? isZh ? '正在真实探针并激活...' : 'Probing & Activating...'
                    : isZh ? '一键探测并激活全部就绪引擎' : 'Auto-Probe & Activate All'}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {providers.map((p) => (
                  <div key={p.id} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{p.name}</span>
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${p.hasApiKey ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                            {p.hasApiKey ? p.apiKeyMask : isZh ? '未配密钥' : 'No Key'}
                          </span>
                          {p.zdrEnabledAccount && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-400">ZDR</span>
                          )}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-slate-400">{p.baseUrl}</div>
                      </div>
                      <div className="flex shrink-0 flex-col gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenEditProvider(p)}
                          className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-slate-300 dark:border-white/20 bg-white dark:bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/10"
                        >
                          {isZh ? '配置密钥与锁' : 'Configure'}
                        </button>
                        <button
                          type="button"
                          disabled={busyProviderId === p.id}
                          onClick={() => void handleProbeProvider(p)}
                          className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1 rounded-lg border border-emerald-600/40 bg-emerald-600/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/20 disabled:opacity-50"
                        >
                          <Activity className={`h-3 w-3 ${busyProviderId === p.id ? '' : ''}`} />
                          {busyProviderId === p.id
                            ? isZh ? '实测中...' : 'Probing...'
                            : isZh ? '一键实测激活' : 'Probe & Activate'}
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{p.notes}</p>
                    <div className="mt-3 flex flex-wrap gap-3 border-t border-slate-200 dark:border-white/10 pt-2 text-[11px] font-mono text-slate-400">
                      <span>mode: {p.billingMode}</span>
                      <span>day: ${p.currentDaySpendUsd.toFixed(4)} / ${p.dailyUsdCap}</span>
                      <span>month: ${p.currentMonthSpendUsd.toFixed(4)} / ${p.monthlyUsdCap}</span>
                      <span>status: {p.status}</span>
                    </div>
                    {/* 车道状态（2026-12-03）：只显示状态不显示钥匙——最近调用时间/成败/是否冷却中，
                        数据来自 /catalog 端点遥测（lastTestedAt/consecutiveFailures/cooldownUntil） */}
                    {(() => {
                      const eps = endpoints.filter((ep) => ep.providerId === p.id && ep.enabled);
                      if (eps.length === 0) return null;
                      const nowMs = Date.now();
                      const lastCall = eps.reduce((acc: string, ep: any) => (ep.lastTestedAt && ep.lastTestedAt > acc ? ep.lastTestedAt : acc), '');
                      const lastEp = eps.find((ep: any) => ep.lastTestedAt && ep.lastTestedAt === lastCall);
                      const coolingEp = eps.find((ep: any) => Number(ep.cooldownUntil || 0) > nowMs);
                      const maxFails = eps.reduce((acc: number, ep: any) => Math.max(acc, Number(ep.consecutiveFailures || 0)), 0);
                      const lastOk = lastEp ? Number(lastEp.consecutiveFailures || 0) === 0 && lastEp.healthStatus === 'healthy' : null;
                      return (
                        <div className="mt-2 flex flex-wrap gap-3 text-[11px] font-mono text-slate-400">
                          <span>
                            {isZh ? '车道最近调用' : 'last call'}:{' '}
                            {lastCall ? new Date(lastCall).toLocaleString(isZh ? 'zh-CN' : 'en-US', { hour12: false }) : isZh ? '暂无' : 'none'}
                          </span>
                          {lastOk !== null && (
                            <span className={lastOk ? 'text-emerald-400' : 'text-amber-400'}>
                              {lastOk
                                ? isZh ? '最近成功' : 'last ok'
                                : `${isZh ? '最近失败' : 'last failed'}${lastEp?.lastErrorCategory ? ` (${lastEp.lastErrorCategory})` : ''}`}
                            </span>
                          )}
                          <span>
                            {coolingEp
                              ? `${isZh ? '冷却中，剩' : 'cooling'} ${Math.max(1, Math.ceil((Number(coolingEp.cooldownUntil) - nowMs) / 1000))}s`
                              : isZh ? '未冷却' : 'not cooling'}
                          </span>
                          <span>{isZh ? '连续失败' : 'fails'}: {maxFails}</span>
                        </div>
                      );
                    })()}
                  </div>
                ))}
              </div>

              {editingProvider && (
                <div ref={editPanelRef} className="rounded-xl border border-sky-500/40 bg-sky-500/5 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">
                      {isZh ? `配置 ${editingProvider.name}（密钥将经 AES-256-GCM 加密存库）` : `Configure ${editingProvider.name}`}
                    </span>
                    <button onClick={() => setEditingProvider(null)} className="text-xs text-slate-400">关闭</button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">API Key（留空表示保留原密钥）</span>
                      <input
                        ref={provKeyInputRef}
                        type="password"
                        value={provKeyInput}
                        onChange={(e) => setProvKeyInput(e.target.value)}
                        placeholder={editingProvider.apiKeyMask}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2.5 text-xs"
                      />
                    </label>
                    {editingProvider.id === 'workers_ai' && (
                      <label className="block space-y-1 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">Cloudflare Account ID（留空表示保留原值）</span>
                        <input
                          type="text"
                          value={provAccountId}
                          onChange={(e) => setProvAccountId(e.target.value)}
                          placeholder="在 Cloudflare 控制台右侧栏复制"
                          className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2.5 text-xs"
                        />
                      </label>
                    )}
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">计费模式（零意外扣费锁）</span>
                      <select
                        value={provBillingMode}
                        onChange={(e) => setProvBillingMode(e.target.value as any)}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2 text-xs"
                      >
                        <option value="free_only">free_only（严禁付费调用）</option>
                        <option value="capped_prepaid">capped_prepaid（受预算硬上限保护）</option>
                      </select>
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">渠道状态</span>
                      <select
                        value={provStatus}
                        onChange={(e) => setProvStatus(e.target.value as any)}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2 text-xs"
                      >
                        <option value="active">active（启用）</option>
                        <option value="paused">paused（暂停）</option>
                      </select>
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">每日预算硬上限 (USD)</span>
                      <input
                        type="number"
                        step="0.1"
                        value={provDailyCap}
                        onChange={(e) => setProvDailyCap(e.target.value)}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2.5 text-xs"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">每月预算硬上限 (USD)</span>
                      <input
                        type="number"
                        step="1"
                        value={provMonthlyCap}
                        onChange={(e) => setProvMonthlyCap(e.target.value)}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-2.5 text-xs"
                      />
                    </label>
                    <label className="flex items-center gap-2 pt-5 text-xs">
                      <input type="checkbox" checked={provZdr} onChange={(e) => setProvZdr(e.target.checked)} />
                      <span>已在该平台控制台开启 ZDR 零数据保留</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveProvider()}
                    className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
                  >
                    保存加密配置
                  </button>
                </div>
              )}

              {providersGuide.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold">
                      {isZh ? '全球免费额度与 API 接入向导（仅管理员可见）' : 'Global Free-Tier & API Readiness Guide'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isZh
                        ? 'Kilo 免密公共免费池已开箱可用；配置官方免费 Key 后将自动解锁 ZDR 零留存保护与高速多节点热备。'
                        : 'Kilo shared free pool works out-of-the-box; add official free BYOK keys for ZDR & multi-provider failover.'}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {providersGuide.map((g) => (
                      <div key={g.id} className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#141619] p-3 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{g.name}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              g.readiness === 'configured_byok'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : g.readiness === 'active_shared_free'
                                ? 'bg-sky-500/15 text-sky-400'
                                : 'bg-amber-500/15 text-amber-400'
                            }`}
                          >
                            {g.readiness === 'configured_byok'
                              ? isZh ? '已配置密钥' : 'BYOK Ready'
                              : g.readiness === 'active_shared_free'
                              ? isZh ? '免密免费池在线' : 'Free Pool Active'
                              : isZh ? '待补充密钥' : 'Missing Key'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">{g.freeTierSummary}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{g.zdrNote}</div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] font-mono text-slate-400">
                          <span>env: {Array.isArray(g.envVarNames) ? g.envVarNames.join(' / ') : ''}</span>
                          <a
                            href={g.signupUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-400 hover:underline font-sans"
                          >
                            {isZh ? '官方申请入口 ↗' : 'Console ↗'}
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            </div>
          )}

          {tab === 'catalog' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {[
                    { id: 'all', label: '全部' },
                    { id: 'approved', label: '已批准上线' },
                    { id: 'discovered', label: '新发现待验证' },
                    { id: 'verified', label: '探针通过待审批' },
                    { id: 'evaluated', label: '已评测待审批' },
                    { id: 'rejected', label: '已拒绝' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCatalogFilter(f.id)}
                      className={`rounded-lg px-2.5 py-1 ${catalogFilter === f.id ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-white/5 text-slate-500'}`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={autoActivating}
                    onClick={() => void handleAutoActivate()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Activity className={`h-3.5 w-3.5 ${autoActivating ? '' : ''}`} />
                    {autoActivating
                      ? isZh ? '正在真实探针并激活...' : 'Activating...'
                      : isZh ? '一键探测并激活全部就绪引擎' : 'Auto-Probe & Activate'}
                  </button>
                  <button
                    type="button"
                    disabled={discovering}
                    onClick={() => void handleDiscoverNow()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                    {discovering ? '正在拉取 OpenRouter / Kilo / 直连目录...' : '立即执行全球模型发现'}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {groupedCatalog.map((group) => (
                  <div key={group.canonicalId} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-3.5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4 text-sky-400" />
                        <span className="font-semibold text-sm">{group.canonical?.displayName || group.canonicalId}</span>
                        <span className="font-mono text-[11px] text-slate-400">{group.canonicalId}</span>
                        {group.canonical && (
                          <span className="rounded bg-slate-200 dark:bg-white/10 px-1.5 py-0.5 text-[10px]">
                            {Math.round(group.canonical.contextLength / 1024)}K ctx · {group.canonical.licenseType}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">{group.endpoints.length} 个接入渠道</span>
                    </div>

                    <div className="space-y-2">
                      {group.endpoints.map((ep) => (
                        <div key={ep.endpointId} className="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#141619] p-2.5 text-xs lg:flex-row lg:items-center lg:justify-between">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-sky-400">[{ep.providerId}]</span>
                              <span className="font-mono">{ep.upstreamModelId}</span>
                              <span className={`rounded px-1.5 py-0.5 text-[10px] ${
                                ep.approvalStatus === 'approved' ? 'bg-emerald-500/15 text-emerald-400' :
                                ep.approvalStatus === 'rejected' || ep.approvalStatus === 'retired' ? 'bg-rose-500/15 text-rose-400' :
                                'bg-amber-500/15 text-amber-400'
                              }`}>
                                {ep.approvalStatus}
                              </span>
                              <span className={`rounded px-1.5 py-0.5 text-[10px] ${ep.healthStatus === 'healthy' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                                {ep.healthStatus}
                              </span>
                              {ep.isFreeTier && <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] text-teal-400">FREE</span>}
                              {ep.mayTrainOnPrompts && (
                                <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-400">
                                  <AlertTriangle className="h-3 w-3" /> mayTrain
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              TTFT: {ep.avgTtftMs}ms · Quality: {ep.qualityScore}/100 · Retention: {ep.dataRetentionPolicy} · ${ep.inputPricePer1m}/${ep.outputPricePer1m} per 1M
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyEndpointId === ep.endpointId}
                              onClick={() => void handleProbeEndpoint(ep.endpointId)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/15 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-50"
                            >
                              <Activity className="h-3 w-3" /> 探针
                            </button>
                            <button
                              type="button"
                              disabled={busyEndpointId === ep.endpointId}
                              onClick={() => void handleEvaluateEndpoint(ep.endpointId)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/15 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-50"
                            >
                              <FlaskConical className="h-3 w-3" /> 黄金评测
                            </button>
                            {ep.approvalStatus !== 'approved' && (
                              <button
                                type="button"
                                disabled={busyEndpointId === ep.endpointId}
                                onClick={() => void handleApprovalChange(ep.endpointId, 'approved')}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3 w-3" /> 批准上线
                              </button>
                            )}
                            {ep.healthStatus !== 'healthy' && (
                              <button
                                type="button"
                                disabled={busyEndpointId === ep.endpointId}
                                onClick={() => void handleResetHealth(ep.endpointId)}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-500 hover:bg-amber-500/20 disabled:opacity-50"
                              >
                                <RefreshCw className="h-3 w-3" /> 恢复健康
                              </button>
                            )}
                            {ep.approvalStatus === 'approved' && (
                              <button
                                type="button"
                                disabled={busyEndpointId === ep.endpointId}
                                onClick={() => void handleApprovalChange(ep.endpointId, 'retired')}
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-600/80 px-2.5 py-1 text-white hover:bg-rose-500 disabled:opacity-50"
                              >
                                <XCircle className="h-3 w-3" /> 下线
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'policies' && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                  <tr>
                    <th className="px-3 py-2">任务类别</th>
                    <th className="px-3 py-2">质量权重</th>
                    <th className="px-3 py-2">成本权重</th>
                    <th className="px-3 py-2">延迟权重</th>
                    <th className="px-3 py-2">隐私要求</th>
                    <th className="px-3 py-2">允许付费节点</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                  {policies.map((pol) => (
                    <tr key={pol.taskType}>
                      <td className="px-3 py-2">
                        <span className="mr-2 rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-sky-400">{pol.taskType}</span>
                        <span>{pol.labelZh}</span>
                      </td>
                      <td className="px-3 py-2 font-mono">{pol.weightQuality}</td>
                      <td className="px-3 py-2 font-mono">{pol.weightCost}</td>
                      <td className="px-3 py-2 font-mono">{pol.weightLatency}</td>
                      <td className="px-3 py-2">
                        <select
                          value={pol.defaultPrivacyMode}
                          onChange={(e) => void handleUpdatePolicy(pol.taskType, { defaultPrivacyMode: e.target.value })}
                          className="rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-1.5 py-1 text-xs"
                        >
                          <option value="strict_zdr">strict_zdr</option>
                          <option value="no_training">no_training</option>
                          <option value="standard">standard</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={pol.allowPaidEndpoints}
                          onChange={(e) => void handleUpdatePolicy(pol.taskType, { allowPaidEndpoints: e.target.checked })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'audit' && (
            <div className="space-y-6">
              <div>
                <h3 className="mb-2 text-sm font-medium">最近路由账本 (ai_usage_ledger)</h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                      <tr>
                        <th className="px-3 py-2">时间</th>
                        <th className="px-3 py-2">用户/等级</th>
                        <th className="px-3 py-2">任务 / 隐私</th>
                        <th className="px-3 py-2">选中节点</th>
                        <th className="px-3 py-2">切换/TTFT</th>
                        <th className="px-3 py-2">Tokens / Cost</th>
                        <th className="px-3 py-2">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-white/10 font-mono">
                      {ledger.map((row) => (
                        <tr key={row.requestId}>
                          <td className="px-3 py-2 text-slate-400">{new Date(row.createdAt).toLocaleTimeString()}</td>
                          <td className="px-3 py-2">{row.userId} ({row.userTier})</td>
                          <td className="px-3 py-2">{row.taskType} / {row.privacyMode}</td>
                          <td className="px-3 py-2">{row.selectedEndpointId || '-'}</td>
                          <td className="px-3 py-2">f={row.failoverCount} / {row.ttftMs}ms</td>
                          <td className="px-3 py-2">{row.inputTokens + row.outputTokens} / ${row.estimatedCostUsd}</td>
                          <td className="px-3 py-2">{row.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="mb-2 text-sm font-medium">管理员安全操作审计 (ai_admin_audit_logs)</h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                      <tr>
                        <th className="px-3 py-2">时间</th>
                        <th className="px-3 py-2">管理员</th>
                        <th className="px-3 py-2">动作</th>
                        <th className="px-3 py-2">目标</th>
                        <th className="px-3 py-2">详情</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-white/10 font-mono">
                      {adminAudit.map((a) => (
                        <tr key={a.id}>
                          <td className="px-3 py-2 text-slate-400">{new Date(a.created_at).toLocaleString()}</td>
                          <td className="px-3 py-2">{a.admin_user_id}</td>
                          <td className="px-3 py-2">{a.action}</td>
                          <td className="px-3 py-2">{a.target}</td>
                          <td className="px-3 py-2 text-slate-400">{a.detail_json}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'evalsuite' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium">{isZh ? '系统评测套件（31 题基础 + 12 题 Agent 专属）' : 'System Eval Suite (31 + 12)'}</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      {isZh
                        ? `套件版本 ${evalMeta?.suiteVersion || '-'} · 预计模型调用约 ${evalMeta?.estimatedCalls ?? '-'} 次 · 经真实聊天管线运行，结果存 ai_model_evaluations`
                        : `Suite ${evalMeta?.suiteVersion || '-'} · est. ${evalMeta?.estimatedCalls ?? '-'} model calls`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={evalRunning}
                    onClick={() => void handleRunEvalSuite()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {evalRunning ? (isZh ? '评测运行中…' : 'Running…') : isZh ? '一键跑评测' : 'Run eval'}
                  </button>
                </div>
                {evalPaidCalls !== null && (
                  <p className={`mt-2 text-xs ${evalPaidCalls === 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                    {isZh ? `本轮账本核对：付费调用 ${evalPaidCalls} 次（必须为 0）` : `Paid calls this run: ${evalPaidCalls} (must be 0)`}
                  </p>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-sm font-medium">{isZh ? '版本对比（总分 / 七类分项 / 平均延迟）' : 'Version comparison'}</h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                      <tr>
                        <th className="px-3 py-2">{isZh ? '时间' : 'Time'}</th>
                        <th className="px-3 py-2">{isZh ? '系统版本' : 'System'}</th>
                        <th className="px-3 py-2">{isZh ? '总分' : 'Score'}</th>
                        <th className="px-3 py-2">{isZh ? '理解' : 'U'}</th>
                        <th className="px-3 py-2">{isZh ? '逻辑' : 'L'}</th>
                        <th className="px-3 py-2">{isZh ? '记忆' : 'M'}</th>
                        <th className="px-3 py-2">{isZh ? '工具' : 'T'}</th>
                        <th className="px-3 py-2">{isZh ? '人格' : 'P'}</th>
                        <th className="px-3 py-2">{isZh ? '多语' : 'ML'}</th>
                        <th className="px-3 py-2">{isZh ? '自问自答' : 'ST'}</th>
                        <th className="px-3 py-2">Agent</th>
                        <th className="px-3 py-2">{isZh ? '平均延迟' : 'Latency'}</th>
                        <th className="px-3 py-2">{isZh ? '明细' : 'Detail'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                      {evalRuns.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 text-slate-400">{new Date(r.runAt).toLocaleString()}</td>
                          <td className="px-3 py-2">{r.systemVersion || '-'}</td>
                          <td className="px-3 py-2 font-semibold">{r.overallScore}</td>
                          <td className="px-3 py-2">{r.categoryScores?.understanding ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.logic ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.memory ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.tool ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.persona ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.multilingual ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.selftalk ?? '-'}</td>
                          <td className="px-3 py-2">{r.categoryScores?.agent ?? '-'}</td>
                          <td className="px-3 py-2">{r.avgLatencyMs}ms</td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => void handleLoadEvalDetail(r.id)}
                              className="text-sky-500 hover:underline"
                            >
                              {isZh ? '查看' : 'View'}
                            </button>
                          </td>
                        </tr>
                      ))}
                      {evalRuns.length === 0 && (
                        <tr>
                          <td className="px-3 py-3 text-slate-400" colSpan={13}>
                            {isZh ? '暂无评测记录，先跑一轮建立基线。' : 'No runs yet.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {evalDetail && (
                <div>
                  <h3 className="mb-2 text-sm font-medium">
                    {isZh ? '逐题明细' : 'Per-case detail'}（{evalDetailId}）
                  </h3>
                  <div className="space-y-2">
                    {(evalDetail.results || []).map((r: any) => (
                      <details key={r.id} className="rounded-xl border border-slate-200 dark:border-white/10 px-3 py-2">
                        <summary className="cursor-pointer text-xs">
                          <span className={r.pass ? 'text-emerald-500' : r.status === 'skipped' ? 'text-slate-400' : 'text-rose-500'}>
                            {r.pass ? '✓' : r.status === 'skipped' ? '—' : '✗'}
                          </span>{' '}
                          {r.id} · {r.title} · {r.latencyMs}ms · {r.reason}
                        </summary>
                        <div className="mt-2 space-y-1 text-xs text-slate-500">
                          <p>{isZh ? '输入' : 'Input'}：{r.prompt}</p>
                          <p className="whitespace-pre-wrap">{isZh ? '输出' : 'Output'}：{r.outputSample || '(空)'}</p>
                          {r.error && <p className="text-rose-500">{isZh ? '错误' : 'Error'}：{r.error}</p>}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'knowledge' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium">{isZh ? '知识沉淀条目（多模型协作层 3）' : 'Knowledge Entries'}</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      {isZh
                        ? `入选门：评测满分 / 裁判选优且验证通过 / 纠错成功轨迹；普通聊天不入选。沉淀开关 ONE_AI_TEACHER_DISTILL 当前${knowledgeEnabled ? '已开启（可写入+注入）' : '未开启（只读不写、注入停止）'}。`
                        : `Distill switch is ${knowledgeEnabled ? 'ON' : 'OFF (read-only)'}.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={knowledgeQuery}
                      onChange={(e) => setKnowledgeQuery(e.target.value)}
                      placeholder={isZh ? '搜主题/问题/答案…' : 'Search…'}
                      className="h-9 w-48 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#141619] px-3 text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void loadKnowledge(knowledgeQuery)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-2 text-xs font-medium text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {isZh ? '查询' : 'Search'}
                    </button>
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500">
                    <tr>
                      <th className="px-3 py-2">{isZh ? '主题 / 问题' : 'Topic / Question'}</th>
                      <th className="px-3 py-2">{isZh ? '最佳答案（节选）' : 'Best answer'}</th>
                      <th className="px-3 py-2">{isZh ? '来源' : 'Source'}</th>
                      <th className="px-3 py-2">{isZh ? '分数' : 'Score'}</th>
                      <th className="px-3 py-2">{isZh ? '端点' : 'Endpoint'}</th>
                      <th className="px-3 py-2">{isZh ? '状态 / 时间' : 'Status / Time'}</th>
                      <th className="px-3 py-2">{isZh ? '操作' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                    {knowledgeEntries.map((e) => (
                      <tr key={e.id} className={e.status === 'retired' ? 'opacity-50' : ''}>
                        <td className="px-3 py-2 max-w-[220px]">
                          <div className="font-medium">{e.topic || '-'}</div>
                          <div className="text-slate-400 line-clamp-2">{e.question}</div>
                        </td>
                        <td className="px-3 py-2 max-w-[320px]"><span className="line-clamp-3">{e.bestAnswer}</span></td>
                        <td className="px-3 py-2 font-mono">{e.source}</td>
                        <td className="px-3 py-2 font-semibold">{e.score}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{e.modelEndpoint || '-'}</td>
                        <td className="px-3 py-2 text-slate-400">{e.status} · {new Date(e.createdAt).toLocaleString()}</td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1.5">
                            {e.status === 'active' && (
                              <button
                                type="button"
                                disabled={knowledgeBusyId === e.id}
                                onClick={() => void handleRetireKnowledge(e.id)}
                                className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-500 disabled:opacity-50"
                              >
                                {isZh ? '退役' : 'Retire'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={knowledgeBusyId === e.id}
                              onClick={() => void handleDeleteKnowledge(e.id)}
                              className="rounded-lg bg-rose-600/80 px-2 py-1 text-white disabled:opacity-50"
                            >
                              {isZh ? '删除' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {knowledgeEntries.length === 0 && (
                      <tr>
                        <td className="px-3 py-3 text-slate-400" colSpan={7}>
                          {isZh ? '暂无知识条目。开启 ONE_AI_TEACHER_DISTILL 后，深度题裁判选优/评测满分/纠错成功会自动沉淀到这里。' : 'No entries yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'selfdev' && (
            <SelfDevStudio isZh={isZh} />
          )}
        </div>
      </div>
  );

  if (embedded) return innerContent;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-6">
      {innerContent}
    </div>
  );
};

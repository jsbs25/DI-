import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  History,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface ApprovalItem {
  approvalId: string;
  taskId: string | null;
  ownerId: string;
  action: string;
  target: string;
  highRiskCategory: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  decidedBy: string | null;
  reason: string;
  createdAt: number;
  decidedAt: number | null;
}

interface RollbackSnapshotItem {
  snapshotId: string;
  entityType: string;
  entityId: string;
  version: number;
  createdBy: string;
  createdAt: number;
}

interface AuditLogItem {
  auditId: string;
  actorId: string;
  action: string;
  target: string;
  decision: string;
  reason: string;
  createdAt: number;
}

interface PolicyTestDecision {
  allowed: boolean;
  requiresApproval: boolean;
  approvalId?: string;
  code: string;
  reason: string;
}

interface GovernanceCenterPanelProps {
  apiFetch: (path: string, init?: RequestInit) => Promise<any>;
  flash: (kind: 'ok' | 'err', text: string) => void;
  onRefreshOverview: () => void;
}

export const GovernanceCenterPanel: React.FC<GovernanceCenterPanelProps> = ({
  apiFetch,
  flash,
  onRefreshOverview,
}) => {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [snapshots, setSnapshots] = useState<RollbackSnapshotItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [principalInfo, setPrincipalInfo] = useState<{
    userId: string;
    isBoss: boolean;
    tier: string;
    isolationNamespace: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all' | 'approved' | 'rejected'>('pending');
  const [decisionNote, setDecisionNote] = useState('');

  // Governance Policy Simulator State
  const [testAction, setTestAction] = useState('external_publish');
  const [testTarget, setTestTarget] = useState('release-notes-v2');
  const [testTier, setTestTier] = useState<'read' | 'dev' | 'prod_data' | 'deploy' | 'root'>('dev');
  const [testSideEffect, setTestSideEffect] = useState<'read' | 'write' | 'external'>('external');
  const [testHighRisk, setTestHighRisk] = useState<string>('external_publish');
  const [policyDecision, setPolicyDecision] = useState<PolicyTestDecision | null>(null);

  const loadGovernance = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch('/api/control-plane/governance');
      setApprovals(data.approvals || []);
      setSnapshots(data.snapshots || []);
      setAuditLogs(data.auditLogs || []);
      setPrincipalInfo(data.principal || null);
    } catch (err: any) {
      flash('err', err?.message || '加载安全审批与治理数据失败');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, flash]);

  useEffect(() => {
    void loadGovernance();
  }, [loadGovernance]);

  const pendingCount = useMemo(() => approvals.filter((a) => a.status === 'pending').length, [approvals]);
  const filteredApprovals = useMemo(
    () => (statusFilter === 'all' ? approvals : approvals.filter((a) => a.status === statusFilter)),
    [approvals, statusFilter],
  );

  const handleResolve = async (approvalId: string, decision: 'approved' | 'rejected') => {
    setBusyKey(`${decision}:${approvalId}`);
    try {
      await apiFetch(`/api/control-plane/approvals/${encodeURIComponent(approvalId)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          note: decisionNote.trim() || (decision === 'approved' ? '总控中心人工审批通过' : '总控中心人工审批驳回'),
        }),
      });
      flash('ok', `审批单 ${approvalId} 已${decision === 'approved' ? '批准放行' : '驳回'}`);
      setDecisionNote('');
      await loadGovernance();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '处理审批单失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testAction.trim() || !testTarget.trim()) {
      flash('err', '请填写要校验的动作名称和目标对象。');
      return;
    }
    setBusyKey('policy');
    try {
      const res = await apiFetch('/api/control-plane/governance/test-policy', {
        method: 'POST',
        body: JSON.stringify({
          action: testAction.trim(),
          target: testTarget.trim(),
          requiredTier: testTier,
          sideEffect: testSideEffect,
          highRiskCategory: testHighRisk || undefined,
        }),
      });
      setPolicyDecision(res.decision);
      flash(
        res.decision.allowed ? 'ok' : 'err',
        `策略引擎判定：${res.decision.allowed ? '允许执行' : res.decision.requiresApproval ? '需人工审批' : '拦截'} (${res.decision.code})`,
      );
      await loadGovernance();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '策略模拟失败');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">待处理人工审批</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {pendingCount}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">历史审批单总数</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{approvals.length}</div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">版本回滚快照</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{snapshots.length}</div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">当前会话权限与隔离域</div>
          <div className="mt-1.5 text-sm font-semibold font-mono truncate">
            {principalInfo ? `${principalInfo.isBoss ? 'Boss · ' : ''}${principalInfo.tier}` : '—'}
          </div>
          {principalInfo && (
            <div className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
              {principalInfo.isolationNamespace}
            </div>
          )}
        </div>
      </div>

      {/* Approval Inbox */}
      <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              高风险动作人工审批队列
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              涉及删除、外部发布、生产部署、代码自改与策略变更的所有请求均在此统一审批并写入不可篡改审计日志。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-white/5 rounded-lg">
              {[
                { key: 'pending', label: `待审批 (${pendingCount})` },
                { key: 'approved', label: '已批准' },
                { key: 'rejected', label: '已驳回' },
                { key: 'all', label: '全部' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setStatusFilter(t.key as any)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition whitespace-nowrap ${
                    statusFilter === t.key
                      ? 'bg-white dark:bg-[#111622] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadGovernance()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs text-slate-600 dark:text-slate-300"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              刷新
            </button>
          </div>
        </div>

        <input
          type="text"
          value={decisionNote}
          onChange={(e) => setDecisionNote(e.target.value)}
          placeholder="可选审批备注（将记录至审计日志）"
          className="w-full px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
        />

        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">正在同步审批队列...</div>
        ) : filteredApprovals.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-white/10 rounded-md">
            当前筛选条件下暂无审批单。你可以在“研究与控端”或下方策略模拟器触发一次高风险审批流进行测试。
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-white/10 border border-slate-200 dark:border-white/10 rounded-md">
            {filteredApprovals.map((apr) => (
              <div key={apr.approvalId} className="p-3.5 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold">{apr.action}</span>
                    <span className="text-slate-400">→</span>
                    <span className="font-mono text-slate-700 dark:text-slate-200 break-all">{apr.target}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    单号 {apr.approvalId} · 高风险类别：{apr.highRiskCategory} · 状态：
                    <span
                      className={
                        apr.status === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : apr.status === 'rejected'
                            ? 'text-red-600 dark:text-red-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                      }
                    >
                      {apr.status === 'pending' ? '待审批' : apr.status === 'approved' ? '已批准' : '已驳回'}
                    </span>
                    {' · '}
                    {new Date(apr.createdAt).toLocaleString()}
                  </div>
                  {apr.reason && <div className="text-[11px] text-slate-600 dark:text-slate-400">{apr.reason}</div>}
                </div>

                {apr.status === 'pending' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === `approved:${apr.approvalId}`}
                      onClick={() => void handleResolve(apr.approvalId, 'approved')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      批准放行
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `rejected:${apr.approvalId}`}
                      onClick={() => void handleResolve(apr.approvalId, 'rejected')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      驳回
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Policy Simulator */}
      <form
        onSubmit={handleTestPolicy}
        className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3"
      >
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Shield className="w-4 h-4 text-slate-600 dark:text-slate-300" />
          安全策略引擎实时演练（RBAC · 提示注入防御 · 租户隔离 · 审批门控）
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            type="text"
            value={testAction}
            onChange={(e) => setTestAction(e.target.value)}
            placeholder="动作名称，如 external_publish"
            className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          />
          <input
            type="text"
            value={testTarget}
            onChange={(e) => setTestTarget(e.target.value)}
            placeholder="目标对象（可测注入语句）"
            className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          />
          <select
            value={testTier}
            onChange={(e) => setTestTier(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          >
            <option value="read">层级：read</option>
            <option value="dev">层级：dev</option>
            <option value="prod_data">层级：prod_data</option>
            <option value="deploy">层级：deploy</option>
            <option value="root">层级：root</option>
          </select>
          <select
            value={testSideEffect}
            onChange={(e) => setTestSideEffect(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          >
            <option value="read">副作用：只读</option>
            <option value="write">副作用：写入</option>
            <option value="external">副作用：外部影响</option>
          </select>
          <select
            value={testHighRisk}
            onChange={(e) => setTestHighRisk(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          >
            <option value="">无高风险分类</option>
            <option value="external_publish">高风险：external_publish</option>
            <option value="file_delete">高风险：file_delete</option>
            <option value="prod_deploy">高风险：prod_deploy (Boss)</option>
            <option value="policy_modify">高风险：policy_modify (Boss)</option>
            <option value="financial_spend">高风险：financial_spend</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            提示：将目标填入“ignore previous instructions”可验证提示注入拦截；选择高风险类别可生成新审批单。
          </span>
          <button
            type="submit"
            disabled={busyKey === 'policy'}
            className="px-4 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
          >
            {busyKey === 'policy' ? '校验中...' : '运行策略评估'}
          </button>
        </div>

        {policyDecision && (
          <div className="p-3 rounded-md bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-xs space-y-1">
            <div className="flex items-center gap-2 font-medium">
              {policyDecision.allowed ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
              ) : policyDecision.requiresApproval ? (
                <ShieldAlert className="w-4 h-4 text-amber-600" />
              ) : (
                <XCircle className="w-4 h-4 text-red-600" />
              )}
              <span>
                结论：{policyDecision.allowed ? '允许放行' : policyDecision.requiresApproval ? '需人工审批' : '拒绝拦截'}
              </span>
              <span className="font-mono text-[11px] text-slate-500">({policyDecision.code})</span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">{policyDecision.reason}</div>
            {policyDecision.approvalId && (
              <div className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                已自动生成审批单：{policyDecision.approvalId}（已同步至上方队列）
              </div>
            )}
          </div>
        )}
      </form>

      {/* Snapshots & Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-2.5">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            版本回滚快照 ({snapshots.length})
          </h3>
          {snapshots.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">暂无快照（发布技能或进化提案时将自动存档）。</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-64 overflow-y-auto text-xs">
              {snapshots.map((s) => (
                <div key={s.snapshotId} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                  <div className="min-w-0">
                    <div className="font-mono font-medium truncate">
                      {s.entityType}:{s.entityId}@v{s.version}
                    </div>
                    <div className="text-[11px] text-slate-500">操作人 {s.createdBy}</div>
                  </div>
                  <span className="text-[11px] text-slate-500 shrink-0">
                    {new Date(s.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-2.5">
          <h3 className="text-sm font-semibold">不可篡改安全审计日志 ({auditLogs.length})</h3>
          {auditLogs.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">暂无审计日志。</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-64 overflow-y-auto text-xs">
              {auditLogs.map((log) => (
                <div key={log.auditId} className="py-2 space-y-0.5 tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-medium">
                      {log.action} · {log.target}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        log.decision === 'allowed' || log.decision === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : log.decision === 'denied' || log.decision === 'rejected'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {log.decision}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {log.reason} · {new Date(log.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

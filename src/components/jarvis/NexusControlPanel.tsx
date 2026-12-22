import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Factory,
  Loader2,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { getStoredBridgeToken } from '../../services/jarvis/localDesktopBridge.ts';

type AutonomyLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

interface NexusStatusResp {
  success: boolean;
  version?: string;
  autonomyLevel?: AutonomyLevel;
  autonomyMeta?: { order: number; labelZh: string; descriptionZh: string };
  emergencyStopped?: boolean;
  metrics?: {
    totalEnvelopes: number;
    injectionsDetected: number;
    rejectedAtFactory: number;
    verifiedExecutions: number;
  };
}

interface RefineryStageReport {
  stage: number;
  name: string;
  status: 'passed' | 'sanitized' | 'escalated' | 'rejected';
  durationMs: number;
  detail: string;
}

interface NexusTraceRow {
  traceId: string;
  originKind: string;
  trustLevel: string;
  rawPreview: string;
  grade: 'S' | 'A' | 'B' | 'C' | 'REJECT';
  qualityScore: number;
  injectionDetected: boolean;
  riskScore: number;
  decisionMode: string;
  autonomyLevel: AutonomyLevel;
  executed: boolean;
  ok: boolean;
  verified: boolean;
  terminalStatus: string;
  summary: string;
  stageReports: RefineryStageReport[];
  createdAt: number;
}

interface DurableTaskRow {
  id: string;
  goal: string;
  status: string;
  ok: boolean;
  verified: boolean;
  needsHuman: boolean;
  summary: string;
  stepsExecuted: number;
  maxSteps: number;
  pendingConfirm?: {
    step: number;
    action: string;
    reason: string;
    riskTier: string;
  } | null;
  updatedAt: number;
}

const LEVELS: Array<{ id: AutonomyLevel; zh: string; en: string }> = [
  { id: 'L0', zh: 'L0 仅观察', en: 'L0 Observe' },
  { id: 'L1', zh: 'L1 仅建议', en: 'L1 Propose' },
  { id: 'L2', zh: 'L2 逐项确认', en: 'L2 Confirm' },
  { id: 'L3', zh: 'L3 契约自治', en: 'L3 Contract' },
  { id: 'L4', zh: 'L4 全托管', en: 'L4 Full' },
];

const STAGE_LABELS_ZH: Record<string, string> = {
  decontamination_firewall: '1 净污防注入',
  epistemic_anchoring: '2 信任锚定',
  prompt_dna_elevation: '3 Prompt DNA',
  heterogeneous_council_gate: '4 异家议会门',
  contract_compilation: '5 契约铸造',
  quality_gate_and_seal: '6 评级封签',
};

function buildHeaders(): Record<string, string> {
  const tok = getStoredBridgeToken();
  return {
    'Content-Type': 'application/json',
    ...(tok ? { 'X-Jarvis-Bridge-Token': tok } : {}),
  };
}

function gradeBadgeClass(grade: NexusTraceRow['grade']): string {
  switch (grade) {
    case 'S':
      return 'bg-emerald-900 text-emerald-50';
    case 'A':
      return 'bg-emerald-100 text-emerald-900 border border-emerald-200';
    case 'B':
      return 'bg-amber-50 text-amber-900 border border-amber-200';
    case 'C':
      return 'bg-orange-50 text-orange-900 border border-orange-200';
    default:
      return 'bg-red-100 text-[#8B251B] border border-red-200';
  }
}

export const NexusControlPanel: React.FC<{ lang: Language }> = ({ lang }) => {
  const isEn = lang === 'en';
  const [status, setStatus] = useState<NexusStatusResp | null>(null);
  const [traces, setTraces] = useState<NexusTraceRow[]>([]);
  const [tasks, setTasks] = useState<DurableTaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setErrorMsg('');
    try {
      const headers = buildHeaders();
      const [sRes, trRes, tkRes] = await Promise.all([
        fetch('/api/nexus/status', { credentials: 'include', headers }),
        fetch('/api/nexus/trace?limit=10', { credentials: 'include', headers }),
        fetch('/api/jarvis/tasks?limit=8', { credentials: 'include', headers }),
      ]);

      if (sRes.status === 401) {
        setAuthNeeded(true);
        setLoading(false);
        return;
      }
      setAuthNeeded(false);

      if (sRes.ok) {
        const sJson = (await sRes.json().catch(() => null)) as NexusStatusResp | null;
        if (sJson?.success) setStatus(sJson);
      }
      if (trRes.ok) {
        const trJson = await trRes.json().catch(() => null);
        if (Array.isArray(trJson?.traces)) setTraces(trJson.traces);
      }
      if (tkRes.ok) {
        const tkJson = await tkRes.json().catch(() => null);
        if (Array.isArray(tkJson?.tasks)) setTasks(tkJson.tasks);
      }
    } catch {
      setErrorMsg(isEn ? 'Unable to reach Nexus terminal right now.' : '暂时无法连接 Nexus 总控终端。');
    } finally {
      setLoading(false);
    }
  }, [isEn]);

  useEffect(() => {
    void loadAll();
    const id = window.setInterval(() => void loadAll(), 10_000);
    return () => window.clearInterval(id);
  }, [loadAll]);

  const handleToggleEmergencyStop = async () => {
    const nextOn = !status?.emergencyStopped;
    setBusyKey('kill');
    setErrorMsg('');
    try {
      const res = await fetch('/api/nexus/emergency-stop', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
        body: JSON.stringify({ on: nextOn }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(json?.error || (isEn ? 'Boss permission required.' : '需要 Boss 权限才能操作总控急停。'));
      } else {
        await loadAll();
      }
    } finally {
      setBusyKey('');
    }
  };

  const handleSetAutonomy = async (level: AutonomyLevel) => {
    setBusyKey(`lvl:${level}`);
    setErrorMsg('');
    try {
      const res = await fetch('/api/nexus/autonomy', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
        body: JSON.stringify({ level }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(json?.error || (isEn ? 'Boss permission required.' : '需要 Boss 权限才能调整自治等级旋钮。'));
      } else {
        await loadAll();
      }
    } finally {
      setBusyKey('');
    }
  };

  const handleTaskConfirm = async (taskId: string, approved: boolean) => {
    setBusyKey(`tk:${taskId}`);
    try {
      await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/confirm`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
        body: JSON.stringify({ approved }),
      });
      await loadAll();
    } finally {
      setBusyKey('');
    }
  };

  const handleTaskResume = async (taskId: string) => {
    setBusyKey(`tk:${taskId}`);
    try {
      await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/resume`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
      });
      await loadAll();
    } finally {
      setBusyKey('');
    }
  };

  const handleTaskCancel = async (taskId: string) => {
    setBusyKey(`tk:${taskId}`);
    try {
      await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
      });
      await loadAll();
    } finally {
      setBusyKey('');
    }
  };

  if (loading) {
    return (
      <section className="mt-7 rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/80 p-5 flex items-center gap-2 text-[13px] text-[var(--ink-stone)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{isEn ? 'Connecting to Nexus Sovereign Terminal…' : '正在连接 Nexus 主权总控终端…'}</span>
      </section>
    );
  }

  if (authNeeded) {
    return (
      <section className="mt-7 rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/80 p-5 text-[13px] text-[var(--ink-stone)]">
        {isEn
          ? 'Sign in to access the Nexus Control Terminal, Autonomy Dial, Emergency Stop, and Refinery Traces.'
          : '登录账号后即可使用 Nexus 主权总控终端、自治等级旋钮、一键急停总纽扣及炼造工厂审计回放。'}
      </section>
    );
  }

  const emergencyOn = Boolean(status?.emergencyStopped);
  const currentLevel = status?.autonomyLevel || 'L3';
  const metrics = status?.metrics || {
    totalEnvelopes: 0,
    injectionsDetected: 0,
    rejectedAtFactory: 0,
    verifiedExecutions: 0,
  };

  return (
    <section className="mt-8 space-y-5">
      {/* Header + Global "One Button" Emergency Stop */}
      <div className="rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5] p-5 shadow-[0_1px_2px_rgba(20,20,19,0.03)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[var(--ink-primary)]" />
              <h2 className="text-[15px] font-semibold tracking-tight text-[var(--ink-primary)]">
                {isEn ? 'NEXUS · Sovereign Terminal & Refinery Factory' : 'NEXUS · 主权总控终端与炼造工厂'}
              </h2>
              <span className="atelier-mono rounded-full border border-[var(--hairline-strong)] px-2 py-0.5 text-[10px] text-[var(--ink-archive)]">
                {status?.version || 'Gen 1'}
              </span>
            </div>
            <p className="text-[12.5px] text-[var(--ink-stone)]">
              {isEn
                ? 'Every input passes the 6-stage Refinery Factory before entering the Sovereign Brain.'
                : '万物先过唯一终端，入脑必经 6 道炼造工序，封签达标后方掌全局。'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--hairline-strong)] bg-white/70 px-3 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{isEn ? 'Refresh' : '刷新'}</span>
            </button>
            <button
              type="button"
              disabled={busyKey === 'kill'}
              onClick={() => void handleToggleEmergencyStop()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3.5 text-[12.5px] font-medium transition cursor-pointer disabled:opacity-50 ${
                emergencyOn
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-[#8B251B] text-white hover:bg-[#701D15]'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>
                {emergencyOn
                  ? isEn
                    ? 'Resume All'
                    : '解除急停'
                  : isEn
                    ? 'Emergency Stop'
                    : '一键急停总纽扣'}
              </span>
            </button>
          </div>
        </div>

        {emergencyOn && (
          <div className="mt-3 flex items-center gap-2 rounded-[8px] border border-red-200 bg-red-50/80 px-3 py-2 text-[12.5px] text-[#8B251B]">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {isEn
                ? 'GLOBAL KILL SWITCH ENGAGED — All Jarvis, computer-use, and browser actions are frozen.'
                : '全局总控急停已生效——所有贾维斯、控机引擎与浏览器写操作均已瞬间冻结。'}
            </span>
          </div>
        )}

        {errorMsg && (
          <p className="mt-3 rounded-[8px] bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-900">
            {errorMsg}
          </p>
        )}

        {/* Autonomy Dial L0–L4 */}
        <div className="mt-4 pt-4 border-t border-[var(--hairline)]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <span className="text-[12px] font-medium text-[var(--ink-primary)]">
              {isEn ? 'Autonomy Dial (L0–L4)' : '自治等级旋钮（L0–L4）'}
            </span>
            <span className="text-[11.5px] text-[var(--ink-archive)]">
              {status?.autonomyMeta?.descriptionZh || ''}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {LEVELS.map((lv) => {
              const active = lv.id === currentLevel;
              return (
                <button
                  key={lv.id}
                  type="button"
                  disabled={busyKey === `lvl:${lv.id}`}
                  onClick={() => void handleSetAutonomy(lv.id)}
                  className={`rounded-[7px] px-2 py-2 text-[11.5px] font-medium transition cursor-pointer border ${
                    active
                      ? 'bg-[var(--ink-primary)] text-[var(--bg-paper)] border-[var(--ink-primary)]'
                      : 'bg-white/75 text-[var(--ink-stone)] border-[var(--hairline)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {isEn ? lv.en : lv.zh}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Refinery KPI Strip */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: isEn ? 'Total Envelopes' : '过门信封总数', val: metrics.totalEnvelopes },
            { label: isEn ? 'Injections Blocked' : '检出注入拦截', val: metrics.injectionsDetected },
            { label: isEn ? 'Factory Rejected' : '工厂拦截未入脑', val: metrics.rejectedAtFactory },
            { label: isEn ? 'Verified Runs' : '机检核验完成', val: metrics.verifiedExecutions },
          ].map((m) => (
            <div
              key={m.label}
              className="rounded-[8px] border border-[var(--hairline)] bg-white/70 px-3 py-2.5"
            >
              <div className="text-[11px] text-[var(--ink-archive)]">{m.label}</div>
              <div className="atelier-mono mt-0.5 text-[18px] font-semibold text-[var(--ink-primary)]">
                {m.val}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Durable Computer-Use Tasks (Approval Gate / Resume / Cancel) */}
      {tasks.length > 0 && (
        <div className="rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/90 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--ink-primary)]" />
            <h3 className="text-[13.5px] font-medium text-[var(--ink-primary)]">
              {isEn ? 'Durable Background Tasks' : '持久后台任务与审批闸门'}
            </h3>
          </div>
          <div className="space-y-2">
            {tasks.map((t) => (
              <div
                key={t.id}
                className="rounded-[9px] border border-[var(--hairline)] bg-white/80 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[var(--ink-primary)]">{t.goal}</div>
                    <div className="text-[11.5px] text-[var(--ink-stone)] mt-0.5">{t.summary || t.status}</div>
                  </div>
                  <span className="atelier-mono shrink-0 rounded-[5px] border border-[var(--hairline)] px-2 py-0.5 text-[10.5px] text-[var(--ink-archive)]">
                    {t.status} · {t.stepsExecuted}/{t.maxSteps}
                  </span>
                </div>

                {t.status === 'awaiting_confirm' && t.pendingConfirm && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-amber-200 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-950">
                    <span>{t.pendingConfirm.reason}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyKey === `tk:${t.id}`}
                        onClick={() => void handleTaskConfirm(t.id, true)}
                        className="inline-flex items-center gap-1 rounded-[6px] bg-emerald-700 px-2.5 py-1 text-[11.5px] text-white cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{isEn ? 'Approve' : '授权执行'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `tk:${t.id}`}
                        onClick={() => void handleTaskConfirm(t.id, false)}
                        className="inline-flex items-center gap-1 rounded-[6px] bg-[#8B251B] px-2.5 py-1 text-[11.5px] text-white cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>{isEn ? 'Reject' : '拒绝'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {(t.status === 'paused' || t.status === 'awaiting_human') && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === `tk:${t.id}`}
                      onClick={() => void handleTaskResume(t.id)}
                      className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--ink-primary)] px-2.5 py-1 text-[11.5px] text-[var(--bg-paper)] cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      <span>{isEn ? 'Resume' : '断点续跑'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `tk:${t.id}`}
                      onClick={() => void handleTaskCancel(t.id)}
                      className="rounded-[6px] border border-[var(--hairline-strong)] px-2.5 py-1 text-[11.5px] text-[var(--ink-stone)] cursor-pointer"
                    >
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6-Stage Refinery Factory Audit Traces */}
      <div className="rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/90 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Factory className="h-4 w-4 text-[var(--ink-primary)]" />
            <h3 className="text-[13.5px] font-medium text-[var(--ink-primary)]">
              {isEn ? 'Refinery Factory Audit Traces' : '炼造工厂全链路回放（6 道工序）'}
            </h3>
          </div>
          <span className="text-[11px] text-[var(--ink-archive)]">
            {isEn ? 'Latest 10 envelopes' : '最近 10 条过门记录'}
          </span>
        </div>

        {traces.length === 0 ? (
          <p className="text-[12.5px] text-[var(--ink-archive)] py-4 text-center">
            {isEn ? 'No envelopes recorded yet.' : '暂无过门记录——向贾维斯下令后这里会实时展示 6 道炼造工序。'}
          </p>
        ) : (
          <div className="space-y-2">
            {traces.map((tr) => {
              const expanded = expandedTraceId === tr.traceId;
              return (
                <div
                  key={tr.traceId}
                  className="rounded-[9px] border border-[var(--hairline)] bg-white/80 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedTraceId(expanded ? null : tr.traceId)}
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#FAF9F5] transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`atelier-mono shrink-0 rounded-[5px] px-1.5 py-0.5 text-[10.5px] font-semibold ${gradeBadgeClass(tr.grade)}`}>
                        {tr.grade}
                      </span>
                      <span className="truncate text-[12.5px] text-[var(--ink-primary)]">{tr.rawPreview}</span>
                      {tr.injectionDetected && (
                        <span className="shrink-0 rounded-[4px] bg-red-100 px-1.5 py-0.5 text-[10px] text-[#8B251B]">
                          注入拦截
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--ink-archive)]">
                      {tr.verified && <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />}
                      <span className="atelier-mono">{tr.qualityScore}</span>
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-[var(--hairline)] bg-[#FAF9F5]/70 px-3 py-2.5 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {tr.stageReports.map((st) => (
                          <div
                            key={st.stage}
                            className="rounded-[6px] border border-[var(--hairline)] bg-white px-2.5 py-1.5 text-[11.5px]"
                          >
                            <div className="flex items-center justify-between gap-2 font-medium text-[var(--ink-primary)]">
                              <span>{STAGE_LABELS_ZH[st.name] || st.name}</span>
                              <span
                                className={`atelier-mono text-[10px] ${
                                  st.status === 'rejected'
                                    ? 'text-[#8B251B]'
                                    : st.status === 'sanitized' || st.status === 'escalated'
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {st.status}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--ink-stone)] leading-snug">{st.detail}</p>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11.5px] text-[var(--ink-stone)]">
                        {isEn ? 'Brain verdict: ' : '主脑裁决：'}
                        {tr.decisionMode} · {tr.summary}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

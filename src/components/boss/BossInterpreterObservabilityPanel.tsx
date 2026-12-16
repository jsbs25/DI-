import React, { useCallback, useEffect, useState } from 'react';
import { Activity, DollarSign, FileText, Languages, Loader2, Mic, RefreshCw, ShieldCheck } from 'lucide-react';

interface AdminInterpreterMetrics {
  generatedAt: string;
  activeSessions: number;
  totalSessions: number;
  activeUsers: number;
  todayAudioMinutes: number;
  todayEstimatedCostUsd: number;
  monthAudioMinutes: number;
  monthEstimatedCostUsd: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  errorRatePct: number;
  reconnectRatePct: number;
  recordingFailures: number;
  pdfFailures: number;
  pdfGeneratedCount: number;
  recordingsCount: number;
  activeSidecars: number;
  privacyNotice: string;
  availability: {
    openaiConfigured: boolean;
    geminiConfigured: boolean;
    deeplConfigured: boolean;
    libreTranslateConfigured: boolean;
    livekitConfigured: boolean;
  };
  guestTodayMinutes?: number;
  guestTodayCostUsd?: number;
  guestMonthMinutes?: number;
  guestMonthCostUsd?: number;
  todayTotalEstimatedCostUsd?: number;
  monthTotalEstimatedCostUsd?: number;
  byProvider: Array<{ provider: string; calls: number; audioMinutes: number; estimatedCostUsd: number }>;
  languagePairs: Array<{ pair: string; sessions: number }>;
  latencyBreakdown: Array<{ metric: string; samples: number; avgMs: number; maxMs: number }>;
  dailyTrend: Array<{ day: string; audioMinutes: number; costUsd: number }>;
}

interface GuestBreakerAdminState {
  guestBreaker: {
    date: string;
    capUsd: number | null;
    effectiveCapUsd: number | null;
    todayMinutes: number;
    todayCostUsd: number;
    remainingUsd: number | null;
    tripped: boolean;
    tripReason: string | null;
    manualTripped: boolean;
    sessionMinutesLimit: number;
    ipDailyMinutesLimit: number;
    guestSessionsToday: number;
    degradedSessionsToday: number;
  };
  retention: {
    retentionDays: number;
    lastPurgeAt: string | null;
    lastPurgedSessions: number;
    lastDryRunAt: string | null;
    lastDryRunSessions: number;
  };
}

interface Props {
  isZh: boolean;
  isLight: boolean;
}

export const BossInterpreterObservabilityPanel: React.FC<Props> = ({ isZh, isLight }) => {
  const [data, setData] = useState<AdminInterpreterMetrics | null>(null);
  const [breaker, setBreaker] = useState<GuestBreakerAdminState | null>(null);
  const [capInput, setCapInput] = useState<string>('');
  const [purgeResult, setPurgeResult] = useState<string | null>(null);
  const [breakerBusy, setBreakerBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/interpreter/admin/metrics', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setData(json);
      const bRes = await fetch('/api/interpreter/admin/guest-breaker', { credentials: 'include' });
      const bJson = await bRes.json().catch(() => null);
      if (bRes.ok && bJson?.guestBreaker) {
        setBreaker(bJson);
        setCapInput(bJson.guestBreaker.capUsd === null ? '' : String(bJson.guestBreaker.capUsd));
      }
    } catch (err: any) {
      setError(String(err?.message || 'Failed to load interpreter telemetry.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const postBreaker = useCallback(
    async (body: Record<string, unknown>) => {
      setBreakerBusy(true);
      try {
        const res = await fetch('/api/interpreter/admin/guest-breaker', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(body),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        setBreaker(json);
        setCapInput(json.guestBreaker.capUsd === null ? '' : String(json.guestBreaker.capUsd));
      } catch (err: any) {
        setError(String(err?.message || '操作失败'));
      } finally {
        setBreakerBusy(false);
      }
    },
    [],
  );

  const runPurge = useCallback(async (dryRun: boolean) => {
    if (!breaker) return;
    const days = breaker.retention.retentionDays || 90;
    if (!dryRun && !window.confirm(`真删 ${days} 天前已结束的同传会话？此操作不可恢复。`)) return;
    setBreakerBusy(true);
    try {
      const res = await fetch('/api/interpreter/admin/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ olderThanDays: days, dryRun }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setPurgeResult(
        dryRun
          ? `预演：${days} 天前已结束会话共 ${json.matchedSessions} 个（未删除）`
          : `已删除 ${json.deletedSessions} 个过期会话`,
      );
      void load();
    } catch (err: any) {
      setError(String(err?.message || '清理失败'));
    } finally {
      setBreakerBusy(false);
    }
  }, [breaker, load]);

  const cardClass = isLight
    ? 'rounded-xl border border-[var(--i2-card-border)] bg-[var(--i2-surface-elevated)] p-4 shadow-[var(--i2-shadow-xs)]'
    : 'rounded-xl border border-slate-800 bg-[#0D111A] p-4';
  const mutedClass = isLight ? 'text-[var(--i2-text-tertiary)]' : 'text-slate-400';
  const headingClass = isLight ? 'text-[var(--i2-text)]' : 'text-white';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={`text-xl font-semibold tracking-tight ${headingClass}`}>
            {isZh ? 'ONE INTERPRETER · 同声传译观测与成本控制' : 'ONE INTERPRETER · Observability & Cost Control'}
          </h1>
          <p className={`mt-1 text-xs ${mutedClass}`}>
            {isZh
              ? '实时会话指标、P95 延迟、音频分钟数、供应商成本与故障率（严格隐私隔离：不展示任何用户私人转写或录音内容）。'
              : 'Live session telemetry, P95 latency, audio minutes, provider costs, and failure rates (strictly privacy-preserving: never exposes private transcripts or audio).'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
            isLight
              ? 'border-[var(--i2-card-border)] bg-white text-slate-700 hover:bg-slate-50'
              : 'border-slate-700 bg-[#090C12] text-slate-200 hover:border-slate-500'
          }`}
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          <span>{isZh ? '刷新指标' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
          {error}
        </div>
      )}

      {data && (
        <>
          {/* Privacy Guarantee Notice */}
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${
              isLight
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{data.privacyNotice}</span>
          </div>

          {/* Primary KPI Row */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className={cardClass}>
              <div className={`flex items-center justify-between text-xs ${mutedClass}`}>
                <span>{isZh ? '活跃 / 总会话' : 'Active / Total Sessions'}</span>
                <Activity className="h-3.5 w-3.5" />
              </div>
              <div className={`mt-2 text-2xl font-semibold tabular-nums ${headingClass}`}>
                {data.activeSessions} <span className={`text-sm font-normal ${mutedClass}`}>/ {data.totalSessions}</span>
              </div>
              <div className={`mt-1 text-[11px] tabular-nums ${mutedClass}`}>
                {isZh ? `本月活跃用户 ${data.activeUsers} · Sidecar ${data.activeSidecars}` : `${data.activeUsers} active users · ${data.activeSidecars} LiveKit sidecars`}
              </div>
            </div>

            <div className={cardClass}>
              <div className={`flex items-center justify-between text-xs ${mutedClass}`}>
                <span>{isZh ? '音频分钟数 (今日 / 本月)' : 'Audio Minutes (Today / Month)'}</span>
                <Mic className="h-3.5 w-3.5" />
              </div>
              <div className={`mt-2 text-2xl font-semibold tabular-nums ${headingClass}`}>
                {data.todayAudioMinutes} <span className={`text-sm font-normal ${mutedClass}`}>/ {data.monthAudioMinutes} min</span>
              </div>
              <div className={`mt-1 text-[11px] tabular-nums ${mutedClass}`}>
                {isZh ? `录音 ${data.recordingsCount} 份 · PDF ${data.pdfGeneratedCount} 份` : `${data.recordingsCount} recordings · ${data.pdfGeneratedCount} PDFs`}
              </div>
            </div>

            <div className={cardClass}>
              <div className={`flex items-center justify-between text-xs ${mutedClass}`}>
                <span>{isZh ? '估算翻译成本 (本月)' : 'Est. Translation Cost (Month)'}</span>
                <DollarSign className="h-3.5 w-3.5" />
              </div>
              <div className={`mt-2 text-2xl font-semibold tabular-nums ${headingClass}`}>
                ${data.monthEstimatedCostUsd.toFixed(4)}
              </div>
              <div className={`mt-1 text-[11px] tabular-nums ${mutedClass}`}>
                {isZh
                  ? `今日登录 $${data.todayEstimatedCostUsd.toFixed(4)} · 游客 $${(data.guestTodayCostUsd ?? 0).toFixed(4)} · 合计 $${(data.todayTotalEstimatedCostUsd ?? data.todayEstimatedCostUsd).toFixed(4)}`
                  : `Today $${data.todayEstimatedCostUsd.toFixed(4)}`}
              </div>
            </div>

            <div className={cardClass}>
              <div className={`flex items-center justify-between text-xs ${mutedClass}`}>
                <span>{isZh ? '延迟 (均值 / P95)' : 'Latency (Avg / P95)'}</span>
                <Languages className="h-3.5 w-3.5" />
              </div>
              <div className={`mt-2 text-2xl font-semibold tabular-nums ${headingClass}`}>
                {data.avgLatencyMs} <span className={`text-sm font-normal ${mutedClass}`}>/ {data.p95LatencyMs} ms</span>
              </div>
              <div className={`mt-1 text-[11px] tabular-nums ${mutedClass}`}>
                {isZh
                  ? `错误率 ${data.errorRatePct}% · 重连率 ${data.reconnectRatePct}%`
                  : `Error ${data.errorRatePct}% · Reconnect ${data.reconnectRatePct}%`}
              </div>
            </div>
          </div>

          {/* F6 游客付费总额熔断 + C9 保留期 */}
          {breaker && (
            <div className={cardClass}>
              <h2 className={`mb-3 text-xs font-semibold uppercase tracking-wider ${mutedClass}`}>
                {isZh ? '游客付费总额熔断（免费文字翻译不限次）' : 'Guest Paid-Route Breaker'}
              </h2>
              <div className="grid gap-2 text-xs tabular-nums sm:grid-cols-4">
                <div>
                  <div className={mutedClass}>今日游客消费</div>
                  <div className={`mt-0.5 text-base font-semibold ${headingClass}`}>
                    ${breaker.guestBreaker.todayCostUsd.toFixed(4)}
                    <span className={`ml-1 text-xs font-normal ${mutedClass}`}>
                      / {breaker.guestBreaker.effectiveCapUsd === null ? '不限' : `$${breaker.guestBreaker.effectiveCapUsd.toFixed(2)}`} · {breaker.guestBreaker.todayMinutes.toFixed(1)} 分钟
                    </span>
                  </div>
                </div>
                <div>
                  <div className={mutedClass}>剩余额度</div>
                  <div className={`mt-0.5 text-base font-semibold ${headingClass}`}>
                    {breaker.guestBreaker.remainingUsd === null ? '不限次' : `$${breaker.guestBreaker.remainingUsd.toFixed(4)}`}
                  </div>
                </div>
                <div>
                  <div className={mutedClass}>状态</div>
                  <div className={`mt-0.5 text-base font-semibold ${breaker.guestBreaker.tripped ? 'text-rose-500' : 'text-emerald-500'}`}>
                    {breaker.guestBreaker.tripped
                      ? `已熔断降级（${breaker.guestBreaker.tripReason || ''}）`
                      : '正常'}
                  </div>
                </div>
                <div>
                  <div className={mutedClass}>今日游客会话 / 已降级</div>
                  <div className={`mt-0.5 text-base font-semibold ${headingClass}`}>
                    {breaker.guestBreaker.guestSessionsToday} / {breaker.guestBreaker.degradedSessionsToday}
                  </div>
                </div>
              </div>
              <p className={`mt-2 text-[11px] ${mutedClass}`}>
                单会话上限 {breaker.guestBreaker.sessionMinutesLimit || '不限'} 分钟 · 单 IP 上限{' '}
                {breaker.guestBreaker.ipDailyMinutesLimit || '不限'} 分钟/天 · 游客默认不限次，手动熔断后只降级免费文字翻译。
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <label className={mutedClass}>每日上限 $</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={capInput}
                  onChange={(e) => setCapInput(e.target.value)}
                  className={`w-24 rounded-lg border px-2 py-1.5 tabular-nums ${isLight ? 'border-[var(--i2-card-border)] bg-white' : 'border-slate-700 bg-[#090C12]'}`}
                />
                <button
                  type="button"
                  disabled={breakerBusy}
                  onClick={() => {
                    const v = Number(capInput);
                    if (!Number.isFinite(v) || v < 0) return;
                    if (v > 50 && !window.confirm(`每日上限 $${v} 超过 $50，确认？`)) return;
                    void postBreaker({ capUsd: v, confirmHighCap: v > 50 });
                  }}
                  className="rounded-lg border border-[var(--i2-card-border)] px-3 py-1.5 font-medium cursor-pointer disabled:opacity-50"
                >
                  保存上限
                </button>
                <button
                  type="button"
                  disabled={breakerBusy}
                  onClick={() => void postBreaker({ action: 'trip' })}
                  className="rounded-lg border border-rose-500/40 px-3 py-1.5 font-medium text-rose-500 cursor-pointer disabled:opacity-50"
                >
                  立即熔断
                </button>
                <button
                  type="button"
                  disabled={breakerBusy}
                  onClick={() => void postBreaker({ action: 'restore' })}
                  className="rounded-lg border border-emerald-500/40 px-3 py-1.5 font-medium text-emerald-500 cursor-pointer disabled:opacity-50"
                >
                  提前恢复今日额度
                </button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/40 pt-3 text-xs">
                <label className={mutedClass}>登录记录保留期</label>
                <select
                  value={breaker.retention.retentionDays}
                  disabled={breakerBusy}
                  onChange={(e) => void postBreaker({ retentionDays: Number(e.target.value) })}
                  className={`rounded-lg border px-2 py-1.5 ${isLight ? 'border-[var(--i2-card-border)] bg-white' : 'border-slate-700 bg-[#090C12]'}`}
                >
                  <option value={30}>30 天</option>
                  <option value={90}>90 天（默认）</option>
                  <option value={180}>180 天</option>
                  <option value={0}>永不过期</option>
                </select>
                <button
                  type="button"
                  disabled={breakerBusy}
                  onClick={() => void runPurge(true)}
                  className="rounded-lg border border-[var(--i2-card-border)] px-3 py-1.5 font-medium cursor-pointer disabled:opacity-50"
                >
                  预演清理（dry-run）
                </button>
                <button
                  type="button"
                  disabled={breakerBusy}
                  onClick={() => void runPurge(false)}
                  className="rounded-lg border border-rose-500/40 px-3 py-1.5 font-medium text-rose-500 cursor-pointer disabled:opacity-50"
                >
                  立即清理过期
                </button>
                <span className={mutedClass}>
                  上次清理：{breaker.retention.lastPurgeAt ? `${breaker.retention.lastPurgeAt.slice(0, 16).replace('T', ' ')} · ${breaker.retention.lastPurgedSessions} 个` : '暂无'}
                  {breaker.retention.lastDryRunAt
                    ? ` · 上次预演 ${breaker.retention.lastDryRunSessions} 个`
                    : ''}
                </span>
              </div>
              {purgeResult && <p className={`mt-2 text-[11px] ${mutedClass}`}>{purgeResult}</p>}
            </div>
          )}

          {/* Provider Readiness Matrix */}
          <div className={cardClass}>
            <h2 className={`mb-3 text-xs font-semibold uppercase tracking-wider ${mutedClass}`}>
              {isZh ? '引擎就绪状态' : 'Engine Readiness'}
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-5 text-xs">
              {[
                ['OpenAI Realtime (WebRTC)', data.availability.openaiConfigured],
                ['Gemini 4 Live Translate', data.availability.geminiConfigured],
                ['DeepL Fallback MT', data.availability.deeplConfigured],
                ['LibreTranslate', data.availability.libreTranslateConfigured],
                ['LiveKit SFU Sidecar', data.availability.livekitConfigured],
              ].map(([label, ready]) => (
                <div
                  key={String(label)}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 ${
                    isLight ? 'border-[var(--i2-card-border)] bg-[var(--i2-fill-secondary)]' : 'border-slate-800 bg-[#090C12]'
                  }`}
                >
                  <span className="truncate pr-2">{String(label)}</span>
                  <span className={`font-medium ${ready ? 'text-emerald-500' : mutedClass}`}>
                    {ready ? 'ON' : 'OFF'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Provider Cost Breakdown & Language Pairs */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={cardClass}>
              <h2 className={`mb-3 text-xs font-semibold uppercase tracking-wider ${mutedClass}`}>
                {isZh ? '按供应商统计用量与成本' : 'Usage & Cost by Provider'}
              </h2>
              {data.byProvider.length === 0 ? (
                <p className={`text-xs ${mutedClass}`}>{isZh ? '暂无音频计费记录。' : 'No audio usage recorded yet.'}</p>
              ) : (
                <div className="divide-y divide-slate-800/40 text-xs">
                  {data.byProvider.map((p, i) => (
                    <div key={i} className="flex items-center justify-between py-2 tabular-nums">
                      <span className="font-medium">{p.provider}</span>
                      <span className={mutedClass}>
                        {p.audioMinutes} min · ${Number(p.estimatedCostUsd || 0).toFixed(4)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={cardClass}>
              <h2 className={`mb-3 text-xs font-semibold uppercase tracking-wider ${mutedClass}`}>
                {isZh ? '热门语言对 & 失败计数' : 'Top Language Pairs & Failures'}
              </h2>
              <div className="mb-3 flex items-center gap-4 text-xs tabular-nums">
                <span className={mutedClass}>
                  <FileText className="mr-1 inline h-3.5 w-3.5" />
                  {isZh ? `PDF 失败: ${data.pdfFailures}` : `PDF failures: ${data.pdfFailures}`}
                </span>
                <span className={mutedClass}>
                  {isZh ? `录音失败: ${data.recordingFailures}` : `Recording failures: ${data.recordingFailures}`}
                </span>
              </div>
              {data.languagePairs.length === 0 ? (
                <p className={`text-xs ${mutedClass}`}>{isZh ? '暂无会话语言对数据。' : 'No session pairs yet.'}</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {data.languagePairs.map((lp, i) => (
                    <div
                      key={i}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 tabular-nums ${
                        isLight ? 'border-[var(--i2-card-border)]' : 'border-slate-800'
                      }`}
                    >
                      <span className="font-mono uppercase">{lp.pair}</span>
                      <span className={mutedClass}>{lp.sessions}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

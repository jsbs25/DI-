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
  byProvider: Array<{ provider: string; calls: number; audioMinutes: number; estimatedCostUsd: number }>;
  languagePairs: Array<{ pair: string; sessions: number }>;
  latencyBreakdown: Array<{ metric: string; samples: number; avgMs: number; maxMs: number }>;
  dailyTrend: Array<{ day: string; audioMinutes: number; costUsd: number }>;
}

interface Props {
  isZh: boolean;
  isLight: boolean;
}

export const BossInterpreterObservabilityPanel: React.FC<Props> = ({ isZh, isLight }) => {
  const [data, setData] = useState<AdminInterpreterMetrics | null>(null);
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
    } catch (err: any) {
      setError(String(err?.message || 'Failed to load interpreter telemetry.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
                {isZh ? `今日 $${data.todayEstimatedCostUsd.toFixed(4)}` : `Today $${data.todayEstimatedCostUsd.toFixed(4)}`}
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

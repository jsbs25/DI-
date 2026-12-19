import React, { useEffect, useState } from 'react';
import { Check, Eye, Globe, Loader2, Play, ShieldAlert, Square, X } from 'lucide-react';

export interface ComputerUseStepTraceView {
  stepIndex: number;
  phase: 'perceive' | 'decide' | 'confirm' | 'act' | 'verify';
  url: string;
  title: string;
  stateHash: string;
  diffSummary: string;
  screenshotBase64?: string;
  verified: boolean;
  evidence: string;
  timestamp: number;
}

export interface ComputerUseRunView {
  runId: string;
  goal: string;
  startUrl: string;
  currentUrl: string;
  status: 'perceiving' | 'deciding' | 'acting' | 'verifying' | 'waiting_confirm' | 'completed' | 'stopped' | 'failed';
  stepCount: number;
  maxSteps: number;
  pendingConfirm?: {
    stepIndex: number;
    prompt: string;
    action: { kind: string; targetLabel?: string; riskReason?: string };
  } | null;
  steps: ComputerUseStepTraceView[];
  finalSummary?: string;
  error?: string;
}

interface ComputerUseViewportDrawerProps {
  open: boolean;
  onClose: () => void;
  theme?: 'light' | 'dark';
  initialUrl?: string;
  initialGoal?: string;
}

const PHASE_LABELS: Array<{ key: string; num: string; label: string }> = [
  { key: 'perceiving', num: '01', label: '感知' },
  { key: 'deciding', num: '02', label: '判断' },
  { key: 'acting', num: '03', label: '动作' },
  { key: 'verifying', num: '04', label: '核验' },
];

/**
 * ONE Computer Use (M1) · On-Demand Slide-Out Visible Browser Viewport
 * Swiss Precision Instrument styling: pure hairlines, zero glowing orbs, explicit screen confirmation gate.
 */
export const ComputerUseViewportDrawer: React.FC<ComputerUseViewportDrawerProps> = ({
  open,
  onClose,
  theme = 'light',
  initialUrl = '',
  initialGoal = '',
}) => {
  const isDark = theme === 'dark';
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [goalInput, setGoalInput] = useState(initialGoal);
  const [activeRun, setActiveRun] = useState<ComputerUseRunView | null>(null);
  const [recentRuns, setRecentRuns] = useState<ComputerUseRunView[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const bgCls = isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const borderCls = isDark ? 'border-[#222226]' : 'border-[#E4E4E0]';
  const mutedCls = isDark ? 'text-[#8A8A8E]' : 'text-[#6B6B68]';

  useEffect(() => {
    if (!open) return;
    fetch('/api/agent-browser/computer-use/runs', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && Array.isArray(d.runs)) {
          setRecentRuns(d.runs);
          if (!activeRun && d.runs[0]) setActiveRun(d.runs[0]);
        }
      })
      .catch(() => {});
  }, [open]);

  // Live SSE stream subscription while a run is active
  useEffect(() => {
    if (!open || !activeRun?.runId) return;
    if (['completed', 'failed', 'stopped'].includes(activeRun.status)) return;
    const es = new EventSource(
      `/api/agent-browser/computer-use/runs/${encodeURIComponent(activeRun.runId)}/stream`,
      { withCredentials: true },
    );
    es.onmessage = (ev) => {
      try {
        const next = JSON.parse(ev.data) as ComputerUseRunView;
        setActiveRun(next);
      } catch {}
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [open, activeRun?.runId, activeRun?.status]);

  if (!open) return null;

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = urlInput.trim();
    if (!cleanUrl || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const normalizedUrl = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
      const res = await fetch('/api/agent-browser/computer-use/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({
          url: normalizedUrl,
          goal: goalInput.trim() || '打开并核查页面核心信息',
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || '启动失败，请确认已登录且网址有效');
      } else {
        setActiveRun(data.run);
        setRecentRuns((prev) => [data.run, ...prev.filter((r) => r.runId !== data.run.runId)].slice(0, 12));
      }
    } catch {
      setErrorMsg('网络异常，未能连接浏览器执行循环');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStop = async () => {
    if (!activeRun) return;
    try {
      const res = await fetch(`/api/agent-browser/computer-use/runs/${encodeURIComponent(activeRun.runId)}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (data?.ok && data.run) setActiveRun(data.run);
    } catch {}
  };

  const handleConfirm = async (approved: boolean) => {
    if (!activeRun) return;
    try {
      const res = await fetch(`/api/agent-browser/computer-use/runs/${encodeURIComponent(activeRun.runId)}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({ approved }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok && data.run) setActiveRun(data.run);
    } catch {}
  };

  const isRunning = Boolean(
    activeRun && !['completed', 'failed', 'stopped'].includes(activeRun.status),
  );
  const latestShot = activeRun?.steps.slice().reverse().find((s) => s.screenshotBase64)?.screenshotBase64;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label="ONE 浏览器实时执行视窗"
    >
      <div className="flex-1" onClick={onClose} />
      <aside
        className={`flex h-full w-full max-w-[460px] flex-col border-l ${borderCls} ${bgCls}`}
      >
        {/* Top Hairline Header */}
        <header className={`flex h-14 shrink-0 items-center justify-between border-b px-4 ${borderCls}`}>
          <div className="flex items-center gap-2 min-w-0">
            <Eye className="h-4 w-4 text-[#FF4F00]" strokeWidth={1.75} />
            <span className="text-[14.5px] font-semibold truncate">实时浏览器执行视窗</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭视窗"
            className={`flex h-9 w-9 items-center justify-center cursor-pointer ${mutedCls}`}
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Quick Launch Form */}
        <form onSubmit={handleStart} className={`shrink-0 border-b p-4 space-y-2.5 ${borderCls} ${surfaceCls}`}>
          <div className={`flex items-center gap-2 border px-3 h-10 ${borderCls} ${bgCls}`}>
            <Globe className={`h-3.5 w-3.5 shrink-0 ${mutedCls}`} />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="输入公开网址（如 https://example.com）"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="操作目标（如：提取页面正文与按钮结构）"
              className={`min-w-0 flex-1 h-9 border px-3 text-[12.5px] outline-none ${borderCls} ${bgCls}`}
            />
            <button
              type="submit"
              disabled={!urlInput.trim() || submitting}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 bg-[#FF4F00] px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-45 cursor-pointer"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              <span>执行</span>
            </button>
          </div>
          {errorMsg && <p className="text-[12px] text-[#FF4F00]">{errorMsg}</p>}
        </form>

        {/* Active Run Trace Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!activeRun ? (
            <div className={`border p-6 text-center space-y-1.5 ${borderCls}`}>
              <p className="text-[14px] font-medium">全程可见 · 随时可接管</p>
              <p className={`text-[12px] leading-relaxed ${mutedCls}`}>
                输入网址启动感知-判断-动作-核验循环，高风险提交或凭据字段会自动停下等待屏幕点击确认。
              </p>
            </div>
          ) : (
            <>
              {/* 4-Step Phase Bar */}
              <div className={`grid grid-cols-4 border ${borderCls} divide-x ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
                {PHASE_LABELS.map((p) => {
                  const active = activeRun.status === p.key;
                  return (
                    <div
                      key={p.key}
                      className={`px-2 py-2 text-center font-mono text-[11px] ${
                        active ? 'bg-[#FF4F00] text-white font-semibold' : mutedCls
                      }`}
                    >
                      {p.num} {p.label}
                    </div>
                  );
                })}
              </div>

              {/* Status & Stop/Takeover Control */}
              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className={`font-mono tabular-nums ${mutedCls}`}>
                  步数 {activeRun.stepCount}/{activeRun.maxSteps} · 状态 {activeRun.status}
                </span>
                {isRunning && (
                  <button
                    type="button"
                    onClick={() => void handleStop()}
                    className={`inline-flex h-8 items-center gap-1.5 border px-3 text-[12px] font-semibold text-[#FF4F00] cursor-pointer ${borderCls}`}
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>停止 / 接管</span>
                  </button>
                )}
              </div>

              {/* High-Risk Screen Confirmation Gate */}
              {activeRun.status === 'waiting_confirm' && activeRun.pendingConfirm && (
                <div className="border-2 border-[#FF4F00] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FF4F00]">
                    <ShieldAlert className="h-4 w-4" />
                    <span>高风险操作需屏幕点击确认</span>
                  </div>
                  <p className="text-[13px] leading-relaxed">{activeRun.pendingConfirm.prompt}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleConfirm(true)}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 bg-[#FF4F00] text-[12.5px] font-semibold text-white cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>屏幕确认执行</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConfirm(false)}
                      className={`h-9 flex-1 border text-[12.5px] font-medium cursor-pointer ${borderCls}`}
                    >
                      拒绝并停止
                    </button>
                  </div>
                </div>
              )}

              {/* Verification Screenshot Frame */}
              {latestShot && (
                <div className={`border overflow-hidden ${borderCls}`}>
                  <img
                    src={`data:image/png;base64,${latestShot}`}
                    alt={activeRun.currentUrl}
                    className="w-full h-auto block"
                  />
                </div>
              )}

              {/* Final Evidence Summary */}
              {activeRun.finalSummary && (
                <div className={`border p-3.5 text-[13px] leading-relaxed ${borderCls} ${surfaceCls}`}>
                  {activeRun.finalSummary}
                </div>
              )}

              {/* Step-by-Step Verification Trace */}
              <div className={`divide-y border-y ${borderCls} ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
                {activeRun.steps.map((step) => (
                  <div key={`${step.stepIndex}_${step.timestamp}`} className="py-3 space-y-1">
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-semibold text-[#FF4F00]">
                        STEP {String(step.stepIndex).padStart(2, '0')} · {step.phase.toUpperCase()}
                      </span>
                      <span className={mutedCls}>#{step.stateHash}</span>
                    </div>
                    <div className="text-[13px] font-medium truncate">{step.title}</div>
                    <div className={`text-[12px] leading-relaxed ${mutedCls}`}>{step.evidence}</div>
                    <div className={`text-[11.5px] ${mutedCls}`}>{step.diffSummary}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Recent Run Selector */}
          {recentRuns.length > 1 && (
            <div className="pt-2 space-y-2">
              <div className={`font-mono text-[11px] ${mutedCls}`}>最近轨迹</div>
              <div className={`divide-y border-y ${borderCls} ${isDark ? 'divide-[#222226]' : 'divide-[#E4E4E0]'}`}>
                {recentRuns.slice(0, 5).map((r) => (
                  <button
                    key={r.runId}
                    type="button"
                    onClick={() => setActiveRun(r)}
                    className="flex w-full items-center justify-between py-2 text-left text-[12.5px] cursor-pointer"
                  >
                    <span className="truncate pr-2">{r.goal || r.startUrl}</span>
                    <span className={`font-mono text-[11px] shrink-0 ${mutedCls}`}>{r.status}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, CircleAlert, Loader2, ShieldQuestion } from 'lucide-react';

/**
 * ONE AI Center · Muse Three-Layer Status System
 *
 * Layer 1 (Essentials): Calm single-line human status + elapsed duration.
 * Layer 2 (Process): Expandable step-by-step chronological breakdown.
 * Layer 3 (Under-the-Hood Audit): 1-click jump to live Execution Trace waterfall.
 */

export interface TimelineStep {
  step: number;
  tool?: string;
  status: 'running' | 'done' | 'failed' | 'confirm_required';
  label: string;
  durationMs?: number;
  detail?: string;
}

export interface TimelinePlanItem {
  tool?: string;
  label: string;
}

function formatDuration(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepIcon({ status }: { status: TimelineStep['status'] }) {
  if (status === 'running') {
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)]" aria-hidden="true" />;
  }
  if (status === 'done') {
    return <Check className="h-3.5 w-3.5 text-[var(--i2-success,#16a34a)]" aria-hidden="true" />;
  }
  if (status === 'confirm_required') {
    return <ShieldQuestion className="h-3.5 w-3.5 text-[var(--i2-warning,#d97706)]" aria-hidden="true" />;
  }
  return <CircleAlert className="h-3.5 w-3.5 text-[var(--i2-danger,#dc2626)]" aria-hidden="true" />;
}

export function TaskTimeline({
  steps,
  plan,
  isZh = true,
  compact = false,
  onInspectTrace,
}: {
  steps: TimelineStep[];
  plan?: TimelinePlanItem[];
  isZh?: boolean;
  compact?: boolean;
  onInspectTrace?: () => void;
}) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [showSteps, setShowSteps] = useState(!compact);
  const [elapsedSec, setElapsedSec] = useState(0);

  const runningStep = steps.find((s) => s.status === 'running');
  const isRunning = Boolean(runningStep);

  useEffect(() => {
    if (!isRunning) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Number(((Date.now() - started) / 1000).toFixed(1)));
    }, 200);
    return () => window.clearInterval(id);
  }, [isRunning, runningStep?.step]);

  if (!steps.length && !(plan && plan.length)) return null;

  const doneCount = steps.filter((s) => s.status === 'done').length;
  const latestLabel = runningStep?.label || steps[steps.length - 1]?.label || (isZh ? '正在执行…' : 'Working…');

  return (
    <div
      className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-glass-bg,var(--i2-surface))] px-3.5 py-2.5 backdrop-blur-[var(--i2-blur-md,16px)]"
      role="region"
      aria-label={isZh ? '任务执行进度' : 'Task progress'}
    >
      {/* Layer 1: Calm single-line summary */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowSteps((v) => !v)}
          aria-expanded={showSteps}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12.5px] cursor-pointer"
        >
          <StepIcon status={isRunning ? 'running' : steps.some((s) => s.status === 'failed') ? 'failed' : 'done'} />
          <span className="truncate font-medium text-[var(--i2-text)]">{latestLabel}</span>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
            {isRunning && elapsedSec > 0
              ? `${elapsedSec.toFixed(1)}s`
              : isZh
                ? `${doneCount}/${steps.length}`
                : `${doneCount}/${steps.length}`}
          </span>
          <ChevronDown
            className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--i2-text-tertiary)] transition-transform duration-150"
            style={{ transform: showSteps ? 'rotate(180deg)' : undefined }}
            aria-hidden="true"
          />
        </button>

        {/* Layer 3: Under-the-hood audit jump */}
        {onInspectTrace && (
          <button
            type="button"
            onClick={onInspectTrace}
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap"
          >
            <span>{isZh ? '底层追踪' : 'Trace'}</span>
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Layer 2: Chronological step breakdown */}
      {showSteps && (
        <div className="mt-2 border-t border-[var(--i2-border)] pt-2">
          {plan && plan.length > 0 && (
            <p className="mb-1.5 text-[11px] leading-relaxed text-[var(--i2-text-tertiary)]">
              {isZh ? '计划：' : 'Plan: '}
              {plan.map((p) => p.label).join(' → ')}
            </p>
          )}
          <ol className="space-y-1.5" role="list">
            {steps.map((s, i) => {
              const dur = formatDuration(s.durationMs);
              const hasDetail = Boolean(s.detail && s.detail.trim());
              const isOpen = Boolean(expanded[i]);
              return (
                <li key={`${s.step}-${i}`} role="listitem" className="text-[12px] leading-snug">
                  <div className="flex items-center gap-2">
                    <StepIcon status={s.status} />
                    <span
                      className={
                        s.status === 'failed'
                          ? 'text-[var(--i2-danger,#dc2626)]'
                          : s.status === 'running'
                            ? 'text-[var(--i2-text)]'
                            : 'text-[var(--i2-text-secondary)]'
                      }
                    >
                      {s.label}
                    </span>
                    {dur && (
                      <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                        {dur}
                      </span>
                    )}
                    {hasDetail && (
                      <button
                        type="button"
                        onClick={() => setExpanded((prev) => ({ ...prev, [i]: !prev[i] }))}
                        aria-expanded={isOpen}
                        aria-label={isZh ? '查看步骤结果摘要' : 'View step summary'}
                        className="shrink-0 rounded-full p-0.5 text-[var(--i2-text-tertiary)] transition-transform duration-150 cursor-pointer"
                        style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {hasDetail && isOpen && (
                    <p
                      className={`ml-6 mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-[var(--i2-text-tertiary)] ${
                        compact ? 'line-clamp-4' : ''
                      }`}
                    >
                      {s.detail}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}

/** 折叠版（Layer 1 默认安静呈现，点开看 Layer 2 步骤，点追踪看 Layer 3 底层瀑布） */
export function TaskTimelineCollapsible({
  steps,
  plan,
  isZh = true,
  onInspectTrace,
}: {
  steps: TimelineStep[];
  plan?: TimelinePlanItem[];
  isZh?: boolean;
  onInspectTrace?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);
  const total = formatDuration(totalMs);

  return (
    <div className="mt-2 border-t border-[var(--i2-border)]/70 pt-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 py-0.5 text-[11.5px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
        >
          <Check className="h-3 w-3 text-[var(--i2-success,#16a34a)]" aria-hidden="true" />
          <span>{isZh ? `已完成 ${steps.length} 个执行步骤` : `Completed ${steps.length} steps`}</span>
          {failed > 0 && (
            <span className="text-[var(--i2-danger,#dc2626)]">
              {isZh ? `· ${failed} 步异常` : `· ${failed} failed`}
            </span>
          )}
          {total && <span className="font-mono tabular-nums">· {total}</span>}
          <ChevronDown
            className="h-3 w-3 transition-transform duration-150"
            style={{ transform: open ? 'rotate(180deg)' : undefined }}
            aria-hidden="true"
          />
        </button>

        {onInspectTrace && (
          <button
            type="button"
            onClick={onInspectTrace}
            className="inline-flex items-center gap-0.5 text-[11px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            <span>{isZh ? '追踪' : 'Trace'}</span>
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2">
          <TaskTimeline steps={steps} plan={plan} isZh={isZh} onInspectTrace={onInspectTrace} />
        </div>
      )}
    </div>
  );
}

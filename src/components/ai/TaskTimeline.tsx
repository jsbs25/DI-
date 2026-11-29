import { useState } from 'react';
import { Check, ChevronDown, CircleAlert, Loader2, ShieldQuestion } from 'lucide-react';

/**
 * ONE NEXT §6.3 任务执行时间线：只渲染服务端真实 agent_step 事件派生的步骤，
 * 不模拟进度。状态/耗时/详情全部来自后端事件（durationMs/detail/plan）。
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
    return <Check className="h-3.5 w-3.5 text-[var(--i2-success,#34c759)]" aria-hidden="true" />;
  }
  if (status === 'confirm_required') {
    return <ShieldQuestion className="h-3.5 w-3.5 text-[var(--i2-warning,#ff9f0a)]" aria-hidden="true" />;
  }
  return <CircleAlert className="h-3.5 w-3.5 text-[var(--i2-danger,#ff3b30)]" aria-hidden="true" />;
}

export function TaskTimeline({
  steps,
  plan,
  isZh = true,
  compact = false,
}: {
  steps: TimelineStep[];
  plan?: TimelinePlanItem[];
  isZh?: boolean;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  if (!steps.length && !(plan && plan.length)) return null;

  return (
    <div
      className="rounded-[var(--i2-radius-card,18px)] border border-[var(--i2-glass-border,var(--i2-border))] bg-[var(--i2-glass-bg,var(--i2-surface))] px-3 py-2.5 shadow-[inset_0_1px_0_var(--i2-glass-highlight,rgba(255,255,255,0.5))] backdrop-blur-[var(--i2-blur-md,16px)]"
      role="list"
      aria-label={isZh ? '任务执行进度' : 'Task progress'}
    >
      {plan && plan.length > 0 && (
        <p className="mb-1.5 text-[11px] leading-relaxed text-[var(--i2-text-tertiary)]">
          {isZh ? '计划：' : 'Plan: '}
          {plan.map((p) => p.label).join(' → ')}
        </p>
      )}
      <ol className="space-y-1">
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
                      ? 'text-[var(--i2-danger,#ff3b30)]'
                      : s.status === 'running'
                        ? 'text-[var(--i2-text)]'
                        : 'text-[var(--i2-text-secondary)]'
                  }
                >
                  {s.label}
                </span>
                {dur && <span className="ml-auto shrink-0 tabular-nums text-[11px] text-[var(--i2-text-tertiary)]">{dur}</span>}
                {hasDetail && (
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => ({ ...prev, [i]: !prev[i] }))}
                    aria-expanded={isOpen}
                    aria-label={isZh ? '查看这一步的真实结果摘要' : 'View result summary'}
                    className="shrink-0 rounded-full p-0.5 text-[var(--i2-text-tertiary)] transition-transform duration-150"
                    style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              {hasDetail && isOpen && (
                <p className={`ml-6 mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[var(--i2-text-tertiary)] ${compact ? 'line-clamp-4' : ''}`}>
                  {s.detail}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 折叠版：挂在已完成消息气泡下方，默认收起，点开看完整执行过程。 */
export function TaskTimelineCollapsible({
  steps,
  plan,
  isZh = true,
}: {
  steps: TimelineStep[];
  plan?: TimelinePlanItem[];
  isZh?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);
  const total = formatDuration(totalMs);
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 py-0.5 text-[11px] text-[var(--i2-text-tertiary)]"
      >
        {isZh ? `执行过程 ${steps.length} 步` : `${steps.length} steps`}
        {failed > 0 && <span className="text-[var(--i2-danger,#ff3b30)]">{isZh ? `· ${failed} 步失败` : `· ${failed} failed`}</span>}
        {total && <span className="tabular-nums text-[var(--i2-text-tertiary)]">· {total}</span>}
        <ChevronDown
          className="h-3 w-3 transition-transform duration-150"
          style={{ transform: open ? 'rotate(180deg)' : undefined }}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="mt-1.5">
          <TaskTimeline steps={steps} plan={plan} isZh={isZh} />
        </div>
      )}
    </div>
  );
}

/**
 * ONE 3.0 — AI Center Unified Task Lifecycle & Cross-Module Context Bar
 * Distinguishes Planned -> Executing -> Verifying -> Succeeded / Failed states
 * with real tool traces, real measured duration, and user-authorized cross-module context.
 */

import React, { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Compass, Loader2, ShieldCheck } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  fetchUnifiedContext,
  updateUnifiedConsent,
  type AiTaskLifecycleStatus,
  type UnifiedConsentSettings,
} from '../../core/unifiedCore.ts';

export interface AiLifecycleStepSummary {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

interface AiTaskLifecycleBarProps {
  lang: Language;
  isStreaming: boolean;
  latestSteps?: AiLifecycleStepSummary[];
  latestModel?: string;
  latestDurationMs?: number;
  lastError?: string | null;
  onNavigateTab?: (tab: string) => void;
}

function deriveOverallStatus(
  isStreaming: boolean,
  steps: AiLifecycleStepSummary[],
  lastError?: string | null,
): AiTaskLifecycleStatus {
  if (lastError) return 'failed';
  if (steps.some((s) => s.status === 'error')) return 'failed';
  if (isStreaming) {
    const running = steps.find((s) => s.status === 'running');
    if (running && /verif|校验|验证/i.test(running.label)) return 'verifying';
    if (steps.length === 0) return 'planned';
    return 'executing';
  }
  if (steps.length > 0 && steps.every((s) => s.status === 'done')) return 'succeeded';
  return 'planned';
}

export const AiTaskLifecycleBar: React.FC<AiTaskLifecycleBarProps> = ({
  lang,
  isStreaming,
  latestSteps = [],
  latestModel,
  latestDurationMs,
  lastError,
  onNavigateTab,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';
  const [consent, setConsent] = useState<UnifiedConsentSettings | null>(null);
  const [toggling, setToggling] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchUnifiedContext().then((ctx) => {
      if (alive && ctx?.consent) setConsent(ctx.consent);
    });
    return () => {
      alive = false;
    };
  }, []);

  const overall = deriveOverallStatus(isStreaming, latestSteps, lastError);
  const hasActivity = isStreaming || latestSteps.length > 0 || Boolean(lastError);

  const stageLabel: Record<AiTaskLifecycleStatus, string> = isZh
    ? {
        planned: '就绪',
        executing: '执行工具中',
        verifying: '结果校验中',
        succeeded: '已验证完成',
        failed: '执行失败',
      }
    : isAr
      ? {
          planned: 'جاهز',
          executing: 'قيد التنفيذ',
          verifying: 'قيد التحقق',
          succeeded: 'تم التحقق',
          failed: 'فشل التنفيذ',
        }
      : {
          planned: 'Ready',
          executing: 'Executing',
          verifying: 'Verifying',
          succeeded: 'Verified',
          failed: 'Failed',
        };

  const handleToggleResearchContext = async () => {
    if (!consent || toggling) return;
    setToggling(true);
    const updated = await updateUnifiedConsent({
      shareResearchWithAi: !consent.shareResearchWithAi,
    });
    if (updated) setConsent(updated);
    setToggling(false);
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 py-1.5 text-[11px] text-[var(--qi-ink-muted)] sm:px-5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {hasActivity ? (
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              overall === 'failed'
                ? 'text-red-600 dark:text-red-400'
                : overall === 'succeeded'
                  ? 'text-[var(--qi-bronze)]'
                  : 'text-[var(--qi-ink)]'
            }`}
          >
            {overall === 'executing' || overall === 'verifying' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--qi-bronze)]" />
            ) : overall === 'failed' ? (
              <CircleAlert className="h-3.5 w-3.5" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            <span>{stageLabel[overall]}</span>
          </span>
        ) : (
          <span className="font-medium text-[var(--qi-ink)]">
            {isZh ? 'ONE 统一智能内核' : isAr ? 'نواة ONE الموحدة' : 'ONE Intelligence Core'}
          </span>
        )}

        {latestModel && (
          <>
            <span aria-hidden="true">·</span>
            <span className="truncate font-mono text-[10.5px]">{latestModel}</span>
          </>
        )}

        {typeof latestDurationMs === 'number' && latestDurationMs > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="qi-tabular font-mono text-[10.5px]">
              {latestDurationMs >= 1000
                ? `${(latestDurationMs / 1000).toFixed(1)}s`
                : `${Math.round(latestDurationMs)}ms`}
            </span>
          </>
        )}

        {latestSteps.length > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="qi-tabular">
              {latestSteps.filter((s) => s.status === 'done').length}/{latestSteps.length}{' '}
              {isZh ? '步骤' : isAr ? 'خطوات' : 'steps'}
            </span>
          </>
        )}

        {lastError && (
          <>
            <span aria-hidden="true">·</span>
            <span className="truncate max-w-[240px] text-red-600 dark:text-red-400">{lastError}</span>
          </>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {consent && (
          <button
            type="button"
            onClick={handleToggleResearchContext}
            disabled={toggling}
            className="inline-flex items-center gap-1 text-[11px] hover:text-[var(--qi-ink)] transition-colors cursor-pointer"
            title={
              isZh
                ? '切换是否授权 AI 引用研究中心报告上下文'
                : 'Toggle authorized Research context sharing'
            }
          >
            <ShieldCheck
              className={`h-3.5 w-3.5 ${
                consent.shareResearchWithAi ? 'text-[var(--qi-bronze)]' : 'text-[var(--qi-ink-subtle)]'
              }`}
            />
            <span>
              {isZh
                ? consent.shareResearchWithAi
                  ? '研究上下文已授权'
                  : '研究上下文已关'
                : consent.shareResearchWithAi
                  ? 'Research context on'
                  : 'Research context off'}
            </span>
          </button>
        )}

        {onNavigateTab && (
          <button
            type="button"
            onClick={() => onNavigateTab('research')}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--qi-ink)] hover:text-[var(--qi-bronze)] transition-colors cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>{isZh ? '深度研究' : isAr ? 'مركز البحث' : 'Research'}</span>
          </button>
        )}
      </div>
    </div>
  );
};

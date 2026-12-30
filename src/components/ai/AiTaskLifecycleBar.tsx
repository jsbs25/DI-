/**
 * ONE — AI Center Unified Task Lifecycle & Neural Telemetry Strip
 * Distinguishes Planned -> Executing -> Verifying -> Succeeded / Failed states
 * with real tool traces and real measured duration.
 */

import React, { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Loader2, ShieldCheck, X } from 'lucide-react';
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
  latestTask?: boolean;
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

let cachedConsent: UnifiedConsentSettings | null = null;
let consentFetchPromise: Promise<UnifiedConsentSettings | null> | null = null;

function loadConsentOnce(): Promise<UnifiedConsentSettings | null> {
  if (cachedConsent) return Promise.resolve(cachedConsent);
  if (!consentFetchPromise) {
    consentFetchPromise = fetchUnifiedContext()
      .then((ctx) => {
        if (ctx?.consent) {
          cachedConsent = ctx.consent;
          return ctx.consent;
        }
        return null;
      })
      .finally(() => {
        consentFetchPromise = null;
      });
  }
  return consentFetchPromise;
}

export const AiTaskLifecycleBar: React.FC<AiTaskLifecycleBarProps> = ({
  lang,
  isStreaming,
  latestTask,
  latestSteps = [],
  latestModel,
  latestDurationMs,
  lastError,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';
  const [consent, setConsent] = useState<UnifiedConsentSettings | null>(() => cachedConsent);
  const [toggling, setToggling] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const hasActivity = Boolean(
    isStreaming ||
      latestTask ||
      latestSteps.length > 0 ||
      lastError ||
      (typeof latestDurationMs === 'number' && latestDurationMs > 0),
  );
  const runSig = `${latestModel || ''}:${latestDurationMs || 0}:${latestSteps.length}:${lastError || ''}`;

  useEffect(() => {
    if (isStreaming || hasActivity) {
      setDismissed(false);
    }
  }, [isStreaming, runSig, hasActivity]);

  useEffect(() => {
    if (!hasActivity || consent) return;
    let alive = true;
    void loadConsentOnce().then((loaded) => {
      if (alive && loaded) setConsent(loaded);
    });
    return () => {
      alive = false;
    };
  }, [hasActivity, consent]);

  if (!isStreaming && (!hasActivity || dismissed)) {
    return null;
  }

  const overall = deriveOverallStatus(isStreaming, latestSteps, lastError);

  const stageLabel: Record<AiTaskLifecycleStatus, string> = isZh
    ? {
        planned: '准备推演',
        executing: '执行推理中',
        verifying: '结果校验中',
        succeeded: '已完成验证',
        failed: '执行失败',
      }
    : isAr
      ? {
          planned: 'جاري التحضير',
          executing: 'قيد التنفيذ',
          verifying: 'قيد التحقق',
          succeeded: 'تم التحقق',
          failed: 'فشل التنفيذ',
        }
      : {
          planned: 'Preparing',
          executing: 'Executing',
          verifying: 'Verifying',
          succeeded: 'Verified',
          failed: 'Failed',
        };

  const handleToggleWorkspaceContext = async () => {
    if (!consent || toggling) return;
    setToggling(true);
    const updated = await updateUnifiedConsent({
      sharePersonalOsWithAi: !consent.sharePersonalOsWithAi,
    });
    if (updated) {
      cachedConsent = updated;
      setConsent(updated);
    }
    setToggling(false);
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--bg-elevated)]/90 px-4 py-1.5 text-[11px] text-[var(--ink-stone)] sm:px-6"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${
            overall === 'failed'
              ? 'text-[var(--accent-vermilion)]'
              : overall === 'succeeded'
                ? 'text-[var(--accent-brass)]'
                : 'text-[var(--ink-primary)]'
          }`}
        >
          {isStreaming || overall === 'executing' || overall === 'verifying' ? (
            <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-brass)]" />
          ) : overall === 'failed' ? (
            <CircleAlert className="h-3 w-3" />
          ) : (
            <CheckCircle2 className="h-3 w-3" />
          )}
          <span>{stageLabel[overall]}</span>
        </span>

        {latestModel && (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <span className="atelier-mono max-w-[160px] truncate text-[10px] text-[var(--ink-archive)]">
              {latestModel}
            </span>
          </>
        )}

        {typeof latestDurationMs === 'number' && latestDurationMs > 0 && (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <span className="atelier-mono text-[10px] tabular-nums text-[var(--ink-archive)]">
              {latestDurationMs >= 1000
                ? `${(latestDurationMs / 1000).toFixed(1)}s`
                : `${Math.round(latestDurationMs)}ms`}
            </span>
          </>
        )}

        {latestSteps.length > 0 && (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <span className="atelier-mono text-[10px] tabular-nums text-[var(--ink-archive)]">
              {latestSteps.filter((s) => s.status === 'done').length}/{latestSteps.length}{' '}
              {isZh ? '步骤' : isAr ? 'خطوات' : 'steps'}
            </span>
          </>
        )}

        {lastError && (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <span className="max-w-[240px] truncate text-[var(--accent-vermilion)]">{lastError}</span>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        {consent && (
          <button
            type="button"
            onClick={handleToggleWorkspaceContext}
            disabled={toggling}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-stone)] transition-colors hover:text-[var(--ink-primary)] cursor-pointer"
            title={
              isZh
                ? '切换是否授权 AI 引用个人知识上下文'
                : 'Toggle authorized workspace context sharing'
            }
          >
            <ShieldCheck
              className={`h-3.5 w-3.5 ${
                consent.sharePersonalOsWithAi ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'
              }`}
            />
            <span>
              {isZh
                ? consent.sharePersonalOsWithAi
                  ? '工作区上下文已授权'
                  : '工作区上下文已关'
                : consent.sharePersonalOsWithAi
                  ? 'Workspace context on'
                  : 'Workspace context off'}
            </span>
          </button>
        )}

        {!isStreaming && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label={isZh ? '收起状态栏' : isAr ? 'إغلاق الشريط' : 'Dismiss status bar'}
            title={isZh ? '收起' : 'Dismiss'}
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--ink-archive)] transition-colors hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
};

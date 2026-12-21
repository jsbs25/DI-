/**
 * ONE 独一智声 · L1–L4 中央流转连线中枢 (Central Flow Conduit Hub)
 *
 * Renders the transparent engine architecture with crisp SVG hairlines connecting
 * the central real-time hub to all 4 real execution layers:
 *   L1 声学与语义缝合 -> L2 文档与导图编译 -> L3 自主引用溯源 -> L4 双语出版引擎
 *
 * Zero fake telemetry: conduits only animate/glow when the real corresponding stage
 * is actively running (`status === 'active'`), settle to calm accent when verified (`done`),
 * and stay quiet hairline when idle. Clicking L2/L3/L4 jumps straight to that engine panel.
 */
import React from 'react';
import {
  AudioWaveform,
  BookOpenCheck,
  FileText,
  Network,
} from 'lucide-react';
import type {
  CognitiveTab,
  PipelineStageState,
  PipelineTelemetryState,
} from './types.ts';

interface PipelineConduitHubProps {
  telemetry: PipelineTelemetryState;
  isLiveActive: boolean;
  onSelectStage: (stage: 'l1' | 'l2' | 'l3' | 'l4', targetTab?: CognitiveTab) => void;
}

interface StageMeta {
  key: 'l1' | 'l2' | 'l3' | 'l4';
  code: string;
  label: string;
  targetTab?: CognitiveTab;
  icon: React.ComponentType<{ className?: string }>;
  conduitEndX: number;
}

const STAGES: StageMeta[] = [
  { key: 'l1', code: 'L1', label: '声学与语义缝合', icon: AudioWaveform, conduitEndX: 125 },
  { key: 'l2', code: 'L2', label: '文档与导图编译', targetTab: 'document', icon: Network, conduitEndX: 375 },
  { key: 'l3', code: 'L3', label: '自主引用溯源', targetTab: 'citations', icon: BookOpenCheck, conduitEndX: 625 },
  { key: 'l4', code: 'L4', label: '双语出版引擎', icon: FileText, conduitEndX: 875 },
];

function strokeColorFor(stage: PipelineStageState): string {
  if (stage.status === 'active') return 'var(--nh-signal)';
  if (stage.status === 'done') return 'var(--nh-signal)';
  if (stage.status === 'error') return '#DC2626';
  return 'var(--nh-border-strong)';
}

function strokeOpacityFor(stage: PipelineStageState): number {
  if (stage.status === 'active') return 0.95;
  if (stage.status === 'done') return 0.48;
  if (stage.status === 'error') return 0.7;
  return 0.55;
}

export const PipelineConduitHub: React.FC<PipelineConduitHubProps> = ({
  telemetry,
  isLiveActive,
  onSelectStage,
}) => {
  const anyActive =
    isLiveActive ||
    telemetry.l1.status === 'active' ||
    telemetry.l2.status === 'active' ||
    telemetry.l3.status === 'active' ||
    telemetry.l4.status === 'active';

  return (
    <section
      aria-label="L1-L4 引擎全链路中央中枢"
      className="border-b border-[var(--nh-border)] bg-[var(--nh-surface)] px-3 sm:px-6 pt-2 pb-2.5 shrink-0 select-none"
    >
      <div className="max-w-[1440px] mx-auto">
        {/* Top Central Core Node + Branching SVG Hairline Conduits (Desktop & Tablet) */}
        <div className="hidden sm:flex flex-col items-center">
          <div className="inline-flex items-center gap-2 text-[11px] font-medium tracking-wide text-[var(--nh-ink-muted)]">
            <span
              className={`h-1.5 w-1.5 rounded-full transition-colors ${
                anyActive ? 'bg-[var(--nh-signal)]' : 'bg-[var(--nh-border-strong)]'
              }`}
            />
            <span className="font-semibold text-[var(--nh-ink)]">中央实时调度中枢</span>
            <span aria-hidden="true" className="text-[var(--nh-ink-subtle)]">·</span>
            <span className="tabular-nums text-[var(--nh-ink-subtle)]">
              {anyActive ? '并行认知管线运转中' : '待命 · 开口或输入即全链路联动'}
            </span>
          </div>

          {/* Crisp Hairline Conduit Fan (500,0 -> 4 parallel engine endpoints) */}
          <svg
            viewBox="0 0 1000 26"
            preserveAspectRatio="none"
            className="w-full h-[24px] overflow-visible pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <style>{`
                @keyframes oneConduitFlow {
                  from { stroke-dashoffset: 24; }
                  to { stroke-dashoffset: 0; }
                }
                .one-conduit-live {
                  stroke-dasharray: 5 5;
                  animation: oneConduitFlow 0.9s linear infinite;
                }
              `}</style>
            </defs>
            {STAGES.map((st) => {
              const state = telemetry[st.key];
              const isFlowing = state.status === 'active';
              const pathD = `M 500 2 C 500 16, ${st.conduitEndX} 10, ${st.conduitEndX} 24`;
              return (
                <g key={st.key}>
                  {/* Base hairline conduit */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={strokeColorFor(state)}
                    strokeOpacity={strokeOpacityFor(state)}
                    strokeWidth={isFlowing ? 1.5 : 1}
                  />
                  {/* Live energy stream overlay strictly when this engine stage is genuinely active */}
                  {isFlowing && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke="var(--nh-signal)"
                      strokeWidth={2}
                      strokeLinecap="round"
                      className="one-conduit-live"
                    />
                  )}
                  <circle
                    cx={st.conduitEndX}
                    cy={24}
                    r={isFlowing ? 2.6 : 1.8}
                    fill={strokeColorFor(state)}
                    fillOpacity={isFlowing ? 1 : 0.7}
                  />
                </g>
              );
            })}
            {/* Central stem junction dot */}
            <circle
              cx={500}
              cy={2}
              r={2.5}
              fill={anyActive ? 'var(--nh-signal)' : 'var(--nh-border-strong)'}
            />
          </svg>
        </div>

        {/* 4 Parallel Engine Nodes (Clickable Direct Controls) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {STAGES.map((st) => {
            const Icon = st.icon;
            const state = telemetry[st.key];
            const isActive = state.status === 'active';
            const isDone = state.status === 'done';

            return (
              <button
                key={st.key}
                type="button"
                onClick={() => onSelectStage(st.key, st.targetTab)}
                className={`group text-left px-3 py-2 rounded-xl border transition-all cursor-pointer flex items-center gap-2.5 min-w-0 ${
                  isActive
                    ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)]'
                    : isDone
                      ? 'border-[var(--nh-border-strong)] bg-[var(--nh-surface)] hover:border-[var(--nh-signal-border)]'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/60 hover:bg-[var(--nh-surface)] hover:border-[var(--nh-border-strong)]'
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[var(--nh-signal)] text-white'
                      : isDone
                        ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'bg-[var(--nh-surface)] text-[var(--nh-ink-muted)] border border-[var(--nh-border)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[12px] font-semibold text-[var(--nh-ink)] truncate">
                      <span className="font-mono text-[10px] text-[var(--nh-signal)] mr-1">{st.code}</span>
                      {st.label}
                    </span>
                    {typeof state.count === 'number' && state.count > 0 && (
                      <span className="font-mono tabular-nums text-[10px] font-semibold text-[var(--nh-signal)] shrink-0">
                        {state.count}
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 tabular-nums ${
                      isActive ? 'text-[var(--nh-signal)] font-medium' : 'text-[var(--nh-ink-subtle)]'
                    }`}
                  >
                    {state.detail}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

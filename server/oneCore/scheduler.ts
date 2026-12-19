/**
 * ONE CORE — Quota-Aware Autonomous Background Scheduler
 *
 * Runs low-overhead background maintenance without ever exhausting free quotas:
 * 1. Autonomous Evolution Cycle (zero external tokens): evaluates live error/latency drift,
 *    auto-applies bounded routing weight & A/B/C tier transitions with versioned rollback.
 * 2. Bounded Model Re-Test Probe (optional, strictly quota-guarded): at most 1 untested/flagged
 *    free model per 6-hour window, skipped immediately if aggregate daily usage exceeds the
 *    conservative free safety ceiling or if the model is in 429 cooldown.
 */

import { OneCoreStore } from './store.ts';
import { OneGate } from './gate.ts';
import { OneModelPool } from './pool.ts';
import { OneIntelligenceTest } from './benchmark.ts';
import { OneEvolution } from './evolution.ts';

export interface OneCoreSchedulerStatus {
  enabled: boolean;
  running: boolean;
  evolutionIntervalMs: number;
  probeIntervalMs: number;
  freeQuotaDailyCeiling: number;
  lastEvolutionTickAt: string | null;
  lastProbeTickAt: string | null;
  lastProbeModelId: string | null;
  skippedForQuotaCount: number;
  totalEvolutionTicks: number;
  totalProbeTicks: number;
  lastNote: string;
}

export class OneCoreScheduler {
  private timer: NodeJS.Timeout | null = null;
  private enabled = false;
  private running = false;
  private lastEvolutionTickAt: string | null = null;
  private lastProbeTickAt: string | null = null;
  private lastProbeEpochMs = 0;
  private lastProbeModelId: string | null = null;
  private skippedForQuotaCount = 0;
  private totalEvolutionTicks = 0;
  private totalProbeTicks = 0;
  private lastNote = 'Scheduler initialized (idle).';

  private readonly evolutionIntervalMs: number;
  private readonly probeIntervalMs: number;
  private readonly freeQuotaDailyCeiling: number;
  private readonly skipAutoDiscovery: boolean;

  constructor(
    private readonly store: OneCoreStore,
    private readonly gate: OneGate,
    private readonly pool: OneModelPool,
    private readonly benchmark: OneIntelligenceTest,
    private readonly evolution: OneEvolution,
    opts?: {
      evolutionIntervalMs?: number;
      probeIntervalMs?: number;
      freeQuotaDailyCeiling?: number;
      skipAutoDiscovery?: boolean;
    },
  ) {
    this.evolutionIntervalMs = opts?.evolutionIntervalMs ?? 15 * 60 * 1000; // 15 min
    this.probeIntervalMs = opts?.probeIntervalMs ?? 6 * 60 * 60 * 1000; // 6 hours
    this.freeQuotaDailyCeiling = opts?.freeQuotaDailyCeiling ?? 120; // conservative daily cap before background probes skip
    this.skipAutoDiscovery = Boolean(opts?.skipAutoDiscovery);
  }

  start(): OneCoreSchedulerStatus {
    if (this.enabled) return this.getStatus();
    this.enabled = true;
    this.lastNote = 'Background quota-aware scheduler active.';
    this.timer = setInterval(() => {
      void this.runTick({ allowProbe: true });
    }, this.evolutionIntervalMs);
    this.timer.unref();
    return this.getStatus();
  }

  stop(): OneCoreSchedulerStatus {
    this.enabled = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.lastNote = 'Scheduler paused by governor.';
    return this.getStatus();
  }

  getStatus(): OneCoreSchedulerStatus {
    return {
      enabled: this.enabled,
      running: this.running,
      evolutionIntervalMs: this.evolutionIntervalMs,
      probeIntervalMs: this.probeIntervalMs,
      freeQuotaDailyCeiling: this.freeQuotaDailyCeiling,
      lastEvolutionTickAt: this.lastEvolutionTickAt,
      lastProbeTickAt: this.lastProbeTickAt,
      lastProbeModelId: this.lastProbeModelId,
      skippedForQuotaCount: this.skippedForQuotaCount,
      totalEvolutionTicks: this.totalEvolutionTicks,
      totalProbeTicks: this.totalProbeTicks,
      lastNote: this.lastNote,
    };
  }

  /**
   * Executes one deterministic maintenance tick.
   * Safe for unit tests and manual governor triggers.
   */
  async runTick(opts?: { allowProbe?: boolean; forceProbeWindow?: boolean }): Promise<{
    evolutionChanged: boolean;
    probedModelId: string | null;
    skippedForQuota: boolean;
    note: string;
  }> {
    if (this.running) {
      return {
        evolutionChanged: false,
        probedModelId: null,
        skippedForQuota: false,
        note: 'Skipped overlapping tick while previous tick is running.',
      };
    }

    this.running = true;
    try {
      if (!this.skipAutoDiscovery) {
        this.pool.syncDiscoveredModels();
      }
      const evoRes = this.evolution.runAutonomousCycle({ force: true, actor: 'one_evolution:scheduler' });
      this.totalEvolutionTicks += 1;
      this.lastEvolutionTickAt = new Date().toISOString();

      let probedModelId: string | null = null;
      let skippedForQuota = false;

      const now = Date.now();
      const probeDue = Boolean(opts?.forceProbeWindow) || now - this.lastProbeEpochMs >= this.probeIntervalMs;

      if (opts?.allowProbe && probeDue) {
        const usage = this.store.getAggregateTodayUsage();
        if (usage.callsToday >= this.freeQuotaDailyCeiling) {
          skippedForQuota = true;
          this.skippedForQuotaCount += 1;
          this.lastNote = `Background benchmark probe skipped to protect free quota (${usage.callsToday}/${this.freeQuotaDailyCeiling} daily calls).`;
        } else {
          // Pick at most 1 flagged or untested enabled free model whose circuit is closed
          const candidates = this.pool.listModels().filter(
            (m) =>
              m.enabled &&
              m.isFree &&
              m.tier !== 'C' &&
              m.adapterType !== 'one_bridge' &&
              !this.gate.isCircuitOpen(m.id).open,
          );
          const target =
            candidates.find((m) => evoRes.modelsFlaggedForRetest.includes(m.id)) ||
            candidates.find((m) => !m.lastTestedAt) ||
            null;

          if (target) {
            // Run a compact 3-case low-cost health & truthfulness probe (uses only 3 calls max)
            await this.benchmark.evaluateModel({
              modelId: target.id,
              triggeredBy: 'one_scheduler:auto_probe',
              caseIds: [
                'truth_false_premise_nobel_math',
                'reason_exact_arithmetic_logic',
                'exec_strict_json_tool_args',
              ],
              applyRecommendedTier: true,
            });
            probedModelId = target.id;
            this.lastProbeModelId = target.id;
            this.lastProbeEpochMs = now;
            this.lastProbeTickAt = new Date().toISOString();
            this.totalProbeTicks += 1;
            this.lastNote = `Completed low-quota background probe on ${target.id}.`;
          } else {
            this.lastNote = evoRes.changed
              ? `Evolution applied policy v${evoRes.policy.version}.`
              : 'Evolution tick nominal; no untested models pending.';
          }
        }
      } else {
        this.lastNote = evoRes.changed
          ? `Evolution applied policy v${evoRes.policy.version}.`
          : 'Evolution tick completed cleanly.';
      }

      return {
        evolutionChanged: evoRes.changed,
        probedModelId,
        skippedForQuota,
        note: this.lastNote,
      };
    } finally {
      this.running = false;
    }
  }
}

/**
 * ONE MASTER ENGINE — Unified Deterministic Task Orchestrator
 *
 * Understands every incoming task and orchestrates:
 * 1. Deterministic task domain classification across 7 specialist domains + complexity estimation.
 * 2. Multi-factor candidate ranking using active ONE EVOLUTION policy weights (never blindly picks #1).
 * 3. Free/local model preference, context-window check, circuit health, user permissions & quota caps.
 * 4. Automatic failover via ONE GATE.
 * 5. Default dual-model cross-review via ONE COUNCIL on coding / research / reasoning tasks
 *    (and single-model fast lane for normal chat to conserve free quota).
 * 6. Real telemetry recording + periodic background autonomous evolution trigger.
 */

import crypto from 'node:crypto';
import {
  type MasterTaskRequest,
  type MasterTaskResult,
  type OneCoreDomain,
  type OneCoreModelProfile,
  type OneGateMessage,
} from './types.ts';
import { getSharedOneCoreStore, OneCoreStore } from './store.ts';
import { OneGate } from './gate.ts';
import { OneModelPool } from './pool.ts';
import { OneIntelligenceTest } from './benchmark.ts';
import { OneCouncil, shouldTriggerCouncilByDefault } from './council.ts';
import { OneEvolution } from './evolution.ts';
import { OneCoreScheduler } from './scheduler.ts';
import { OneCoreLoraExporter } from './loraExporter.ts';

export function classifyMasterTask(req: {
  prompt: string;
  history?: OneGateMessage[];
  mode?: string;
  domainHint?: OneCoreDomain;
  responseMimeType?: string;
}): { domain: OneCoreDomain; complexity: 'simple' | 'standard' | 'complex'; estimatedTokens: number } {
  const prompt = String(req.prompt || '').trim();
  const mode = String(req.mode || '').toLowerCase();
  const historyChars = (req.history || []).reduce((acc, h) => acc + String(h.content || '').length, 0);
  const totalChars = prompt.length + historyChars;
  const estimatedTokens = Math.max(1, Math.ceil(totalChars / 3.4));

  if (req.domainHint) {
    const complexity = totalChars > 2400 ? 'complex' : totalChars > 350 ? 'standard' : 'simple';
    return { domain: req.domainHint, complexity, estimatedTokens };
  }

  let domain: OneCoreDomain = 'speed_lightweight';
  if (
    mode === 'translate' ||
    mode === 'translation' ||
    /(translate|翻译|译成|阿拉伯语|阿语|ترجم|الترجمة|黎凡特|约旦口音)/i.test(prompt)
  ) {
    domain = 'translation';
  } else if (
    mode === 'code' ||
    mode === 'coding' ||
    /```|\b(typescript|javascript|python|sql|react|function|debug|refactor|bug|compile|algorithm|dockerfile|api endpoint)\b|写代码|重构|报错|调试|算法|源码/i.test(
      prompt,
    )
  ) {
    domain = 'coding';
  } else if (
    mode === 'research' ||
    /(research|compare sources|fact[- ]?check|citation|文献|调研|研究报告|资料分析|对比来源|查证|权威来源)/i.test(prompt)
  ) {
    domain = 'research';
  } else if (
    req.responseMimeType === 'application/json' ||
    /(call tool|json schema|extract json|tool call|工具调用|结构化提取)/i.test(prompt)
  ) {
    domain = 'tool_execution';
  } else if (totalChars > 6000) {
    domain = 'long_context';
  } else if (
    mode === 'reasoning' ||
    /(prove|proof|theorem|logic|puzzle|architecture|trade-?off|math|calculate|推理|证明|逻辑|数学|架构设计|复杂分析|深度分析)/i.test(
      prompt,
    )
  ) {
    domain = 'reasoning';
  }

  let complexity: 'simple' | 'standard' | 'complex' = 'simple';
  if (
    domain === 'coding' ||
    domain === 'research' ||
    domain === 'reasoning' ||
    totalChars > 1800 ||
    prompt.length > 260
  ) {
    complexity = prompt.length > 420 || totalChars > 3200 ? 'complex' : 'standard';
  }

  return { domain, complexity, estimatedTokens };
}

export class OneMasterEngine {
  private completedSinceEvolution = 0;

  constructor(
    private readonly store: OneCoreStore,
    private readonly gate: OneGate,
    private readonly pool: OneModelPool,
    private readonly council: OneCouncil,
    private readonly evolution: OneEvolution,
  ) {}

  /**
   * Deterministically ranks candidate models for a given domain & caller context.
   * Factors:
   *  - Verified domain leaderboard score (or conservative neutral prior 52 if untested)
   *  - Tier eligibility (Tier A > Tier B; Tier C strictly excluded)
   *  - Live circuit health & error rate
   *  - Measured TTFT latency (especially weighted for speed_lightweight)
   *  - Context window capacity vs estimated input tokens
   *  - Free & local model preference (zero-cost principle)
   */
  rankCandidates(params: {
    domain: OneCoreDomain;
    complexity: 'simple' | 'standard' | 'complex';
    estimatedTokens: number;
    callerRole: 'user' | 'governor';
    preferLocal?: boolean;
  }): Array<{ model: OneCoreModelProfile; score: number; reason: string }> {
    const policy = this.evolution.getActivePolicy();
    const w = policy.weights;
    const models = this.pool.listModels();

    const scored: Array<{ model: OneCoreModelProfile; score: number; reason: string }> = [];

    for (const m of models) {
      // Hard exclusions: isolated Tier C, disabled, paid models, missing role permission, open circuit
      if (!m.enabled || m.tier === 'C') continue;
      if (!m.isFree) continue;
      if (!m.allowedRoles.includes('all') && params.callerRole !== 'governor') continue;
      if (this.gate.isCircuitOpen(m.id).open) continue;
      if (m.contextWindow < params.estimatedTokens + 512) continue;

      const domainRec = this.store.getDomainScore(m.id, params.domain);
      const baseDomainScore = domainRec ? domainRec.score : m.tier === 'A' ? 66 : 50;

      const modelErrRate = m.totalCalls > 0 ? m.totalErrors / m.totalCalls : domainRec?.errorRate ?? 0;
      const reliabilityScore = Math.max(0, (1 - modelErrRate) * 100);

      const effectiveTtft = domainRec?.avgTtftMs || m.avgTtftMs || 900;
      const latencyScore = Math.max(0, Math.min(100, 100 - Math.max(0, effectiveTtft - 350) / 40));

      // Adjust latency emphasis upward for lightweight/fast tasks
      const latWeight = params.domain === 'speed_lightweight' ? w.latencyWeight * 1.65 : w.latencyWeight;

      let total =
        baseDomainScore * w.domainScoreWeight +
        reliabilityScore * w.reliabilityWeight +
        latencyScore * latWeight;

      // Tier bonus/penalty (Tier B restricted for high-complexity primary tasks when Tier A exists)
      if (m.tier === 'A') total += w.tierABonus;
      else if (m.tier === 'B') total += params.complexity === 'complex' ? w.tierBPenalty * 1.4 : w.tierBPenalty;

      // Native ONE Bridge translation specialist bonus for translation domain
      if (params.domain === 'translation' && m.adapterType === 'one_bridge') {
        total += 14;
      } else if (params.domain !== 'translation' && m.adapterType === 'one_bridge') {
        // Keep ONE Bridge dedicated to translation tasks
        continue;
      }

      // Free / local bonus (encourages zero-cost local inference when healthy)
      if (m.isLocal) {
        total += params.preferLocal ? w.freeLocalBonus * 2 : w.freeLocalBonus;
      }

      const rounded = Math.round(total * 10) / 10;
      scored.push({
        model: m,
        score: rounded,
        reason: `tier=${m.tier}, domain=${baseDomainScore}, rel=${Math.round(reliabilityScore)}%, ttft=${Math.round(effectiveTtft)}ms`,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  async executeTask(req: MasterTaskRequest): Promise<MasterTaskResult> {
    const requestId = `mc_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const startedAt = Date.now();
    const callerRole = req.callerRole || 'user';
    const classification = classifyMasterTask({
      prompt: req.prompt,
      history: req.history,
      mode: req.mode,
      domainHint: req.domainHint,
      responseMimeType: req.responseMimeType,
    });

    const ranked = this.rankCandidates({
      domain: classification.domain,
      complexity: classification.complexity,
      estimatedTokens: classification.estimatedTokens,
      callerRole,
      preferLocal: req.preferLocal,
    });

    if (ranked.length === 0) {
      return {
        ok: false,
        requestId,
        domain: classification.domain,
        complexity: classification.complexity,
        content: '',
        selectedModelId: 'none',
        provider: 'none',
        tier: 'C',
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        tokensIn: 0,
        tokensOut: 0,
        failoverCount: 0,
        council: { triggered: false },
        errorCode: 'upstream_error',
        errorMessage: 'No healthy free or local models are currently available in ONE CORE.',
      };
    }

    const willUseCouncil = shouldTriggerCouncilByDefault(
      classification.domain,
      classification.complexity,
      req.enableCouncil,
    );
    const hasReviewerAvailable = ranked.length >= 2;
    // When council will review the answer, buffer draft before streaming verified output (or stream directly when single-model fast lane!)
    const shouldStreamDirectly = Boolean(req.stream && req.onDelta && !(willUseCouncil && hasReviewerAvailable));

    const messages: OneGateMessage[] = [
      ...(req.history || []).slice(-12),
      { role: 'user', content: req.prompt },
    ];

    const primaryRes = await this.gate.invokeWithFailover(
      ranked.map((r) => r.model.id),
      {
        requestId,
        callerUserId: req.callerUserId,
        callerRole,
        domain: classification.domain,
        taskLabel: `master:${classification.domain}`,
        systemInstruction: req.systemInstruction,
        messages,
        maxTokens: req.maxTokens,
        responseMimeType: req.responseMimeType,
        stream: shouldStreamDirectly,
        timeoutMs: req.timeoutMs,
        signal: req.signal,
        onDelta: shouldStreamDirectly ? req.onDelta : undefined,
      },
    );

    const primaryProfile = this.store.getModel(primaryRes.modelId) || ranked[0].model;

    if (!primaryRes.ok) {
      this.store.recordRequestTrace({
        id: requestId,
        callerUserId: req.callerUserId,
        domain: classification.domain,
        taskLabel: req.mode || classification.domain,
        selectedModelId: primaryRes.modelId,
        provider: primaryRes.provider,
        tier: primaryProfile.tier,
        ok: false,
        ttftMs: primaryRes.ttftMs,
        totalMs: Date.now() - startedAt,
        tokensIn: primaryRes.tokensIn,
        tokensOut: primaryRes.tokensOut,
        retriesUsed: primaryRes.retriesUsed,
        failoverCount: primaryRes.failoverCount,
        councilUsed: false,
        errorCode: primaryRes.errorCode,
        errorMessage: primaryRes.errorMessage,
        createdAt: new Date().toISOString(),
      });
      this.maybeTriggerBackgroundEvolution();

      return {
        ok: false,
        requestId,
        domain: classification.domain,
        complexity: classification.complexity,
        content: '',
        selectedModelId: primaryRes.modelId,
        provider: primaryRes.provider,
        tier: primaryProfile.tier,
        ttftMs: primaryRes.ttftMs,
        totalMs: Date.now() - startedAt,
        tokensIn: primaryRes.tokensIn,
        tokensOut: primaryRes.tokensOut,
        failoverCount: primaryRes.failoverCount,
        council: { triggered: false },
        errorCode: primaryRes.errorCode,
        errorMessage: primaryRes.errorMessage,
      };
    }

    let finalContent = primaryRes.content;
    let totalTokensOut = primaryRes.tokensOut;
    let councilMeta: MasterTaskResult['council'] = { triggered: false };

    // ONE COUNCIL dual-model cross-review (default for coding / research / reasoning)
    if (willUseCouncil && hasReviewerAvailable && req.responseMimeType !== 'application/json') {
      const reviewOutcome = await this.council.runCrossReview({
        requestId,
        callerUserId: req.callerUserId,
        callerRole,
        domain: classification.domain,
        userPrompt: req.prompt,
        systemInstruction: req.systemInstruction,
        primaryModel: primaryProfile,
        primaryOutput: primaryRes.content,
        reviewerCandidates: ranked.map((r) => r.model),
        signal: req.signal,
      });

      finalContent = reviewOutcome.finalContent;
      totalTokensOut += reviewOutcome.extraTokens;
      councilMeta = {
        triggered: reviewOutcome.triggered,
        reviewerModelId: reviewOutcome.reviewerModelId,
        revised: reviewOutcome.revised,
        severity: reviewOutcome.severity,
        issuesFound: reviewOutcome.issuesFound,
      };
    }

    if (!shouldStreamDirectly && req.onDelta && finalContent) {
      req.onDelta(finalContent);
    }

    const totalMs = Math.max(1, Date.now() - startedAt);
    this.store.recordRequestTrace({
      id: requestId,
      callerUserId: req.callerUserId,
      domain: classification.domain,
      taskLabel: req.mode || classification.domain,
      selectedModelId: primaryProfile.id,
      provider: primaryProfile.provider,
      tier: primaryProfile.tier,
      ok: true,
      ttftMs: primaryRes.ttftMs,
      totalMs,
      tokensIn: primaryRes.tokensIn,
      tokensOut: totalTokensOut,
      retriesUsed: primaryRes.retriesUsed,
      failoverCount: primaryRes.failoverCount,
      councilUsed: Boolean(councilMeta.triggered),
      createdAt: new Date().toISOString(),
    });

    this.maybeTriggerBackgroundEvolution();

    return {
      ok: true,
      requestId,
      domain: classification.domain,
      complexity: classification.complexity,
      content: finalContent,
      selectedModelId: primaryProfile.id,
      provider: primaryProfile.provider,
      tier: primaryProfile.tier,
      ttftMs: primaryRes.ttftMs,
      totalMs,
      tokensIn: primaryRes.tokensIn,
      tokensOut: totalTokensOut,
      failoverCount: primaryRes.failoverCount,
      council: councilMeta,
    };
  }

  private maybeTriggerBackgroundEvolution(): void {
    this.completedSinceEvolution += 1;
    if (this.completedSinceEvolution >= 10) {
      this.completedSinceEvolution = 0;
      try {
        this.evolution.runAutonomousCycle({ actor: 'one_evolution:auto' });
      } catch {}
    }
  }
}

export interface OneCoreRuntime {
  store: OneCoreStore;
  gate: OneGate;
  pool: OneModelPool;
  benchmark: OneIntelligenceTest;
  council: OneCouncil;
  evolution: OneEvolution;
  master: OneMasterEngine;
  scheduler: OneCoreScheduler;
  loraExporter: OneCoreLoraExporter;
}

export function createOneCoreRuntime(dbPath?: string, autoDiscover = true): OneCoreRuntime {
  const store = dbPath ? new OneCoreStore(dbPath) : getSharedOneCoreStore();
  const gate = new OneGate(store);
  const pool = new OneModelPool(store);
  if (autoDiscover) {
    pool.syncDiscoveredModels();
  }
  const benchmark = new OneIntelligenceTest(store, gate);
  const council = new OneCouncil(store, gate);
  const evolution = new OneEvolution(store, pool);
  const master = new OneMasterEngine(store, gate, pool, council, evolution);
  const scheduler = new OneCoreScheduler(store, gate, pool, benchmark, evolution);
  const loraExporter = new OneCoreLoraExporter(store);
  return { store, gate, pool, benchmark, council, evolution, master, scheduler, loraExporter };
}

let sharedRuntime: OneCoreRuntime | null = null;
export function getOneCoreRuntime(): OneCoreRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createOneCoreRuntime(undefined, true);
    sharedRuntime.scheduler.start();
  }
  return sharedRuntime;
}

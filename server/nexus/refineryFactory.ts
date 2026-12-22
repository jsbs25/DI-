/**
 * NEXUS REFINERY FACTORY — Mandatory 6-Stage Pre-Brain Intelligence Foundry
 *
 * NO raw input enters the Sovereign Brain directly. Every NexusEnvelope passes through:
 *   Stage 1: Decontamination & Prompt-Injection Firewall (`jarvisSecurity.ts`)
 *   Stage 2: Epistemic Trust & Source Anchoring (separates directives vs untrusted data)
 *   Stage 3: Prompt DNA Elevation & Lane Triage (reuses `server/ai/tokenRefinery.ts`)
 *   Stage 4: Heterogeneous Council Gate Check (reuses `server/oneCore/council.ts`)
 *   Stage 5: Formal TaskContract Compilation (`jarvisTaskContract.ts`)
 *   Stage 6: Quality Grading (S / A / B / C / REJECT) + Cryptographic HMAC Seal
 *
 * Only artifacts passing the admission threshold (`admissibleToBrain = true`) receive a valid
 * admission for SovereignBrain execution; `REJECT` artifacts are blocked at the factory gate!
 */
import crypto from 'node:crypto';
import {
  createCleanTaintState,
  recordTaint,
  sanitizeUntrustedContent,
} from '../ai/jarvisSecurity.ts';
import { compileTaskContract, type TaskContract } from '../ai/jarvisTaskContract.ts';
import {
  classifyRefineryLane,
  prepareRefineryTurn,
  type RefineryExecutionTrack,
  type RefineryLane,
} from '../ai/tokenRefinery.ts';
import { shouldTriggerCouncilByDefault } from '../oneCore/council.ts';
import type { OneCoreDomain } from '../oneCore/types.ts';
import {
  hashPayload,
  signRefinedArtifactSeal,
  type EpistemicTrust,
  type NexusEnvelope,
  type RefinedArtifact,
  type RefineryGrade,
  type RefineryStageReport,
} from './nexusEnvelope.ts';

function mapRefineryLaneToCoreDomain(lane: RefineryLane): OneCoreDomain {
  switch (lane) {
    case 'coding':
      return 'coding';
    case 'research':
      return 'research';
    case 'reasoning':
      return 'reasoning';
    case 'writing':
      return 'long_context';
    default:
      return 'speed_lightweight';
  }
}

export interface RefineOptions {
  /** Skip tokenRefinery DB reads if running ultra-lightweight reflex path. */
  skipPromptDna?: boolean;
  /** Override max contract steps. */
  maxSteps?: number;
  /** Treat envelope as purely informational (never compile action contract). */
  dataOnly?: boolean;
}

export function refineThroughFactory(
  envelope: NexusEnvelope,
  opts: RefineOptions = {},
): RefinedArtifact {
  const stageReports: RefineryStageReport[] = [];
  const artifactId = `art_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const isExternal = envelope.trustLevel === 'untrusted_external';

  // ---------------- Stage 1: Decontamination & Prompt-Injection Firewall ----------------
  const s1Start = Date.now();
  const fw = sanitizeUntrustedContent(envelope.content, {
    source: `${envelope.originKind}:${envelope.moduleSource || 'nexus'}`,
    maxChars: isExternal ? 4000 : 2400,
    wrap: isExternal,
  });
  let taint = createCleanTaintState();
  for (const tag of envelope.taintTags) {
    taint = recordTaint(taint, tag, 0.15, []);
  }
  if (isExternal || fw.injectionDetected) {
    taint = recordTaint(taint, `${envelope.originKind}`, fw.riskScore, fw.signals);
  }
  stageReports.push({
    stage: 1,
    name: 'decontamination_firewall',
    status: fw.injectionDetected ? 'sanitized' : 'passed',
    durationMs: Math.max(1, Date.now() - s1Start),
    detail: fw.injectionDetected
      ? `检测到 ${fw.signals.length} 类注入特征（风险分 ${fw.riskScore}），已剥离危险指令并标记污点。`
      : isExternal
        ? '已为外部输入施加不可信随机 nonce 边界隔离。'
        : '净污检查通过。',
  });

  // ---------------- Stage 2: Epistemic Trust & Source Anchoring ----------------
  const s2Start = Date.now();
  const sourceHash = hashPayload(`${envelope.originKind}|${envelope.trustLevel}|${fw.rawFilteredText}`);
  let epistemicTrust: EpistemicTrust = 'unverified_claim';
  if (isExternal) {
    epistemicTrust = 'quarantined_data';
  } else if (envelope.originKind === 'daemon_receipt') {
    epistemicTrust = 'verified_fact';
  } else if (envelope.trustLevel === 'sovereign_owner') {
    epistemicTrust = 'owner_directive';
  } else if (envelope.trustLevel === 'verified_system') {
    epistemicTrust = 'verified_fact';
  }
  stageReports.push({
    stage: 2,
    name: 'epistemic_anchoring',
    status: isExternal ? 'sanitized' : 'passed',
    durationMs: Math.max(1, Date.now() - s2Start),
    detail: `信任锚定=${epistemicTrust}，哈希=${sourceHash.slice(0, 10)}`,
  });

  // ---------------- Stage 3: Prompt DNA Elevation & Lane Triage ----------------
  const s3Start = Date.now();
  let refineryLane: RefineryLane = 'fast_chat';
  let refineryTrack: RefineryExecutionTrack = 'fast_dna';
  let complexity: 'simple' | 'standard' | 'complex' = 'simple';
  let dnaRecipeIds: string[] = [];
  let dnaSystemDirective = '';

  try {
    if (opts.skipPromptDna) {
      const cls = classifyRefineryLane({ prompt: fw.rawFilteredText });
      refineryLane = cls.lane;
      complexity = cls.complexity;
    } else {
      const plan = prepareRefineryTurn({
        prompt: fw.rawFilteredText,
        isZh: true,
      });
      refineryLane = plan.lane;
      refineryTrack = plan.track;
      complexity = plan.complexity;
      dnaRecipeIds = plan.appliedDna.map((d) => d.id).slice(0, 4);
      dnaSystemDirective = String(plan.injectedDnaBlock || '').slice(0, 1600);
    }
    stageReports.push({
      stage: 3,
      name: 'prompt_dna_elevation',
      status: 'passed',
      durationMs: Math.max(1, Date.now() - s3Start),
      detail: `车间=${refineryLane}（${refineryTrack}），注入 DNA=${dnaRecipeIds.length} 条`,
    });
  } catch (err: any) {
    // Never fail hard if refinery SQLite is temporarily locked; degrade gracefully
    stageReports.push({
      stage: 3,
      name: 'prompt_dna_elevation',
      status: 'escalated',
      durationMs: Math.max(1, Date.now() - s3Start),
      detail: `DNA 降级直通：${String(err?.message || err).slice(0, 80)}`,
    });
  }

  // ---------------- Stage 4: Heterogeneous Council Gate ----------------
  const s4Start = Date.now();
  const coreDomain = mapRefineryLaneToCoreDomain(refineryLane);
  const councilRequired =
    !isExternal &&
    (shouldTriggerCouncilByDefault(coreDomain, complexity) ||
      refineryTrack === 'multi_elevate' ||
      (fw.injectionDetected && envelope.trustLevel === 'sovereign_owner'));
  const councilReason = councilRequired
    ? fw.injectionDetected
      ? '输入含注入风险特征，升级异家审查'
      : `域=${coreDomain}，复杂度=${complexity}，启用异家交叉审查`
    : undefined;
  stageReports.push({
    stage: 4,
    name: 'heterogeneous_council_gate',
    status: councilRequired ? 'escalated' : 'passed',
    durationMs: Math.max(1, Date.now() - s4Start),
    detail: councilRequired ? councilReason || '已标记需要异家议会审查' : '轻量通道，免议会审查',
  });

  // ---------------- Stage 5: Formal TaskContract Compilation ----------------
  const s5Start = Date.now();
  const shouldCompileContract =
    !opts.dataOnly &&
    !isExternal &&
    fw.rawFilteredText.trim().length >= 2 &&
    envelope.originKind !== 'daemon_receipt';
  let contract: TaskContract | null = null;
  let contractHash: string | null = null;
  if (shouldCompileContract) {
    contract = compileTaskContract(fw.rawFilteredText, { maxSteps: opts.maxSteps });
    contractHash = hashPayload(
      JSON.stringify({
        intent: contract.intentCategory,
        risk: contract.riskTier,
        post: contract.postConditions.map((p) => p.kind),
      }),
    );
  }
  stageReports.push({
    stage: 5,
    name: 'contract_compilation',
    status: contract ? 'passed' : 'sanitized',
    durationMs: Math.max(1, Date.now() - s5Start),
    detail: contract
      ? `契约=${contract.intentCategory}（风险=${contract.riskTier}，断言=${contract.postConditions.length} 条）`
      : isExternal
        ? '不可信外部数据严禁铸造执行契约（只读隔离）'
        : '纯数据/回执信号，无需铸造执行契约',
  });

  // ---------------- Stage 6: Quality Grading & Cryptographic Seal ----------------
  const s6Start = Date.now();
  const trimmed = fw.rawFilteredText.trim();
  let qualityScore = 88;
  let grade: RefineryGrade = 'A';
  let admissibleToBrain = true;
  let rejectionReason: string | undefined;

  if (!trimmed) {
    qualityScore = 0;
    grade = 'REJECT';
    admissibleToBrain = false;
    rejectionReason = '输入内容为空，工厂拒绝入脑。';
  } else if (isExternal && fw.injectionDetected && fw.riskScore >= 0.45) {
    qualityScore = Math.max(0, Math.round((1 - fw.riskScore) * 35));
    grade = 'REJECT';
    admissibleToBrain = false;
    rejectionReason = `检测到高危外部提示词注入（风险分 ${fw.riskScore}），工厂已拦截并禁止支配大脑。`;
  } else if (isExternal) {
    // External clean data may be read as quarantined data only (grade B, NOT allowed to drive commands)
    qualityScore = fw.injectionDetected ? 52 : 76;
    grade = fw.injectionDetected ? 'C' : 'B';
    admissibleToBrain = !fw.injectionDetected;
    if (!admissibleToBrain) {
      rejectionReason = `外部数据包含疑似指令注入（风险分 ${fw.riskScore}），已隔离拦截。`;
    }
  } else {
    // Owner or verified system signal
    if (fw.injectionDetected) qualityScore -= Math.round(fw.riskScore * 25);
    if (contract?.postConditions.length) qualityScore += 4;
    if (dnaRecipeIds.length > 0) qualityScore += 4;
    if (councilRequired) qualityScore += 3;
    if (envelope.originKind === 'daemon_receipt' || envelope.trustLevel === 'verified_system') qualityScore += 2;
    qualityScore = Math.max(0, Math.min(100, qualityScore));

    if (qualityScore >= 92) grade = 'S';
    else if (qualityScore >= 80) grade = 'A';
    else if (qualityScore >= 65) grade = 'B';
    else if (qualityScore >= 40) grade = 'C';
    else grade = 'REJECT';

    // Strict admission law: only S/A (or B for clean verified system fallback) may command the brain
    admissibleToBrain = grade === 'S' || grade === 'A' || (grade === 'B' && envelope.trustLevel === 'sovereign_owner');
    if (!admissibleToBrain) {
      rejectionReason = `工厂评级未达准入门槛（当前 ${grade} / ${qualityScore} 分），请澄清指令或清除风险内容后重试。`;
    }
  }

  stageReports.push({
    stage: 6,
    name: 'quality_gate_and_seal',
    status: admissibleToBrain ? 'passed' : 'rejected',
    durationMs: Math.max(1, Date.now() - s6Start),
    detail: admissibleToBrain
      ? `评级=${grade}（${qualityScore}分），已加盖工厂 HMAC 封签放行入脑`
      : `评级=${grade}（${qualityScore}分），拦截：${rejectionReason || '未达标'}`,
  });

  const refinerySeal = signRefinedArtifactSeal({
    artifactId,
    envelopeId: envelope.envelopeId,
    traceId: envelope.traceId,
    grade,
    qualityScore,
    admissibleToBrain,
    sourceHash,
    contractHash,
  });

  return {
    __brand: 'NEXUS_REFINED_ARTIFACT_V1',
    artifactId,
    envelopeId: envelope.envelopeId,
    traceId: envelope.traceId,
    userId: envelope.userId,
    isBoss: Boolean(envelope.isBoss),
    originKind: envelope.originKind,
    trustLevel: envelope.trustLevel,
    epistemicTrust,
    grade,
    qualityScore,
    admissibleToBrain,
    rejectionReason,
    sanitizedContent: trimmed,
    wrappedContent: fw.text,
    injectionDetected: fw.injectionDetected,
    riskScore: fw.riskScore,
    firewallSignals: fw.signals,
    taint,
    sourceHash,
    refineryLane,
    refineryTrack,
    dnaRecipeIds,
    dnaSystemDirective,
    councilRequired,
    councilReason,
    contract,
    contractHash,
    stageReports,
    createdAt: Date.now(),
    refinerySeal,
  };
}

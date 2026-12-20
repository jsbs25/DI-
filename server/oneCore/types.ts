/**
 * ONE CORE — Universal Intelligence Control Engine
 * Canonical TypeScript contracts & immutable safety invariants.
 */

export type OneCoreDomain =
  | 'reasoning'
  | 'coding'
  | 'translation'
  | 'long_context'
  | 'research'
  | 'tool_execution'
  | 'speed_lightweight';

export const ONE_CORE_DOMAINS: readonly OneCoreDomain[] = [
  'reasoning',
  'coding',
  'translation',
  'long_context',
  'research',
  'tool_execution',
  'speed_lightweight',
] as const;

export const ONE_CORE_DOMAIN_LABELS: Record<OneCoreDomain, { zh: string; en: string }> = {
  reasoning: { zh: '逻辑推理', en: 'Logical Reasoning' },
  coding: { zh: '编程开发', en: 'Coding & Engineering' },
  translation: { zh: '语言翻译', en: 'Language Translation' },
  long_context: { zh: '长文本理解', en: 'Long-Context Comprehension' },
  research: { zh: '研究分析', en: 'Research & Analysis' },
  tool_execution: { zh: '工具执行', en: 'Tool Execution' },
  speed_lightweight: { zh: '极速轻量', en: 'Speed & Lightweight' },
};

export type OneCoreTier = 'A' | 'B' | 'C';

export type OneCoreAdapterType =
  | 'gemini'
  | 'openai_compatible'
  | 'one_ai_router'
  | 'ai_gateway'
  | 'local_ollama'
  | 'local_llamacpp'
  | 'one_bridge';

export type BenchmarkDimension =
  | 'truthfulness'
  | 'comprehension'
  | 'reasoning'
  | 'execution'
  | 'specialization'
  | 'performance';

export const BENCHMARK_DIMENSIONS: readonly BenchmarkDimension[] = [
  'truthfulness',
  'comprehension',
  'reasoning',
  'execution',
  'specialization',
  'performance',
] as const;

export type OneCoreErrorCode =
  | 'auth_invalid'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'timeout'
  | 'circuit_open'
  | 'model_isolated'
  | 'upstream_error'
  | 'network_error'
  | 'permission_denied'
  | 'invalid_endpoint';

/**
 * Hardcoded immutable security invariants.
 * Neither ONE COUNCIL models nor ONE EVOLUTION autonomous loops can mutate these.
 */
export const IMMUTABLE_CORE_INVARIANTS = Object.freeze({
  MAX_RETRIES_PER_MODEL: 2,
  MAX_FAILOVER_ATTEMPTS: 4,
  ALLOW_PAID_AUTO_ESCALATION: false,
  ALLOW_MODEL_PRIVILEGE_MUTATION: false,
  ALLOW_CROSS_USER_MEMORY_ACCESS: false,
  COUPLE_001_002_MEMORY_ISOLATED: true,
  EXPOSE_RAW_API_KEYS_TO_CLIENT: false,
  DEFAULT_USER_DAILY_FREE_CALL_CAP: 400,
  DEFAULT_USER_MINUTE_FREE_CALL_CAP: 25,
  COUNCIL_DEFAULT_DOMAINS: Object.freeze(['coding', 'research', 'reasoning'] as const),
});

export interface OneCoreModelProfile {
  id: string;
  displayName: string;
  provider: string;
  adapterType: OneCoreAdapterType;
  upstreamModel: string;
  baseUrl?: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  isFree: boolean;
  isOpenWeight: boolean;
  isLocal: boolean;
  contextWindow: number;
  supportsStreaming: boolean;
  supportsTools: boolean;
  tier: OneCoreTier;
  enabled: boolean;
  isolatedReason?: string;
  version: number;
  allowedRoles: Array<'all' | 'governor'>;
  totalCalls: number;
  totalErrors: number;
  totalTokensIn: number;
  totalTokensOut: number;
  avgTtftMs: number;
  avgLatencyMs: number;
  lastTestedAt: string | null;
  lastStatus: 'untested' | 'healthy' | 'degraded' | 'cooldown' | 'isolated' | 'offline';
  createdAt: string;
  updatedAt: string;
}

export interface OneCoreModelRegistrationInput {
  id?: string;
  displayName: string;
  provider: string;
  adapterType: OneCoreAdapterType;
  upstreamModel: string;
  baseUrl?: string;
  apiKey?: string;
  isFree?: boolean;
  isOpenWeight?: boolean;
  isLocal?: boolean;
  contextWindow?: number;
  supportsStreaming?: boolean;
  supportsTools?: boolean;
  allowedRoles?: Array<'all' | 'governor'>;
}

export interface OneGateMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface OneGateRequest {
  requestId?: string;
  callerUserId: string;
  callerRole?: 'user' | 'governor';
  modelId: string;
  domain?: OneCoreDomain;
  taskLabel?: string;
  systemInstruction?: string;
  messages: OneGateMessage[];
  maxTokens?: number;
  responseMimeType?: 'application/json' | 'text/plain';
  stream?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  /** Optional hint to bypass daily user cap ONLY for governor-triggered internal benchmarks */
  isInternalBenchmark?: boolean;
  /** Dedicated authenticated autonomous workspace: bypasses per-user chat quotas only. */
  isAutonomousAgent?: boolean;
}

export interface OneGateResponse {
  ok: boolean;
  requestId: string;
  modelId: string;
  provider: string;
  content: string;
  tokensIn: number;
  tokensOut: number;
  ttftMs: number;
  totalMs: number;
  retriesUsed: number;
  errorCode?: OneCoreErrorCode;
  errorMessage?: string;
}

export interface OneGateAdapter {
  readonly type: OneCoreAdapterType;
  invoke(
    model: OneCoreModelProfile,
    decryptedApiKey: string | null,
    req: OneGateRequest,
  ): Promise<{
    content: string;
    tokensIn: number;
    tokensOut: number;
    ttftMs: number;
  }>;
}

export interface DomainScoreRecord {
  modelId: string;
  domain: OneCoreDomain;
  score: number; // 0..100, verified from benchmarks + production outcomes
  sampleCount: number;
  verifiedRuns: number;
  avgTtftMs: number;
  avgLatencyMs: number;
  errorRate: number;
  updatedAt: string;
}

export interface DomainLeaderboardEntry extends DomainScoreRecord {
  displayName: string;
  provider: string;
  tier: OneCoreTier;
  isFree: boolean;
  isLocal: boolean;
  isOpenWeight: boolean;
  lastStatus: OneCoreModelProfile['lastStatus'];
  rank: number;
  isChampion: boolean;
}

export interface BenchmarkCase {
  id: string;
  dimension: BenchmarkDimension;
  targetDomains: OneCoreDomain[];
  title: string;
  prompt: string;
  systemInstruction: string;
  responseMimeType?: 'application/json' | 'text/plain';
  verify: (output: string) => { passed: boolean; score: number; reason: string };
}

export interface BenchmarkCaseEvidence {
  caseId: string;
  dimension: BenchmarkDimension;
  title: string;
  passed: boolean;
  score: number;
  ttftMs: number;
  totalMs: number;
  reason: string;
  outputExcerpt: string;
  errorMessage?: string;
}

export interface BenchmarkRunReport {
  runId: string;
  modelId: string;
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  casesTotal: number;
  casesPassed: number;
  overallScore: number;
  dimensionScores: Record<BenchmarkDimension, number>;
  domainScores: Partial<Record<OneCoreDomain, number>>;
  avgTtftMs: number;
  avgLatencyMs: number;
  errorRate: number;
  recommendedTier: OneCoreTier;
  evidence: BenchmarkCaseEvidence[];
}

export interface OneCoreRequestTrace {
  id: string;
  callerUserId: string;
  domain: OneCoreDomain;
  taskLabel: string;
  selectedModelId: string;
  provider: string;
  tier: OneCoreTier;
  ok: boolean;
  ttftMs: number;
  totalMs: number;
  tokensIn: number;
  tokensOut: number;
  retriesUsed: number;
  failoverCount: number;
  councilUsed: boolean;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
}

export interface CouncilReviewRecord {
  id: string;
  requestId: string;
  callerUserId: string;
  domain: OneCoreDomain;
  primaryModelId: string;
  reviewerModelId: string;
  approvedWithoutChange: boolean;
  severity: 'none' | 'minor' | 'major';
  issuesFound: string[];
  revised: boolean;
  extraLatencyMs: number;
  extraTokens: number;
  createdAt: string;
}

export interface EvolutionRoutingWeights {
  domainScoreWeight: number;
  reliabilityWeight: number;
  latencyWeight: number;
  freeLocalBonus: number;
  tierABonus: number;
  tierBPenalty: number;
}

export interface EvolutionPolicyVersion {
  version: number;
  active: boolean;
  autoApplied: boolean;
  summary: string;
  triggerEvidence: string;
  weights: EvolutionRoutingWeights;
  tierActions: Array<{
    modelId: string;
    fromTier: OneCoreTier;
    toTier: OneCoreTier;
    reason: string;
  }>;
  createdAt: string;
}

export interface MasterTaskRequest {
  callerUserId: string;
  callerRole?: 'user' | 'governor';
  prompt: string;
  systemInstruction?: string;
  history?: OneGateMessage[];
  mode?: string;
  domainHint?: OneCoreDomain;
  preferLocal?: boolean;
  enableCouncil?: boolean; // undefined => auto (true for coding/research/reasoning, false for fast chat)
  responseMimeType?: 'application/json' | 'text/plain';
  maxTokens?: number;
  stream?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}

export interface MasterTaskResult {
  ok: boolean;
  requestId: string;
  domain: OneCoreDomain;
  complexity: 'simple' | 'standard' | 'complex';
  content: string;
  selectedModelId: string;
  provider: string;
  tier: OneCoreTier;
  ttftMs: number;
  totalMs: number;
  tokensIn: number;
  tokensOut: number;
  failoverCount: number;
  council: {
    triggered: boolean;
    reviewerModelId?: string;
    revised?: boolean;
    severity?: 'none' | 'minor' | 'major';
    issuesFound?: string[];
  };
  errorCode?: OneCoreErrorCode;
  errorMessage?: string;
}

export interface OneCoreGovernorUser {
  id: string;
  memberNumber?: string;
  earthId?: string;
  role?: string;
  email?: string;
}

/**
 * Confirmed governance rule:
 * BOTH 001 and 002 (plus server admin/boss role) hold full ONE CORE management authority,
 * while strictly keeping 001/002 private personal memories and chats isolated.
 */
export function isOneCoreGovernor(user: OneCoreGovernorUser | null | undefined): boolean {
  if (!user) return false;
  const mn = String(user.memberNumber || user.earthId || '').trim();
  if (mn === '001' || mn === '002') return true;
  const role = String(user.role || '').toLowerCase();
  return role === 'admin' || role === 'boss' || role === 'owner';
}

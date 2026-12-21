/**
 * ONE-ULI Frontend API Client
 * Connects UI strictly to backend /api/uli/* orchestration endpoints.
 * UI handles display, interaction & feedback only — zero model routing in browser.
 */
import { sovereignInterpreterFetch } from '../../components/interpreter/sovereign/types.ts';

export type UliConnectivityTier = 'full_offline' | 'weak_network' | 'online_enhanced';

export interface UliCapabilityItem {
  capability: string;
  tier: UliConnectivityTier;
  availableNow: boolean;
  runtime: string;
  evidence: string;
}

export interface UliRouterModelItem {
  descriptor: {
    id: string;
    name: string;
    kind: string;
    provider: string;
    version: string;
    connectivityTier: UliConnectivityTier;
    supportedLanguages: string[];
    license: {
      spdxId: string;
      commercialAllowed: boolean;
      modificationAllowed: boolean;
      attributionRequired: boolean;
      notes?: string;
    };
    estimatedCostUsdPer1kUnits: number;
  };
  available: boolean;
  latencyPercentiles: {
    count: number;
    p50Ms: number;
    p90Ms: number;
    p95Ms: number;
    p99Ms: number;
  };
  totalCalls: number;
  totalErrors: number;
  totalEstimatedCostUsd: number;
}

export interface UliStatusResponse {
  ok: boolean;
  engine: string;
  version: string;
  localCapabilities: {
    probedAtIso: string;
    ollamaReachable: boolean;
    ollamaModels: string[];
    onnxRuntimeInstalled: boolean;
    sherpaZhEnWeightsPresent: boolean;
    tesseractOcrInstalled: boolean;
    pdfJsInstalled: boolean;
    capabilities: UliCapabilityItem[];
  };
  routerRegistry: {
    models: UliRouterModelItem[];
    benchmarkRecords: Array<{
      modelId: string;
      languagePair: string;
      qualityScore: number;
      benchmarkVersion: string;
      sampleCount: number;
    }>;
  };
  knowledgeStats: {
    totalRecords: number;
    approvedRecords: number;
    pendingReviewRecords: number;
    snapshotCount: number;
    latestSnapshotVersion: number;
  };
  retentionPolicy: {
    rawAudioMaxRetentionHours: number;
    transcriptRetentionDays: number;
    guestPersistentStorageAllowed: boolean;
  };
  telemetry: {
    latencies: Record<string, { count: number; p50Ms: number; p90Ms: number; p95Ms: number; p99Ms: number }>;
    counters: Record<string, number>;
    memoryRssMb: number;
  };
}

export interface UliMorphemeItem {
  surface: string;
  normalized: string;
  proclitics: string[];
  stem: string;
  enclitics: string[];
  root: string | null;
  patternWazn: string | null;
  pos: string;
  tenseAspect?: string;
  personNumberGender?: string;
  negated?: boolean;
  msaEquivalent?: string;
  diacritizedHint?: string;
  g2pPhonetic?: string;
  homographCandidates?: Array<{ diacritized: string; glossZh: string; pos: string }>;
}

export interface UliUsirPayload {
  id: string;
  sourceText: string;
  sourceLanguage: string;
  detectedDialect: string;
  dialectConfidence: number;
  codeSwitchedLanguages: string[];
  msaNormalizedText?: string;
  negation: {
    hasNegation: boolean;
    isDoubleNegation: boolean;
    effectivePolarity: 'affirmative' | 'negative';
    markers: string[];
  };
  conditional: {
    isConditional: boolean;
    markers: string[];
  };
  discourseIncomplete: boolean;
  incompleteReason?: string;
  coreferenceLinks: Array<{ anaphor: string; resolvedText: string; source: string }>;
  arabicMorphology: UliMorphemeItem[];
  uncertaintyScore: number;
  uncertaintyMarkers: Array<{
    span: string;
    reason: string;
    severity: 'low' | 'medium' | 'high';
    candidates?: string[];
    guidance: string;
  }>;
  complexityScore: number;
}

export interface UliAnalyzeArabicResponse {
  ok: boolean;
  connectivityTierUsed: UliConnectivityTier;
  usir: UliUsirPayload;
  msaContrastive: {
    originalText: string;
    msaNormalizedText: string;
    changed: boolean;
    replacements: Array<{
      colloquial: string;
      msa: string;
      chineseGloss: string;
      dialect: string;
    }>;
  };
  g2p: Array<{ surface: string; g2p: string; root: string | null; wazn: string | null }>;
}

export interface UliTranslateResponse {
  ok: boolean;
  result: {
    translatedText: string;
    detectedSourceLanguage: string;
    detectedDialect: string;
    msaEquivalent?: string;
    contrastiveTriple?: {
      originalArabic: string;
      modernStandardArabic: string;
      chineseTranslation: string;
      dialectTag: string;
      morphologyHighlights: Array<{ surface: string; root: string | null; patternWazn: string | null; msa?: string }>;
    };
    usir: UliUsirPayload;
    fidelity: {
      passed: boolean;
      score: number;
      negationPreserved: boolean;
      numbersPreserved: boolean;
      glossaryComplianceRate: number;
      missingMandatoryTerms: string[];
      informationLossFlags: string[];
      hallucinationRiskFlags: string[];
    };
    routing: {
      selectedModelId: string | null;
      fallbackChain: string[];
      computeTier: 'tier0_light' | 'tier1_balanced' | 'tier2_deep_verified';
      requiresSecondaryVerification: boolean;
      reason: string;
    };
    adapterUsed: string;
    modelUsed: string;
    failoverAttempted: boolean;
    secondaryVerified: boolean;
    stageLatencies: {
      semanticAnalysisMs?: number;
      translationInferenceMs?: number;
      finalTxMs?: number;
    };
  };
}

export interface UliKnowledgeRecordItem {
  id: string;
  kind: string;
  sourceTerm: string;
  targetTerm: string;
  msaEquivalent?: string;
  root?: string;
  language: string;
  targetLanguage: string;
  dialect?: string;
  domain?: string;
  sourceProvenance: string;
  license: string;
  qualityScore: number;
  version: number;
  approved: boolean;
  approvedBy?: string;
}

export interface UliMultimodalAnchorItem {
  id: string;
  sessionId: string;
  sourceType: 'whiteboard_ocr' | 'pdf_page' | 'slide' | 'video_caption' | 'diarization_turn';
  capturedAtMs: number;
  text: string;
  extractedArabicTerms: string[];
  extractedRoots: string[];
  matchedGlossaryTerms: Array<{ source: string; target: string }>;
}

export const uliApi = {
  getStatus: () => sovereignInterpreterFetch<UliStatusResponse>('/api/uli/status', { method: 'GET' }),

  analyzeArabic: (payload: { text: string; sourceLanguage?: string; dialectHint?: string }) =>
    sovereignInterpreterFetch<UliAnalyzeArabicResponse>('/api/uli/analyze/arabic', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  translate: (payload: {
    text: string;
    sourceLanguage?: string;
    targetLanguage: string;
    dialectHint?: string;
    taskType?: string;
    sessionId?: string;
    glossary?: Array<{ source: string; target: string; mandatory?: boolean }>;
    includeContrastiveAnalysis?: boolean;
    preferOffline?: boolean;
  }) =>
    sovereignInterpreterFetch<UliTranslateResponse>('/api/uli/translate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  attachMultimodalContext: (payload: {
    sessionId: string;
    sourceType: UliMultimodalAnchorItem['sourceType'];
    text: string;
    speakerLabel?: string;
  }) =>
    sovereignInterpreterFetch<{ ok: boolean; anchor: UliMultimodalAnchorItem }>('/api/uli/multimodal/context', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMultimodalContext: (sessionId: string) =>
    sovereignInterpreterFetch<{ ok: boolean; anchors: UliMultimodalAnchorItem[]; promptSummary: string }>(
      `/api/uli/multimodal/context?sessionId=${encodeURIComponent(sessionId)}`,
      { method: 'GET' },
    ),

  searchKnowledge: (q: string) =>
    sovereignInterpreterFetch<{ ok: boolean; count: number; records: UliKnowledgeRecordItem[] }>(
      `/api/uli/knowledge?q=${encodeURIComponent(q)}&limit=30`,
      { method: 'GET' },
    ),

  proposeKnowledge: (payload: {
    kind: string;
    sourceTerm: string;
    targetTerm: string;
    msaEquivalent?: string;
    language: string;
    targetLanguage: string;
    dialect?: string;
    domain?: string;
    notes?: string;
  }) =>
    sovereignInterpreterFetch<{
      ok: boolean;
      accepted: boolean;
      recordId?: string;
      conflictWithIds?: string[];
      reason: string;
    }>('/api/uli/knowledge/propose', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

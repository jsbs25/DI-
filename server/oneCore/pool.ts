/**
 * ONE MODEL POOL — Competition, 7-Domain Leaderboards & A/B/C Governance
 *
 * Manages:
 * - Automatic discovery of existing real ONE providers (Gemini free tier, ONE AI Router free pool,
 *   AI Gateway / Local Ollama, ONE Bridge internal translation specialist).
 * - 7 independent domain leaderboards (a model can rank differently across domains).
 * - Strict 3-tier governance:
 *     Tier A (Production): Verified, eligible for primary & specialist tasks.
 *     Tier B (Probation):  New, untested, or fluctuating; restricted from high-risk primary routing.
 *     Tier C (Isolated):   Persistent errors or truthfulness failure; blocked from production routing,
 *                          history preserved indefinitely, eligible to compete back via re-benchmark.
 */

import { oneAiRouter } from '../oneAi/router.ts';
import { aiGateway } from '../aiGateway.ts';
import {
  ONE_CORE_DOMAINS,
  type DomainLeaderboardEntry,
  type OneCoreDomain,
  type OneCoreModelProfile,
  type OneCoreModelRegistrationInput,
  type OneCoreTier,
} from './types.ts';
import { OneCoreStore } from './store.ts';
import { validateProviderBaseUrl } from './gate.ts';

export class OneModelPool {
  constructor(private readonly store: OneCoreStore) {}

  /**
   * Idempotently discovers and registers real models already available in the host environment.
   * Never deletes historical models and never fabricates benchmark scores.
   */
  syncDiscoveredModels(): OneCoreModelProfile[] {
    const existingIds = new Set(this.store.listModels().map((m) => m.id));

    const registerIfMissing = (input: OneCoreModelRegistrationInput, initialTier: OneCoreTier = 'B') => {
      if (input.id && existingIds.has(input.id)) return;
      this.store.registerOrUpdateModel(input, 'system:autodiscover', initialTier);
      if (input.id) existingIds.add(input.id);
    };

    // 1. Gemini Free-Tier Models (only registered as active-capable if GEMINI_API_KEY is present;
    //    always registered in pool catalog so governors can see real env state)
    if (process.env.GEMINI_API_KEY) {
      registerIfMissing(
        {
          id: 'gemini_helium_free',
          displayName: 'ONE Core · Gemini Helium (Free)',
          provider: 'Google Gemini',
          adapterType: 'gemini',
          upstreamModel: 'gemini-helium',
          isFree: true,
          isOpenWeight: false,
          isLocal: false,
          contextWindow: 128_000,
          supportsStreaming: true,
          supportsTools: true,
        },
        'A',
      );
      registerIfMissing(
        {
          id: 'gemini_flash_lite_free',
          displayName: 'ONE Core · Gemini Flash Lite (Fast Free)',
          provider: 'Google Gemini',
          adapterType: 'gemini',
          upstreamModel: 'gemini-3.5-flash-lite',
          isFree: true,
          isOpenWeight: false,
          isLocal: false,
          contextWindow: 128_000,
          supportsStreaming: true,
          supportsTools: true,
        },
        'A',
      );
    }

    // 2. Existing ONE AI Router Free Pool (Groq / Cerebras / OpenRouter / NVIDIA / Mistral / Workers AI)
    const routerProviders: Array<{ id: string; providerId: string; name: string; openWeight: boolean }> = [
      { id: 'one_router_groq', providerId: 'groq', name: 'ONE Free Pool · Groq', openWeight: true },
      { id: 'one_router_cerebras', providerId: 'cerebras', name: 'ONE Free Pool · Cerebras', openWeight: true },
      { id: 'one_router_openrouter', providerId: 'openrouter', name: 'ONE Free Pool · OpenRouter Free', openWeight: true },
      { id: 'one_router_nvidia', providerId: 'nvidia', name: 'ONE Free Pool · NVIDIA NIM Free', openWeight: true },
      { id: 'one_router_mistral', providerId: 'mistral', name: 'ONE Free Pool · Mistral Free', openWeight: true },
    ];
    for (const rp of routerProviders) {
      if (oneAiRouter.hasUsableProvider(rp.providerId)) {
        registerIfMissing(
          {
            id: rp.id,
            displayName: rp.name,
            provider: rp.providerId,
            adapterType: 'one_ai_router',
            upstreamModel: rp.providerId,
            isFree: true,
            isOpenWeight: rp.openWeight,
            isLocal: false,
            contextWindow: 65_536,
            supportsStreaming: true,
            supportsTools: true,
          },
          'B',
        );
      }
    }

    // 3. Local Ollama / llama.cpp or existing AI Gateway live engines
    if (aiGateway.hasLiveEngine()) {
      registerIfMissing(
        {
          id: 'one_gateway_local_or_free',
          displayName: 'ONE Local / Gateway Engine',
          provider: 'AI Gateway',
          adapterType: 'ai_gateway',
          upstreamModel: 'deepseek-v3',
          isFree: true,
          isOpenWeight: true,
          isLocal: Boolean(process.env.AI_LOCAL_OLLAMA_URL),
          contextWindow: 32_768,
          supportsStreaming: false,
          supportsTools: false,
        },
        'B',
      );
    }

    if (process.env.LOCAL_LLAMACPP_URL) {
      const check = validateProviderBaseUrl('local_llamacpp', process.env.LOCAL_LLAMACPP_URL);
      if (check.ok) {
        registerIfMissing(
          {
            id: 'local_llamacpp_default',
            displayName: 'Local llama.cpp Open-Weight',
            provider: 'llama.cpp',
            adapterType: 'local_llamacpp',
            upstreamModel: process.env.LOCAL_LLAMACPP_MODEL || 'local-model',
            baseUrl: `${process.env.LOCAL_LLAMACPP_URL.replace(/\/+$/, '')}/v1`,
            isFree: true,
            isOpenWeight: true,
            isLocal: true,
            contextWindow: 32_768,
            supportsStreaming: true,
            supportsTools: false,
          },
          'B',
        );
      }
    }

    // 4. ONE Bridge internal translation specialist (always registered as a native ONE capability)
    registerIfMissing(
      {
        id: 'one_bridge_translator',
        displayName: 'ONE Bridge · Internal Translation Specialist',
        provider: 'ONE Bridge',
        adapterType: 'one_bridge',
        upstreamModel: 'one-bridge-v3',
        isFree: true,
        isOpenWeight: false,
        isLocal: true,
        contextWindow: 32_768,
        supportsStreaming: true,
        supportsTools: false,
      },
      'A',
    );

    return this.store.listModels();
  }

  registerModel(input: OneCoreModelRegistrationInput, actor: string): OneCoreModelProfile {
    const urlCheck = validateProviderBaseUrl(input.adapterType, input.baseUrl);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error || 'Invalid model endpoint URL');
    }
    // Every newly registered external model enters Tier B (Probation) until verified by ONE INTELLIGENCE TEST
    return this.store.registerOrUpdateModel(input, actor, 'B');
  }

  listModels(): OneCoreModelProfile[] {
    return this.store.listModels();
  }

  getTierSummary(): {
    total: number;
    tierA: OneCoreModelProfile[];
    tierB: OneCoreModelProfile[];
    tierC: OneCoreModelProfile[];
    enabledCount: number;
  } {
    const all = this.store.listModels();
    return {
      total: all.length,
      tierA: all.filter((m) => m.tier === 'A'),
      tierB: all.filter((m) => m.tier === 'B'),
      tierC: all.filter((m) => m.tier === 'C'),
      enabledCount: all.filter((m) => m.enabled && m.tier !== 'C').length,
    };
  }

  getDomainLeaderboards(): Record<OneCoreDomain, DomainLeaderboardEntry[]> {
    return this.store.getAllDomainLeaderboards();
  }

  getDomainChampions(): Record<OneCoreDomain, DomainLeaderboardEntry | null> {
    const boards = this.store.getAllDomainLeaderboards();
    const champs = {} as Record<OneCoreDomain, DomainLeaderboardEntry | null>;
    for (const d of ONE_CORE_DOMAINS) {
      const top = boards[d]?.find((e) => e.tier !== 'C' && e.verifiedRuns > 0) || null;
      champs[d] = top;
    }
    return champs;
  }

  isolateModel(modelId: string, reason: string, actor: string): OneCoreModelProfile {
    const updated = this.store.setModelTier(modelId, 'C', reason, actor, reason);
    if (!updated) throw new Error(`Model '${modelId}' not found.`);
    return updated;
  }

  setModelTier(modelId: string, tier: OneCoreTier, reason: string, actor: string): OneCoreModelProfile {
    const updated = this.store.setModelTier(modelId, tier, reason, actor, tier === 'C' ? reason : undefined);
    if (!updated) throw new Error(`Model '${modelId}' not found.`);
    return updated;
  }

  setModelEnabled(modelId: string, enabled: boolean, reason: string, actor: string): OneCoreModelProfile {
    const updated = this.store.setModelEnabled(modelId, enabled, reason, actor);
    if (!updated) throw new Error(`Model '${modelId}' not found.`);
    return updated;
  }
}

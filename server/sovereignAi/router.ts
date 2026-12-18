/**
 * ONE Sovereign AI — Zero-Token Calibrated Intent Router
 * Uses Gemini Decision 2 (v1beta, ai.decisions.create, zero output tokens)
 * to route user prompts across thinking depth, web research, code sandbox,
 * and EARTH ONE ecosystem orchestration — with zero paid-tier dependency.
 */
import { getGeminiBetaClient } from '../geminiClient.ts';
import { aiGateway } from '../aiGateway.ts';
import type { EnginePreference, SovereignMode } from './db.ts';

export interface RouteDecision {
  resolvedMode: Exclude<SovereignMode, 'auto'> | 'fast';
  thinkingLevel: 'low' | 'medium' | 'high' | 'xhigh';
  needsWeb: boolean;
  needsCodeSandbox: boolean;
  needsArtifact: boolean;
  needsEcosystem: boolean;
  engine: 'gemini' | 'own_gateway';
  modelLabel: string;
  routerSource: 'gemini-decision-2' | 'manual_mode' | 'own_gateway';
  confidence: number;
}

export function getAvailableEnginesSnapshot(): {
  geminiReady: boolean;
  ownModels: Array<{ id: string; name: string; provider: string; status: string }>;
} {
  const geminiReady = Boolean(getGeminiBetaClient());
  let ownModels: Array<{ id: string; name: string; provider: string; status: string }> = [];
  try {
    ownModels = aiGateway
      .getModels()
      .filter((m) => m.status === 'active')
      .map((m) => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        status: m.status,
      }));
  } catch {
    ownModels = [];
  }
  return { geminiReady, ownModels };
}

export async function routeSovereignIntent(opts: {
  prompt: string;
  requestedMode: SovereignMode;
  enginePref: EnginePreference;
  hasAttachments?: boolean;
}): Promise<RouteDecision> {
  const { geminiReady, ownModels } = getAvailableEnginesSnapshot();
  const useOwnGateway =
    opts.enginePref === 'own_gateway' || (opts.enginePref === 'auto' && !geminiReady && ownModels.length > 0);
  const engine: 'gemini' | 'own_gateway' = useOwnGateway ? 'own_gateway' : 'gemini';
  const ownModelName = ownModels[0]?.name || 'ONE 自有模型引擎';

  // Respect explicit user mode override directly without unnecessary latency
  if (opts.requestedMode !== 'auto') {
    const thinkingLevel =
      opts.requestedMode === 'think' || opts.requestedMode === 'research' || opts.requestedMode === 'sandbox'
        ? 'xhigh'
        : 'high';
    return {
      resolvedMode: opts.requestedMode,
      thinkingLevel,
      needsWeb: opts.requestedMode === 'research',
      needsCodeSandbox: opts.requestedMode === 'sandbox',
      needsArtifact: opts.requestedMode === 'sandbox' || opts.requestedMode === 'research',
      needsEcosystem: opts.requestedMode === 'ecosystem',
      engine,
      modelLabel: engine === 'gemini' ? 'Gemini 4 Hydrogen' : ownModelName,
      routerSource: 'manual_mode',
      confidence: 1,
    };
  }

  // Automatic calibrated routing using Gemini Decision 2 (v1beta, zero output tokens)
  const decisionsAi = getGeminiBetaClient();
  if (decisionsAi && opts.prompt.trim().length > 0) {
    try {
      const result = await decisionsAi.decisions.create({
        model: 'gemini-decision-2',
        input: opts.prompt.slice(0, 4000),
        questions: {
          mode: {
            type: 'choice',
            instructions: 'Which execution lane best fits this user request?',
            criteria: {
              fast: 'Simple greeting, quick definition, short Q&A, or straightforward rewrite.',
              think: 'Deep reasoning, complex analysis, strategy, math proof, architecture design, or debugging.',
              research: 'Current events, multi-source market/academic investigation, fact verification, or comprehensive report.',
              sandbox: 'Build an interactive HTML/SVG prototype, run Python calculations/data analysis, or produce substantial code/charts.',
              ecosystem: 'Search books in the site library, extract/save FSRS vocabulary flashcards, translate passages, or invoke user MCP tools.',
            },
          },
          needs_web: {
            type: 'noul',
            instructions: 'Does answering accurately require live web search or reading external URLs?',
          },
          needs_artifact: {
            type: 'noul',
            instructions: 'Would the user benefit from an interactive canvas artifact (HTML app, SVG diagram, report, code file, or quiz)?',
          },
        },
      });

      const modeAns = result.answers?.mode;
      const webAns = result.answers?.needs_web;
      const artAns = result.answers?.needs_artifact;

      const rawChoice = modeAns?.type === 'choice' ? modeAns.choice : 'fast';
      const resolvedMode: RouteDecision['resolvedMode'] =
        rawChoice === 'think' ||
        rawChoice === 'research' ||
        rawChoice === 'sandbox' ||
        rawChoice === 'ecosystem'
          ? rawChoice
          : 'fast';

      const thinkingLevel: RouteDecision['thinkingLevel'] =
        resolvedMode === 'fast'
          ? 'low'
          : resolvedMode === 'ecosystem'
            ? 'medium'
            : 'xhigh';

      return {
        resolvedMode,
        thinkingLevel,
        needsWeb: resolvedMode === 'research' || (webAns?.type === 'noul' && webAns.noul >= 0.62),
        needsCodeSandbox: resolvedMode === 'sandbox',
        needsArtifact:
          resolvedMode === 'sandbox' ||
          resolvedMode === 'research' ||
          (artAns?.type === 'noul' && artAns.noul >= 0.68),
        needsEcosystem: resolvedMode === 'ecosystem',
        engine,
        modelLabel: engine === 'gemini' ? 'Gemini 4 Hydrogen' : ownModelName,
        routerSource: 'gemini-decision-2',
        confidence: modeAns?.type === 'choice' ? modeAns.confidence : 0.8,
      };
    } catch (err) {
      // If Decision API fails when running on user's own gateway or transient error, propagate cleanly into default lane
      console.warn('[SovereignRouter] Decision API unavailable, using direct lane:', String((err as any)?.message || err).slice(0, 140));
    }
  }

  return {
    resolvedMode: opts.hasAttachments ? 'think' : 'fast',
    thinkingLevel: opts.hasAttachments ? 'high' : 'medium',
    needsWeb: false,
    needsCodeSandbox: false,
    needsArtifact: false,
    needsEcosystem: false,
    engine,
    modelLabel: engine === 'gemini' ? 'Gemini 4 Hydrogen' : ownModelName,
    routerSource: engine === 'own_gateway' ? 'own_gateway' : 'manual_mode',
    confidence: 0.75,
  };
}

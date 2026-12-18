import { oneAiDb } from './db.ts';
import { OneAiFactoryStore } from './factoryStore.ts';
import { buildModelPoolEntry, type EvalEvidenceSummary } from './modelPool.ts';
import type { ModelPoolEntry } from './factoryTypes.ts';
import { registerUnifiedHealthSink } from './faultTolerance.ts';

export const oneAiFactory = new OneAiFactoryStore(oneAiDb.getRawDb());

// Sync external gateway telemetry events back into central SQLite endpoint health safely.
registerUnifiedHealthSink((snapshot, event) => {
  if (snapshot.source !== 'gateway') return;
  try {
    const ep = oneAiDb.getEndpoint(snapshot.id);
    if (!ep) return;
    if (event === 'failure' && snapshot.lastErrorCategory) {
      oneAiDb.recordEndpointTelemetry(snapshot.id, {
        ok: false,
        errorCategory: snapshot.lastErrorCategory,
        errorMessage: snapshot.lastErrorMessage,
        cooldownMs: Math.max(1000, snapshot.cooldownUntil - Date.now()),
      });
    }
  } catch {
    // Non-fatal telemetry sync
  }
});

export function buildLiveModelPool(): ModelPoolEntry[] {
  const canonicalMap = new Map(oneAiDb.listCanonicalModels().map((m) => [m.canonicalId, m]));
  const endpoints = oneAiDb.listEndpoints();
  const extras = oneAiFactory.getEndpointPoolExtrasMap();
  const evals = oneAiDb.listEvaluations(200);

  const evalMap = new Map<string, EvalEvidenceSummary>();
  for (const ev of evals) {
    if (evalMap.has(ev.endpointId)) continue;
    evalMap.set(ev.endpointId, {
      hasBasicEval: ev.totalCases > 0,
      hasSpecializedEval: ev.totalCases >= 4,
      latestOverallScore: ev.overallScore,
      latestCodingScore: ev.codingScore,
      latestReasoningScore: ev.reasoningScore,
      latestMultilingualScore: ev.multilingualScore,
      lastEvalAt: ev.runAt,
    });
  }

  const pool: ModelPoolEntry[] = [];
  for (const ep of endpoints) {
    const canonical = canonicalMap.get(ep.canonicalId);
    if (!canonical) continue;
    pool.push(buildModelPoolEntry(canonical, ep, extras.get(ep.endpointId), evalMap.get(ep.endpointId)));
  }
  return pool;
}

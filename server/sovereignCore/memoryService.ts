/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 5 Unified Long-Term MemoryService
 *
 * Unifies existing dual memory systems (`server/ai/memoryStore.ts` + `server/agentMemory/persistentMemory.ts`)
 * as non-destructive compatible sources into 6 explicit cognitive planes:
 *   1. working          (short-lived active task context)
 *   2. episodic         (timestamped execution & conversation events)
 *   3. semantic         (verified conceptual & world knowledge)
 *   4. procedural       (reusable workflows, verified fix patterns, tool recipes)
 *   5. project          (ongoing repository/project context & decisions)
 *   6. user_preference  (durable user style & workflow preferences)
 *
 * Enforces:
 *  - Epistemic provenance (`fact` > `preference` > `inference` > `model_generated`)
 *  - Deduplication, ACT-R-inspired time decay, consolidation & conflict resolution with version chain
 *  - Strict tenant & couple 00001/00002 privacy boundaries
 *  - Hard lock preventing unauthorized private memories from entering shared pools or training corpora
 */
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { aiMemoryStore } from '../ai/memoryStore.ts';
import { categoryIntentBoost, semanticLexicalScore } from '../ai/semanticMemory.ts';
import { getSharedSovereignCoreDb } from './db.ts';
import {
  SOVEREIGN_MODULE_VERSIONS,
  type CognitiveMemoryPlane,
  type EpistemicKind,
  type PrivacyBoundary,
  type SovereignPrincipal,
  type UnifiedMemoryRecord,
} from './types.ts';

const EPISTEMIC_TRUST_RANK: Record<EpistemicKind, number> = {
  fact: 4,
  preference: 3,
  inference: 2,
  model_generated: 1,
};

const PLANE_HALF_LIFE_DAYS: Record<CognitiveMemoryPlane, number> = {
  working: 1,
  episodic: 21,
  semantic: 180,
  procedural: 365,
  project: 120,
  user_preference: 365,
  organizational: 365,
  reflection: 180,
};

function hydrateMemory(row: Record<string, any>): UnifiedMemoryRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    isolationNamespace: String(row.isolation_namespace),
    plane: String(row.plane) as CognitiveMemoryPlane,
    epistemicKind: String(row.epistemic_kind) as EpistemicKind,
    privacyBoundary: String(row.privacy_boundary) as PrivacyBoundary,
    allowTraining: Number(row.allow_training) === 1,
    content: String(row.content),
    canonicalKey: String(row.canonical_key),
    keywords: String(row.keywords || ''),
    provenance: String(row.provenance || 'user'),
    confidence: Number(row.confidence || 0.8),
    importance: Number(row.importance || 5),
    decayFactor: Number(row.decay_factor || 1),
    recallCount: Number(row.recall_count || 0),
    version: Number(row.version || 1),
    supersedesId: row.supersedes_id ? String(row.supersedes_id) : null,
    status: String(row.status) as UnifiedMemoryRecord['status'],
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    lastRecalledAt: Number(row.last_recalled_at || 0),
  };
}

function makeCanonicalKey(plane: CognitiveMemoryPlane, content: string, explicitKey?: string): string {
  if (explicitKey && explicitKey.trim()) return explicitKey.trim().toLowerCase().slice(0, 80);
  const norm = content
    .toLowerCase()
    .replace(/[\s，。！？,.!?;:()（）\[\]]+/g, ' ')
    .trim()
    .slice(0, 96);
  return `${plane}:${crypto.createHash('sha1').update(norm).digest('hex').slice(0, 12)}`;
}

export class UnifiedMemoryService {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.memoryService;
  private readonly db: DatabaseSync;
  private readonly includeLegacyBridge: boolean;

  constructor(db?: DatabaseSync, opts?: { includeLegacyBridge?: boolean }) {
    this.db = db || getSharedSovereignCoreDb();
    this.includeLegacyBridge = opts?.includeLegacyBridge ?? true;
  }

  /**
   * Stores or updates a memory with deduplication, epistemic conflict guard, and version chain.
   * Lower-trust `model_generated` content can NEVER overwrite a verified `fact` or `preference`.
   */
  public store(input: {
    principal: SovereignPrincipal;
    plane: CognitiveMemoryPlane;
    epistemicKind: EpistemicKind;
    content: string;
    canonicalKey?: string;
    keywords?: string;
    provenance?: string;
    confidence?: number;
    importance?: number;
    privacyBoundary?: PrivacyBoundary;
    allowTraining?: boolean;
  }): { action: 'inserted' | 'deduplicated' | 'superseded' | 'rejected_epistemic_conflict'; memory: UnifiedMemoryRecord } {
    const content = String(input.content || '').trim();
    if (content.length < 4) throw new Error('Memory content too short.');

    // Enforce default strict isolation for couple 00001/00002 accounts
    const privacyBoundary: PrivacyBoundary =
      input.privacyBoundary ||
      (input.principal.memberNumber === '00001' || input.principal.memberNumber === '00002'
        ? 'couple_isolated'
        : 'private_owner');
    // Private & couple-isolated memories are NEVER eligible for training unless explicitly project_shared + opted-in
    const allowTraining = privacyBoundary === 'project_shared' && input.allowTraining === true;

    const canonicalKey = makeCanonicalKey(input.plane, content, input.canonicalKey);
    const now = Date.now();

    const existingRow = this.db
      .prepare(
        `SELECT * FROM sov_memories
         WHERE owner_id = ? AND isolation_namespace = ? AND canonical_key = ? AND status = 'active'
         ORDER BY version DESC LIMIT 1`,
      )
      .get(input.principal.userId, input.principal.isolationNamespace, canonicalKey) as Record<string, any> | undefined;

    if (existingRow) {
      const existing = hydrateMemory(existingRow);
      if (existing.content.trim().toLowerCase() === content.toLowerCase()) {
        this.db
          .prepare('UPDATE sov_memories SET updated_at = ?, confidence = MAX(confidence, ?) WHERE id = ?')
          .run(now, input.confidence ?? existing.confidence, existing.id);
        return { action: 'deduplicated', memory: this.getById(existing.id)! };
      }

      // Epistemic conflict guard: lower-trust model guesses cannot supersede verified facts or preferences
      if (EPISTEMIC_TRUST_RANK[input.epistemicKind] < EPISTEMIC_TRUST_RANK[existing.epistemicKind]) {
        return { action: 'rejected_epistemic_conflict', memory: existing };
      }

      // Supersede with incremented version
      this.db.prepare("UPDATE sov_memories SET status = 'superseded', updated_at = ? WHERE id = ?").run(now, existing.id);
      const nextId = `sov_mem_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO sov_memories
            (id, owner_id, isolation_namespace, plane, epistemic_kind, privacy_boundary, allow_training, content, canonical_key,
             keywords, provenance, confidence, importance, decay_factor, recall_count, version, supersedes_id, status, created_at, updated_at, last_recalled_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 0, ?, ?, 'active', ?, ?, ?)`,
        )
        .run(
          nextId,
          input.principal.userId,
          input.principal.isolationNamespace,
          input.plane,
          input.epistemicKind,
          privacyBoundary,
          allowTraining ? 1 : 0,
          content.slice(0, 1500),
          canonicalKey,
          (input.keywords || content).slice(0, 400),
          input.provenance || 'user',
          input.confidence ?? 0.85,
          input.importance ?? 6,
          existing.version + 1,
          existing.id,
          now,
          now,
          now,
        );
      return { action: 'superseded', memory: this.getById(nextId)! };
    }

    const id = `sov_mem_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO sov_memories
          (id, owner_id, isolation_namespace, plane, epistemic_kind, privacy_boundary, allow_training, content, canonical_key,
           keywords, provenance, confidence, importance, decay_factor, recall_count, version, supersedes_id, status, created_at, updated_at, last_recalled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 0, 1, NULL, 'active', ?, ?, ?)`,
      )
      .run(
        id,
        input.principal.userId,
        input.principal.isolationNamespace,
        input.plane,
        input.epistemicKind,
        privacyBoundary,
        allowTraining ? 1 : 0,
        content.slice(0, 1500),
        canonicalKey,
        (input.keywords || content).slice(0, 400),
        input.provenance || 'user',
        input.confidence ?? 0.85,
        input.importance ?? 5,
        now,
        now,
        now,
      );

    return { action: 'inserted', memory: this.getById(id)! };
  }

  public getById(id: string): UnifiedMemoryRecord | null {
    const row = this.db.prepare('SELECT * FROM sov_memories WHERE id = ?').get(id) as Record<string, any> | undefined;
    return row ? hydrateMemory(row) : null;
  }

  /**
   * Strictly tenant- & namespace-isolated retrieval with ACT-R activation decay + semantic/synonym reranking.
   * Optionally merges read-only matches from the legacy `aiMemoryStore` for backward compatibility.
   */
  public retrieve(input: {
    principal: SovereignPrincipal;
    query: string;
    planes?: CognitiveMemoryPlane[];
    limit?: number;
  }): Array<UnifiedMemoryRecord & { retrievalScore: number }> {
    const limit = Math.max(1, Math.min(25, input.limit ?? 8));
    const now = Date.now();

    const rows = this.db
      .prepare(
        `SELECT * FROM sov_memories
         WHERE owner_id = ? AND isolation_namespace = ? AND status = 'active'
         ORDER BY updated_at DESC LIMIT 200`,
      )
      .all(input.principal.userId, input.principal.isolationNamespace) as Array<Record<string, any>>;

    const planeSet = input.planes && input.planes.length > 0 ? new Set(input.planes) : null;
    const candidates = rows.map(hydrateMemory).filter((m) => !planeSet || planeSet.has(m.plane));

    // Read-only non-destructive bridge from existing aiMemoryStore for non-guest authenticated users
    if (this.includeLegacyBridge && input.principal.userId !== 'guest' && (!planeSet || planeSet.has('user_preference') || planeSet.has('project'))) {
      try {
        const legacy = aiMemoryStore.recallMemories(input.principal.userId, input.query, {
          limit: 4,
          includeCorePreferences: true,
        });
        const existingKeys = new Set(candidates.map((c) => c.content.toLowerCase()));
        for (const lm of legacy) {
          if (existingKeys.has(lm.summary.toLowerCase())) continue;
          candidates.push({
            id: `legacy_${lm.id}`,
            ownerId: input.principal.userId,
            isolationNamespace: input.principal.isolationNamespace,
            plane: lm.category === 'project' ? 'project' : lm.category === 'preference' ? 'user_preference' : 'semantic',
            epistemicKind: lm.category === 'preference' ? 'preference' : 'fact',
            privacyBoundary:
              input.principal.memberNumber === '00001' || input.principal.memberNumber === '00002'
                ? 'couple_isolated'
                : 'private_owner',
            allowTraining: false,
            content: lm.summary,
            canonicalKey: lm.canonicalKey || `legacy:${lm.id}`,
            keywords: lm.keywords || lm.summary,
            provenance: 'legacy_memory_store',
            confidence: lm.confidence,
            importance: lm.importance,
            decayFactor: 1,
            recallCount: lm.timesRecalled,
            version: 1,
            supersedesId: null,
            status: 'active',
            createdAt: lm.createdAt,
            updatedAt: lm.updatedAt,
            lastRecalledAt: lm.lastRecalledAt || lm.updatedAt,
          });
        }
      } catch {
        // non-fatal legacy bridge read
      }
    }

    const scored = candidates
      .map((m) => {
        const ageDays = Math.max(0, (now - m.lastRecalledAt) / 86_400_000);
        const halfLife = PLANE_HALF_LIFE_DAYS[m.plane] || 90;
        const decay = Math.pow(0.5, ageDays / halfLife) * m.decayFactor;
        const sem = semanticLexicalScore(input.query, `${m.content} ${m.keywords}`);
        const catBoost = categoryIntentBoost(input.query, m.plane === 'user_preference' ? 'preference' : m.plane);
        const trustBonus = EPISTEMIC_TRUST_RANK[m.epistemicKind] * 0.04;
        const activation = (m.importance / 10) * 0.25 * decay + Math.min(0.15, Math.log1p(m.recallCount) * 0.04);
        const retrievalScore = Number((sem * 0.62 + activation + catBoost + trustBonus).toFixed(4));
        return { ...m, retrievalScore };
      })
      .filter((m) => m.retrievalScore >= 0.14 || m.plane === 'user_preference')
      .sort((a, b) => b.retrievalScore - a.retrievalScore)
      .slice(0, limit);

    const bumpStmt = this.db.prepare(
      'UPDATE sov_memories SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?',
    );
    for (const hit of scored) {
      if (!hit.id.startsWith('legacy_')) {
        bumpStmt.run(now, hit.id);
      }
    }

    return scored;
  }

  /**
   * Consolidates high-importance working memories into durable episodic/semantic/procedural planes
   * and applies time-decay archival to stale low-importance working items.
   */
  public consolidateAndDecay(principal: SovereignPrincipal): { promoted: number; archived: number } {
    const now = Date.now();
    const workingRows = this.db
      .prepare(
        `SELECT * FROM sov_memories
         WHERE owner_id = ? AND isolation_namespace = ? AND plane = 'working' AND status = 'active'`,
      )
      .all(principal.userId, principal.isolationNamespace) as Array<Record<string, any>>;

    let promoted = 0;
    let archived = 0;

    for (const row of workingRows) {
      const m = hydrateMemory(row);
      if (m.importance >= 7 || m.recallCount >= 2) {
        const nextPlane: CognitiveMemoryPlane =
          m.epistemicKind === 'preference' ? 'user_preference' : m.provenance.includes('skill') ? 'procedural' : 'semantic';
        this.db.prepare('UPDATE sov_memories SET plane = ?, updated_at = ? WHERE id = ?').run(nextPlane, now, m.id);
        promoted += 1;
      } else if (now - m.updatedAt > 24 * 3600_000) {
        this.db.prepare("UPDATE sov_memories SET status = 'archived', updated_at = ? WHERE id = ?").run(now, m.id);
        archived += 1;
      }
    }

    return { promoted, archived };
  }

  /**
   * Lists active memories strictly scoped by owner and isolation namespace, optionally filtered by plane.
   */
  public listByPlane(
    principal: SovereignPrincipal,
    plane?: CognitiveMemoryPlane,
    limit = 40,
  ): UnifiedMemoryRecord[] {
    const safeLimit = Math.max(1, Math.min(100, limit));
    if (plane) {
      const rows = this.db
        .prepare(
          `SELECT * FROM sov_memories
           WHERE owner_id = ? AND isolation_namespace = ? AND plane = ? AND status = 'active'
           ORDER BY updated_at DESC LIMIT ?`,
        )
        .all(principal.userId, principal.isolationNamespace, plane, safeLimit) as Array<Record<string, any>>;
      return rows.map(hydrateMemory);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM sov_memories
         WHERE owner_id = ? AND isolation_namespace = ? AND status = 'active'
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(principal.userId, principal.isolationNamespace, safeLimit) as Array<Record<string, any>>;
    return rows.map(hydrateMemory);
  }

  /**
   * Returns active memory counts across all 8 cognitive planes for the authenticated principal.
   */
  public getPlaneCounts(principal: SovereignPrincipal): Record<CognitiveMemoryPlane, number> {
    const counts: Record<CognitiveMemoryPlane, number> = {
      working: 0,
      episodic: 0,
      semantic: 0,
      procedural: 0,
      project: 0,
      user_preference: 0,
      organizational: 0,
      reflection: 0,
    };
    const rows = this.db
      .prepare(
        `SELECT plane, COUNT(*) as cnt FROM sov_memories
         WHERE owner_id = ? AND isolation_namespace = ? AND status = 'active'
         GROUP BY plane`,
      )
      .all(principal.userId, principal.isolationNamespace) as Array<{ plane?: string; cnt?: number }>;
    for (const row of rows) {
      const key = String(row.plane || '') as CognitiveMemoryPlane;
      if (key in counts) {
        counts[key] = Number(row.cnt || 0);
      }
    }
    return counts;
  }

  /**
   * Privacy-hardened training corpus export: strictly rejects private_owner and couple_isolated records.
   */
  public exportAuthorizedTrainingRecords(): UnifiedMemoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM sov_memories
         WHERE status = 'active' AND privacy_boundary = 'project_shared' AND allow_training = 1
         ORDER BY updated_at DESC LIMIT 500`,
      )
      .all() as Array<Record<string, any>>;
    return rows.map(hydrateMemory);
  }
}

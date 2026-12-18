/**
 * ONE MemoryService · transitional single fact contract.
 *
 * The canonical fact ledger is persistent_memory_facts. Existing ai_sessions and
 * ai_messages remain in ai_memory.db; active legacy facts are copied idempotently,
 * then marked superseded and removed from FTS/Mem0 so they cannot be recalled twice.
 * With ONE_AI_MEMORY_SERVICE_V2=0 every operation retains its legacy implementation.
 */
import { isOneAiSwitchOn } from "../ai/oneAiSwitches.ts";
import {
  aiMemoryStore,
  type AIMemoryDatabase,
  type AIMemoryRecord,
  type MemoryCategory,
} from "../ai/memoryStore.ts";
import {
  createPersistentFact,
  deletePersistentFact,
  PERSISTENT_FACT_CATEGORIES,
  getPersistentFactForLegacyMemory,
  isEligiblePersistentUserId,
  listPersistentFacts,
  queryPersistentFacts,
  remapPersistentFactForLegacyMemory,
  supersedePersistentFact,
  updatePersistentFact,
  type PersistentFactCategory,
  type PersistentMemoryFact,
  type PersistentMemorySearchHit,
} from "./persistentMemory.ts";

export interface MemoryServiceMigrationReport {
  enabled: boolean;
  userId: string;
  scanned: number;
  migrated: number;
  alreadyMapped: number;
  supersededLegacy: number;
  skipped: number;
  degraded: boolean;
  reason?: string;
}
export interface MemoryServiceHit {
  id: string;
  userId: string;
  content: string;
  summary: string;
  category: PersistentFactCategory | MemoryCategory;
  source: string;
  confidence: number;
  importance: number;
  canonicalKey: string;
  keywords: string;
  score?: number;
  hasVector?: boolean;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  status: "active" | "superseded" | "deleted" | "archived";
  legacy?: boolean;
}
export interface MemoryServiceWriteResult {
  ok: boolean;
  action?: "inserted" | "merged" | "superseded" | "updated" | "deleted";
  memory?: MemoryServiceHit;
  error?: string;
}
export interface MemoryServiceSearchResult {
  memories: MemoryServiceHit[];
  backend: "persistent-sqlite" | "legacy-sqlite-mem0" | "legacy-fallback";
  degraded: boolean;
  reason?: string;
}

function mapPersistentCategoryToLegacy(category: PersistentFactCategory): MemoryCategory {
  switch (category) {
    case "preference": return "preference";
    case "project": return "project";
    case "profile": return "relationship";
    case "constraint":
    case "note":
    default: return "fact";
  }
}

function mapLegacyCategory(category: MemoryCategory): PersistentFactCategory {
  switch (category) {
    case "preference": return "preference";
    case "project":
    case "goal": return "project";
    case "relationship": return "profile";
    case "habit":
    case "decision":
    case "fact":
    default: return "note";
  }
}
function mapPersistentFact(fact: PersistentMemoryFact, score?: number): MemoryServiceHit {
  return {
    id: fact.id,
    userId: fact.userId,
    content: fact.content,
    summary: fact.content,
    category: fact.category,
    source: fact.source,
    confidence: fact.confidence,
    importance: fact.importance,
    canonicalKey: fact.canonicalKey,
    keywords: fact.keywords,
    score,
    hasVector: fact.hasVector,
    createdAt: fact.createdAt,
    updatedAt: fact.updatedAt,
    expiresAt: fact.expiresAt,
    status: fact.status,
  };
}
function mapLegacyMemory(memory: AIMemoryRecord): MemoryServiceHit {
  return {
    id: memory.id,
    userId: memory.userId,
    content: memory.summary,
    summary: memory.summary,
    category: memory.category,
    source: memory.sourceSessionId ? "session:" + memory.sourceSessionId : "legacy",
    confidence: memory.confidence,
    importance: memory.importance,
    canonicalKey: memory.canonicalKey,
    keywords: memory.keywords,
    score: memory.score,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    expiresAt: null,
    status: memory.status,
    legacy: true,
  };
}
function lexicalMatch(query: string, content: string): boolean {
  const q = query.toLocaleLowerCase().trim();
  const c = content.toLocaleLowerCase();
  if (!q) return false;
  if (c.includes(q)) return true;
  const terms = q.split(/[\s,，。！？、]+/).filter((term) => term.length > 1);
  return terms.length > 0 && terms.some((term) => c.includes(term));
}

export class MemoryService {
  constructor(private readonly legacyStore: AIMemoryDatabase = aiMemoryStore) {}

  isEnabled(): boolean {
    return isOneAiSwitchOn("ONE_AI_MEMORY_SERVICE_V2");
  }

  /**
   * Restore the legacy recall index when V2 is rolled back. Only facts whose
   * mapped canonical successor is still active and unexpired are reactivated;
   * corrected/deleted/expired facts stay suppressed, preventing stale recall.
   */
  private restoreMigratedLegacyMemories(userId: string): number {
    if (this.isEnabled() || !isEligiblePersistentUserId(userId)) return 0;
    let restored = 0;
    try {
      const facts = listPersistentFacts(userId, { limit: 200 });
      const legacyRows = this.legacyStore.listMemories(userId, { status: "all", limit: 200 });
      const legacyById = new Map(legacyRows.map((row) => [row.id, row]));

      for (const fact of facts) {
        try {
          if (fact.expiresAt !== null && fact.expiresAt <= Date.now()) continue;

          if (fact.legacyMemoryId) {
            // A known alias that the user explicitly archived/deleted is not revived.
            const legacy = legacyById.get(fact.legacyMemoryId);
            if (!legacy || legacy.status === "archived") continue;
            const active = this.legacyStore.updateMemory(userId, legacy.id, {
              summary: fact.content,
              category: mapPersistentCategoryToLegacy(fact.category),
              confidence: fact.confidence,
              importance: fact.importance,
              status: "active",
            });
            if (active) restored += 1;
            continue;
          }

          // Facts first created in V2 have no legacy row yet. Export them additively
          // so switching the feature flag off never makes newly saved memories vanish.
          const exported = this.legacyStore.upsertMemory({
            userId,
            category: mapPersistentCategoryToLegacy(fact.category),
            summary: fact.content,
            canonicalKey: fact.canonicalKey || undefined,
            keywords: fact.keywords,
            confidence: fact.confidence,
            importance: fact.importance,
            sourceSessionId: fact.source.startsWith("session:") ? fact.source.slice(8) : undefined,
            sourceQuote: fact.content,
            replacesConflictingKey: Boolean(fact.canonicalKey),
          });
          if (exported.memory) {
            remapPersistentFactForLegacyMemory(userId, exported.memory.id, fact.id);
            restored += 1;
          }
        } catch {
          // One unavailable/invalid row must not restore unrelated legacy facts.
        }
      }
    } catch {
      // If the canonical ledger cannot be read, fail closed and do not revive stale facts.
    }
    return restored;
  }
  /**
   * Idempotently imports a user's active legacy facts into the canonical fact ledger.
   * Session history and rolling summaries are deliberately not migrated.
   */
  async migrateLegacyMemories(userId: string): Promise<MemoryServiceMigrationReport> {
    const report: MemoryServiceMigrationReport = {
      enabled: this.isEnabled(),
      userId,
      scanned: 0,
      migrated: 0,
      alreadyMapped: 0,
      supersededLegacy: 0,
      skipped: 0,
      degraded: false,
    };
    if (!report.enabled) {
      report.reason = "memory_service_v2_disabled";
      return report;
    }
    if (!isEligiblePersistentUserId(userId)) {
      report.reason = "persistent_memory_requires_authenticated_user";
      report.degraded = true;
      return report;
    }

    try {
      const legacyRows = this.legacyStore.listMemories(userId, { status: "active", limit: 200 });
      report.scanned = legacyRows.length;
      for (const legacy of legacyRows) {
        try {
          const mapped = getPersistentFactForLegacyMemory(userId, legacy.id);
          let target: PersistentMemoryFact | null = mapped;
          if (mapped) {
            report.alreadyMapped += 1;
          } else {
            const created = await createPersistentFact({
              userId,
              content: legacy.summary,
              category: mapLegacyCategory(legacy.category),
              source: "legacy:" + legacy.id,
              confidence: legacy.confidence,
              importance: legacy.importance,
              canonicalKey: legacy.canonicalKey,
              keywords: legacy.keywords,
              legacyMemoryId: legacy.id,
              replacesConflictingKey: Boolean(legacy.canonicalKey),
              skipVector: true,
            });
            if (!created.ok || !created.fact) {
              report.skipped += 1;
              continue;
            }
            target = created.fact;
            report.migrated += 1;
          }
          if (target && this.legacyStore.supersedeMemory(userId, legacy.id, target.id)) {
            report.supersededLegacy += 1;
          }
        } catch {
          report.skipped += 1;
          report.degraded = true;
        }
      }
      if (report.skipped > 0) report.reason = "some_legacy_facts_not_migrated";
      return report;
    } catch (error) {
      report.degraded = true;
      report.reason = error instanceof Error ? error.message : "legacy_migration_failed";
      return report;
    }
  }

  async list(userId: string, limit = 100): Promise<MemoryServiceHit[]> {
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      return this.legacyStore.listMemories(userId, { status: "active", limit }).map(mapLegacyMemory);
    }
    if (!isEligiblePersistentUserId(userId)) return [];
    const migration = await this.migrateLegacyMemories(userId);
    const facts = listPersistentFacts(userId, { limit: Math.max(1, Math.min(200, limit)) });
    if (migration.degraded && migration.skipped > 0) {
      const legacy = this.legacyStore.listMemories(userId, { status: "active", limit }).map(mapLegacyMemory);
      const seen = new Set(facts.map((fact) => fact.content.trim().toLocaleLowerCase()));
      return [...facts.map((fact) => mapPersistentFact(fact)), ...legacy.filter((item) => {
        const key = item.content.trim().toLocaleLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })].slice(0, limit);
    }
    return facts.map((fact) => mapPersistentFact(fact));
  }

  async search(userId: string, query: string, limit = 8): Promise<MemoryServiceSearchResult> {
    const clean = String(query || "").trim();
    if (!clean) return { memories: [], backend: this.isEnabled() ? "persistent-sqlite" : "legacy-sqlite-mem0", degraded: false };
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      const legacy = await this.legacyStore.recallMemoriesWithMem0(userId, clean, { limit });
      return { memories: legacy.map(mapLegacyMemory), backend: "legacy-sqlite-mem0", degraded: false };
    }
    if (!isEligiblePersistentUserId(userId)) {
      return { memories: [], backend: "persistent-sqlite", degraded: true, reason: "persistent_memory_requires_authenticated_user" };
    }

    const migration = await this.migrateLegacyMemories(userId);
    const found = await queryPersistentFacts({ userId, query: clean, limit, skipVector: false });
    const memories = found.map((hit: PersistentMemorySearchHit) => mapPersistentFact(hit.fact, hit.score));
    if (migration.degraded && migration.skipped > 0) {
      const legacy = await this.legacyStore.recallMemoriesWithMem0(userId, clean, { limit });
      const seen = new Set(memories.map((item) => item.content.toLocaleLowerCase()));
      for (const item of legacy) {
        const mapped = mapLegacyMemory(item);
        const key = mapped.content.toLocaleLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          memories.push(mapped);
        }
      }
      return { memories: memories.slice(0, limit), backend: "legacy-fallback", degraded: true, reason: migration.reason };
    }
    return { memories, backend: "persistent-sqlite", degraded: false };
  }

  async remember(input: {
    userId: string;
    content: string;
    category?: MemoryCategory | PersistentFactCategory;
    canonicalKey?: string;
    keywords?: string;
    confidence?: number;
    importance?: number;
    source?: string;
    sessionId?: string;
    replacesConflictingKey?: boolean;
    expiresAt?: number | null;
  }): Promise<MemoryServiceWriteResult> {
    const content = String(input.content || "").trim();
    if (!content) return { ok: false, error: "content_required" };
    if (this.isEnabled() && !isEligiblePersistentUserId(input.userId)) {
      return { ok: false, error: "guest_memory_forbidden" };
    }
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(input.userId);
      const legacyCategory = (input.category || "fact") as MemoryCategory;
      const result = this.legacyStore.upsertMemory({
        userId: input.userId,
        category: legacyCategory,
        summary: content,
        canonicalKey: input.canonicalKey,
        keywords: input.keywords,
        confidence: input.confidence,
        importance: input.importance,
        sourceSessionId: input.sessionId,
        sourceQuote: content,
        replacesConflictingKey: input.replacesConflictingKey,
      });
      if (!result.memory || result.action === "rejected") {
        return { ok: false, error: "legacy_memory_rejected" };
      }
      const mapped = getPersistentFactForLegacyMemory(input.userId, result.memory.id);
      if (mapped?.status === "active") {
        const synced = await updatePersistentFact({
          userId: input.userId,
          factId: mapped.id,
          content,
          category: mapLegacyCategory(result.memory.category),
          confidence: result.memory.confidence,
          importance: result.memory.importance,
          keywords: input.keywords || content,
          skipVector: false,
        });
        if (!synced.ok) return { ok: false, error: synced.error || "canonical_memory_sync_failed" };
      }
      return { ok: true, action: result.action, memory: mapLegacyMemory(result.memory) };
    }
    await this.migrateLegacyMemories(input.userId);
    const result = await createPersistentFact({
      userId: input.userId,
      content,
      category: input.category && (PERSISTENT_FACT_CATEGORIES as string[]).includes(input.category)
        ? input.category as PersistentFactCategory
        : mapLegacyCategory((input.category || "fact") as MemoryCategory),
      canonicalKey: input.canonicalKey,
      keywords: input.keywords || content,
      confidence: input.confidence,
      importance: input.importance,
      source: input.source || (input.sessionId ? "session:" + input.sessionId : "conversation"),
      replacesConflictingKey: input.replacesConflictingKey,
      expiresAt: input.expiresAt,
    });
    return result.ok && result.fact
      ? { ok: true, action: "inserted", memory: mapPersistentFact(result.fact) }
      : { ok: false, error: result.error || "memory_write_failed" };
  }

  async correct(userId: string, factId: string, nextContent: string): Promise<MemoryServiceWriteResult> {
    const content = String(nextContent || "").trim();
    if (!content) return { ok: false, error: "content_required" };
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      const legacy = this.legacyStore.listMemories(userId, { status: "active", limit: 200 }).find((item) => item.id === factId);
      if (!legacy) return { ok: false, error: "memory_not_found" };
      const mapped = getPersistentFactForLegacyMemory(userId, factId);
      const updated = this.legacyStore.updateMemory(userId, factId, { summary: content });
      if (!updated) return { ok: false, error: "memory_update_failed" };
      if (mapped?.status === "active") {
        const synced = await updatePersistentFact({
          userId,
          factId: mapped.id,
          content,
          category: mapLegacyCategory(updated.category),
          confidence: 1,
          importance: updated.importance,
          keywords: content,
          skipVector: false,
        });
        if (!synced.ok) return { ok: false, error: synced.error || "canonical_memory_sync_failed" };
      }
      return { ok: true, action: "updated", memory: mapLegacyMemory(updated) };
    }

    await this.migrateLegacyMemories(userId);
    let current: PersistentMemoryFact | undefined;
    const mapped = getPersistentFactForLegacyMemory(userId, factId);
    if (mapped) current = mapped;
    if (!current) current = listPersistentFacts(userId, { limit: 200 }).find((fact) => fact.id === factId);
    if (!current) return { ok: false, error: "memory_not_found" };
    if (current.content === content) return { ok: true, action: "updated", memory: mapPersistentFact(current) };

    const canonicalKey = current.canonicalKey || "correction:" + current.id;
    const created = await createPersistentFact({
      userId,
      content,
      category: current.category,
      source: "user_correction",
      confidence: 1,
      importance: current.importance,
      canonicalKey,
      keywords: content,
      replacesConflictingKey: true,
    });
    if (!created.ok || !created.fact) return { ok: false, error: created.error || "memory_correction_failed" };
    if (current.status === "active" && current.id !== created.fact.id) {
      supersedePersistentFact(userId, current.id, created.fact.id);
    }
    const legacyId = current.legacyMemoryId || (mapped ? factId : null);
    if (legacyId) remapPersistentFactForLegacyMemory(userId, legacyId, created.fact.id);
    return { ok: true, action: "superseded", memory: mapPersistentFact(created.fact) };
  }

  async update(
    userId: string,
    factId: string,
    patch: {
      summary?: string;
      category?: MemoryCategory;
      importance?: number;
      confidence?: number;
      status?: "active" | "superseded" | "archived" | "deleted";
    },
  ): Promise<MemoryServiceWriteResult> {
    if (!isEligiblePersistentUserId(userId)) return { ok: false, error: "guest_memory_forbidden" };

    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      if (patch.status === "archived" || patch.status === "deleted") return this.delete(userId, factId);
      const updated = this.legacyStore.updateMemory(userId, factId, {
        summary: patch.summary,
        category: patch.category,
        importance: patch.importance,
        confidence: patch.confidence,
        status: patch.status,
      });
      if (!updated) return { ok: false, error: "memory_not_found_or_invalid" };
      const mapped = getPersistentFactForLegacyMemory(userId, factId);
      if (mapped?.status === "active" && patch.status === "superseded") {
        deletePersistentFact(userId, mapped.id);
      } else if (mapped?.status === "active") {
        const synced = await updatePersistentFact({
          userId,
          factId: mapped.id,
          content: updated.summary,
          category: mapLegacyCategory(updated.category),
          confidence: updated.confidence,
          importance: updated.importance,
          keywords: updated.keywords || updated.summary,
          skipVector: false,
        });
        if (!synced.ok) return { ok: false, error: synced.error || "canonical_memory_sync_failed" };
      }
      return { ok: true, action: "updated", memory: mapLegacyMemory(updated) };
    }

    await this.migrateLegacyMemories(userId);
    const mapped = getPersistentFactForLegacyMemory(userId, factId);
    const current = mapped || listPersistentFacts(userId, { limit: 200 }).find(fact => fact.id === factId);
    if (!current || current.status !== "active") return { ok: false, error: "memory_not_found" };
    if (patch.status === "archived" || patch.status === "deleted" || patch.status === "superseded") {
      const deleted = deletePersistentFact(userId, current.id);
      return deleted.deleted
        ? { ok: true, action: "deleted" }
        : { ok: false, error: "memory_delete_failed" };
    }
    const updated = await updatePersistentFact({
      userId,
      factId: current.id,
      content: patch.summary,
      category: patch.category ? mapLegacyCategory(patch.category) : current.category,
      importance: patch.importance,
      confidence: patch.confidence,
      keywords: patch.summary,
      skipVector: false,
    });
    return updated.ok && updated.fact
      ? { ok: true, action: "updated", memory: mapPersistentFact(updated.fact) }
      : { ok: false, error: updated.error || "memory_update_failed" };
  }

  async delete(userId: string, factId: string): Promise<MemoryServiceWriteResult> {
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      const mapped = getPersistentFactForLegacyMemory(userId, factId);
      const deleted = this.legacyStore.deleteMemory(userId, factId);
      if (!deleted) return { ok: false, error: "memory_not_found" };
      if (mapped?.status === "active") deletePersistentFact(userId, mapped.id);
      return { ok: true, action: "deleted" };
    }
    if (!isEligiblePersistentUserId(userId)) return { ok: false, error: "guest_memory_forbidden" };
    await this.migrateLegacyMemories(userId);
    const mapped = getPersistentFactForLegacyMemory(userId, factId);
    const targetId = mapped?.id || factId;
    const result = deletePersistentFact(userId, targetId);
    return result.ok && result.deleted
      ? { ok: true, action: "deleted" }
      : { ok: false, error: "memory_not_found" };
  }

  async forgetMatching(userId: string, query: string): Promise<number> {
    const clean = String(query || "").trim();
    if (!clean) return 0;
    if (!this.isEnabled()) {
      this.restoreMigratedLegacyMemories(userId);
      const before = this.legacyStore.listMemories(userId, { status: "active", limit: 200 });
      const removed = this.legacyStore.deleteMemoriesMatching(userId, clean);
      if (removed > 0) {
        const remaining = new Set(this.legacyStore.listMemories(userId, { status: "active", limit: 200 }).map(item => item.id));
        for (const legacy of before) {
          if (remaining.has(legacy.id)) continue;
          const mapped = getPersistentFactForLegacyMemory(userId, legacy.id);
          if (mapped?.status === "active") deletePersistentFact(userId, mapped.id);
        }
      }
      return removed;
    }
    if (!isEligiblePersistentUserId(userId)) return 0;
    await this.migrateLegacyMemories(userId);
    const facts = listPersistentFacts(userId, { limit: 200 });
    let removed = 0;
    for (const fact of facts) {
      if (lexicalMatch(clean, fact.content + " " + fact.keywords)) {
        if (deletePersistentFact(userId, fact.id).deleted) removed += 1;
      }
    }
    return removed;
  }
}

export const memoryService = new MemoryService();

/**
 * ONE Procedural Memory · Playbooks
 *
 * Successful steps are stored only after the independent verifier has accepted
 * the task. Failed attempts contribute pitfalls only, never executable steps.
 * Every read/write is owner-scoped.
 */
import { getRuntimeDb, newRuntimeId } from "../agentRuntime/runtimeDb.ts";
import { isEligiblePersistentUserId } from "./persistentMemory.ts";

export interface AgentPlaybook {
  id: string;
  userId: string;
  triggerPattern: string;
  domain: string;
  verifiedSteps: string[];
  pitfalls: string[];
  successCount: number;
  failCount: number;
  lastVerifiedAt: number | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  successRate: number;
}
interface PlaybookRow {
  id: string; user_id: string; trigger_pattern: string; domain: string;
  verified_steps_json: string; pitfalls_json: string; success_count: number;
  fail_count: number; last_verified_at: number | null; enabled: number;
  created_at: number; updated_at: number;
}
function parseStringArray(raw: string): string[] {
  try {
    const data: unknown = JSON.parse(raw || "[]");
    return Array.isArray(data) ? data.filter((item): item is string => typeof item === "string").slice(0, 24) : [];
  } catch { return []; }
}
function hydrate(row: PlaybookRow): AgentPlaybook {
  const successes = Math.max(0, Number(row.success_count || 0));
  const failures = Math.max(0, Number(row.fail_count || 0));
  return {
    id: row.id, userId: row.user_id, triggerPattern: row.trigger_pattern, domain: row.domain,
    verifiedSteps: parseStringArray(row.verified_steps_json), pitfalls: parseStringArray(row.pitfalls_json),
    successCount: successes, failCount: failures, lastVerifiedAt: row.last_verified_at == null ? null : Number(row.last_verified_at),
    enabled: Number(row.enabled) === 1, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    successRate: successes + failures > 0 ? successes / (successes + failures) : 0,
  };
}
function normalizeList(values: string[], max = 16): string[] {
  return Array.from(new Set(values.map((value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 280)).filter(Boolean))).slice(0, max);
}
function tokenize(value: string): Set<string> {
  const words = value.toLocaleLowerCase().match(/[a-z0-9_\u0600-\u06ff]{2,}/g) || [];
  const han = value.match(/[\u4e00-\u9fff]+/g) || [];
  const tokens = new Set(words);
  for (const run of han) {
    if (run.length === 1) tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
  }
  return tokens;
}
function similarity(query: string, pattern: string, domain: string): number {
  const a = tokenize(query), b = tokenize(pattern + " " + domain);
  if (a.size === 0 || b.size === 0) return 0;
  let matches = 0;
  for (const token of a) if (b.has(token)) matches += 1;
  return matches / Math.max(1, Math.sqrt(a.size * b.size));
}

export interface RecordPlaybookInput {
  userId: string;
  triggerPattern: string;
  domain?: string;
  verifiedSteps: string[];
  pitfalls?: string[];
}
export function recordVerifiedPlaybook(input: RecordPlaybookInput): AgentPlaybook | null {
  if (!isEligiblePersistentUserId(input.userId)) return null;
  const triggerPattern = String(input.triggerPattern || "").replace(/\s+/g, " ").trim().slice(0, 240);
  const steps = normalizeList(input.verifiedSteps, 12);
  if (!triggerPattern || steps.length === 0) return null;
  const domain = String(input.domain || "general").trim().slice(0, 64) || "general";
  const pitfalls = normalizeList(input.pitfalls || [], 12);
  const db = getRuntimeDb();
  const now = Date.now();
  const existing = db.prepare(
    "SELECT * FROM agent_playbooks WHERE user_id = ? AND domain = ? AND trigger_pattern = ? LIMIT 1"
  ).get(input.userId, domain, triggerPattern) as unknown as PlaybookRow | undefined;
  const id = existing?.id || newRuntimeId("pb");
  const mergedSteps = existing ? normalizeList([...parseStringArray(existing.verified_steps_json), ...steps], 12) : steps;
  const mergedPitfalls = existing ? normalizeList([...parseStringArray(existing.pitfalls_json), ...pitfalls], 12) : pitfalls;
  if (existing) {
    db.prepare(
      "UPDATE agent_playbooks SET verified_steps_json = ?, pitfalls_json = ?, success_count = success_count + 1, last_verified_at = ?, updated_at = ?, enabled = 1 WHERE id = ? AND user_id = ?"
    ).run(JSON.stringify(mergedSteps), JSON.stringify(mergedPitfalls), now, now, id, input.userId);
  } else {
    db.prepare(
      "INSERT INTO agent_playbooks (id, user_id, trigger_pattern, domain, verified_steps_json, pitfalls_json, success_count, fail_count, last_verified_at, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, 1, ?, ?)"
    ).run(id, input.userId, triggerPattern, domain, JSON.stringify(steps), JSON.stringify(pitfalls), now, now, now);
  }
  const row = db.prepare("SELECT * FROM agent_playbooks WHERE id = ? AND user_id = ?").get(id, input.userId) as unknown as PlaybookRow;
  return hydrate(row);
}

/** A failed trace records only a pitfall; it never creates runnable steps by itself. */
export function recordPlaybookFailure(input: {
  userId: string; triggerPattern: string; domain?: string; pitfalls: string[];
}): AgentPlaybook | null {
  if (!isEligiblePersistentUserId(input.userId)) return null;
  const triggerPattern = String(input.triggerPattern || "").replace(/\s+/g, " ").trim().slice(0, 240);
  const pitfalls = normalizeList(input.pitfalls, 12);
  if (!triggerPattern || pitfalls.length === 0) return null;
  const domain = String(input.domain || "general").trim().slice(0, 64) || "general";
  const db = getRuntimeDb(), now = Date.now();
  const existing = db.prepare(
    "SELECT * FROM agent_playbooks WHERE user_id = ? AND domain = ? AND trigger_pattern = ? LIMIT 1"
  ).get(input.userId, domain, triggerPattern) as unknown as PlaybookRow | undefined;
  const id = existing?.id || newRuntimeId("pb");
  if (existing) {
    db.prepare(
      "UPDATE agent_playbooks SET pitfalls_json = ?, fail_count = fail_count + 1, updated_at = ? WHERE id = ? AND user_id = ?"
    ).run(JSON.stringify(normalizeList([...parseStringArray(existing.pitfalls_json), ...pitfalls], 12)), now, id, input.userId);
  } else {
    db.prepare(
      "INSERT INTO agent_playbooks (id, user_id, trigger_pattern, domain, verified_steps_json, pitfalls_json, success_count, fail_count, last_verified_at, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', ?, 0, 1, NULL, 1, ?, ?)"
    ).run(id, input.userId, triggerPattern, domain, JSON.stringify(pitfalls), now, now);
  }
  const row = db.prepare("SELECT * FROM agent_playbooks WHERE id = ? AND user_id = ?").get(id, input.userId) as unknown as PlaybookRow;
  return hydrate(row);
}

export function listAgentPlaybooks(userId: string, includeDisabled = false): AgentPlaybook[] {
  if (!isEligiblePersistentUserId(userId)) return [];
  const sql = "SELECT * FROM agent_playbooks WHERE user_id = ? " +
    (includeDisabled ? "" : "AND enabled = 1 ") +
    "ORDER BY success_count DESC, last_verified_at DESC, updated_at DESC LIMIT 100";
  const rows = getRuntimeDb().prepare(sql).all(userId) as unknown as PlaybookRow[];
  return rows.map(hydrate);
}
export function searchAgentPlaybooks(userId: string, query: string, limit = 4): AgentPlaybook[] {
  if (!isEligiblePersistentUserId(userId)) return [];
  const q = String(query || "").trim();
  if (!q) return [];
  const rows = listAgentPlaybooks(userId).filter((row) => row.verifiedSteps.length > 0 && row.successCount > 0);
  return rows.map((row) => {
    const score = similarity(q, row.triggerPattern, row.domain);
    const reliability = row.successCount / Math.max(1, row.successCount + row.failCount);
    return { row, score: score * 0.75 + reliability * 0.25 };
  }).filter((item) => item.score >= 0.08)
    .sort((a, b) => b.score - a.score || b.row.successCount - a.row.successCount)
    .slice(0, Math.max(1, Math.min(10, limit)))
    .map((item) => item.row);
}
export function setAgentPlaybookEnabled(userId: string, playbookId: string, enabled: boolean): boolean {
  if (!isEligiblePersistentUserId(userId)) return false;
  const result = getRuntimeDb().prepare(
    "UPDATE agent_playbooks SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?"
  ).run(enabled ? 1 : 0, Date.now(), playbookId, userId);
  return Number(result.changes || 0) > 0;
}
export function deleteAgentPlaybook(userId: string, playbookId: string): boolean {
  if (!isEligiblePersistentUserId(userId)) return false;
  const result = getRuntimeDb().prepare("DELETE FROM agent_playbooks WHERE id = ? AND user_id = ?")
    .run(playbookId, userId);
  return Number(result.changes || 0) > 0;
}

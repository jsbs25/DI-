/**
 * ONE 3.0 — Unified Intelligence Core Isolated Store
 * Stores per-user Personal OS items, Research reports, Knowledge Links,
 * authorized cross-module consent settings, AI task lifecycles, and Media state
 * in a dedicated file (`server_data/unified_core_v3.json`) guarded by a WriteMutex.
 * Never modifies or overwrites existing `server_data.json` or SQLite DBs.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type OneModuleId =
  | 'globe'
  | 'aihub'
  | 'interpreter'
  | 'arabic-learning'
  | 'library'
  | 'research'
  | 'media'
  | 'chat'
  | 'personal-os';

export interface UnifiedConsentSettings {
  shareLibraryWithLanguage: boolean;
  shareTranslationWithLanguage: boolean;
  shareResearchWithAi: boolean;
  sharePersonalOsWithAi: boolean;
  updatedAt: string;
}

export interface UnifiedTask {
  id: string;
  title: string;
  notes?: string;
  dueAt?: string;
  priority: 'low' | 'medium' | 'high';
  completed: boolean;
  sourceModule?: OneModuleId;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedReminder {
  id: string;
  title: string;
  remindAt: string;
  repeat: 'none' | 'daily' | 'weekdays' | 'weekly';
  active: boolean;
  firedAt?: string;
  createdAt: string;
}

export interface UnifiedCalendarEvent {
  id: string;
  title: string;
  startAt: string;
  endAt?: string;
  location?: string;
  notes?: string;
  createdAt: string;
}

export interface UnifiedHistoryItem {
  id: string;
  module: OneModuleId;
  action: string;
  title: string;
  targetId?: string;
  timestamp: string;
}

export type KnowledgeNodeType = 'book' | 'vocab' | 'annotation' | 'research' | 'translation';

export interface KnowledgeLink {
  id: string;
  sourceType: KnowledgeNodeType;
  sourceId: string;
  sourceLabel: string;
  targetType: KnowledgeNodeType;
  targetId: string;
  targetLabel: string;
  relation: 'references' | 'extracted_from' | 'studied_in' | 'translated_from' | 'saved_to';
  note?: string;
  createdAt: string;
}

export interface ResearchSource {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  verified: boolean;
  httpStatus?: number;
  extractedChars?: number;
}

export interface ResearchReport {
  id: string;
  query: string;
  title: string;
  summary: string;
  keyFindings: string[];
  sections: Array<{ heading: string; content: string }>;
  sources: ResearchSource[];
  savedBookId?: string;
  createdAt: string;
}

export type AiTaskLifecycleStatus = 'planned' | 'executing' | 'verifying' | 'succeeded' | 'failed';

export interface AiTaskStep {
  id: string;
  label: string;
  tool?: string;
  status: AiTaskLifecycleStatus;
  detail?: string;
  elapsedMs?: number;
}

export interface AiTaskRecord {
  id: string;
  goal: string;
  model: string;
  status: AiTaskLifecycleStatus;
  steps: AiTaskStep[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MediaPlaybackState {
  kind: 'music' | 'video';
  itemId: string;
  title: string;
  artistOrChannel?: string;
  positionSec: number;
  durationSec: number;
  subtitleLang?: 'off' | 'zh' | 'en' | 'ar';
  updatedAt: string;
}

export interface UserUnifiedBucket {
  userId: string;
  consent: UnifiedConsentSettings;
  tasks: UnifiedTask[];
  reminders: UnifiedReminder[];
  events: UnifiedCalendarEvent[];
  history: UnifiedHistoryItem[];
  researchReports: ResearchReport[];
  knowledgeLinks: KnowledgeLink[];
  aiTasks: AiTaskRecord[];
  mediaState: MediaPlaybackState | null;
}

export interface PerfMetricSample {
  metric: string;
  durationMs: number;
  cached: boolean;
  timestamp: string;
}

interface PersistedUnifiedState {
  version: number;
  users: Record<string, UserUnifiedBucket>;
}

const DEFAULT_CONSENT = (): UnifiedConsentSettings => ({
  shareLibraryWithLanguage: true,
  shareTranslationWithLanguage: true,
  shareResearchWithAi: true,
  sharePersonalOsWithAi: false,
  updatedAt: new Date().toISOString(),
});

function createEmptyBucket(userId: string): UserUnifiedBucket {
  return {
    userId,
    consent: DEFAULT_CONSENT(),
    tasks: [],
    reminders: [],
    events: [],
    history: [],
    researchReports: [],
    knowledgeLinks: [],
    aiTasks: [],
    mediaState: null,
  };
}

export class UnifiedCoreStore {
  private readonly filePath: string;
  private state: PersistedUnifiedState = { version: 1, users: {} };
  private writeChain: Promise<void> = Promise.resolve();
  private perfRing: PerfMetricSample[] = [];
  private searchCache = new Map<string, { value: any; expiresAt: number }>();

  constructor(customFilePath?: string) {
    const dataDir = path.resolve(
      process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
    );
    this.filePath = customFilePath || path.join(dataDir, 'unified_core_v3.json');
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as PersistedUnifiedState;
      if (parsed && typeof parsed === 'object' && parsed.users && typeof parsed.users === 'object') {
        this.state = { version: 1, users: parsed.users };
      }
    } catch {
      // Preserve clean fallback without throwing on corrupt cache file
      this.state = { version: 1, users: {} };
    }
  }

  private schedulePersist(): void {
    const snapshot = JSON.stringify(this.state, null, 2);
    const target = this.filePath;
    this.writeChain = this.writeChain
      .then(async () => {
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
        await fs.promises.writeFile(tmp, snapshot, 'utf-8');
        await fs.promises.rename(tmp, target);
      })
      .catch((err) => {
        console.warn('[UnifiedCoreStore] Persist failed:', err?.message || err);
      });
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private ensureBucket(userId: string): UserUnifiedBucket {
    const cleanId = String(userId || '').trim();
    if (!cleanId) throw new Error('Valid userId is required for isolated storage');
    let bucket = this.state.users[cleanId];
    if (!bucket) {
      bucket = createEmptyBucket(cleanId);
      this.state.users[cleanId] = bucket;
    }
    return bucket;
  }

  getBucket(userId: string): UserUnifiedBucket {
    return this.ensureBucket(userId);
  }

  invalidateSearchCacheForUser(userId: string): void {
    const prefix = `${userId}::`;
    for (const key of this.searchCache.keys()) {
      if (key.startsWith(prefix)) this.searchCache.delete(key);
    }
  }

  getCachedSearch<T>(userId: string, query: string): T | null {
    const key = `${userId}::${query.trim().toLowerCase()}`;
    const hit = this.searchCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= Date.now()) {
      this.searchCache.delete(key);
      return null;
    }
    return hit.value as T;
  }

  setCachedSearch<T>(userId: string, query: string, value: T, ttlMs = 45_000): void {
    const key = `${userId}::${query.trim().toLowerCase()}`;
    if (this.searchCache.size >= 400) {
      const oldest = this.searchCache.keys().next().value;
      if (oldest !== undefined) this.searchCache.delete(oldest);
    }
    this.searchCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  updateConsent(
    userId: string,
    patch: Partial<Omit<UnifiedConsentSettings, 'updatedAt'>>,
  ): UnifiedConsentSettings {
    const bucket = this.ensureBucket(userId);
    bucket.consent = {
      ...bucket.consent,
      ...(typeof patch.shareLibraryWithLanguage === 'boolean'
        ? { shareLibraryWithLanguage: patch.shareLibraryWithLanguage }
        : {}),
      ...(typeof patch.shareTranslationWithLanguage === 'boolean'
        ? { shareTranslationWithLanguage: patch.shareTranslationWithLanguage }
        : {}),
      ...(typeof patch.shareResearchWithAi === 'boolean'
        ? { shareResearchWithAi: patch.shareResearchWithAi }
        : {}),
      ...(typeof patch.sharePersonalOsWithAi === 'boolean'
        ? { sharePersonalOsWithAi: patch.sharePersonalOsWithAi }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    this.schedulePersist();
    return bucket.consent;
  }

  // ---- Personal OS: Tasks ----
  listTasks(userId: string): UnifiedTask[] {
    return [...this.ensureBucket(userId).tasks];
  }

  createTask(
    userId: string,
    input: { title: string; notes?: string; dueAt?: string; priority?: 'low' | 'medium' | 'high'; sourceModule?: OneModuleId },
  ): UnifiedTask {
    const bucket = this.ensureBucket(userId);
    const now = new Date().toISOString();
    const task: UnifiedTask = {
      id: `task_${crypto.randomBytes(6).toString('hex')}`,
      title: input.title.trim().slice(0, 200),
      notes: input.notes ? input.notes.trim().slice(0, 1000) : undefined,
      dueAt: input.dueAt ? input.dueAt.trim().slice(0, 64) : undefined,
      priority: input.priority === 'high' || input.priority === 'low' ? input.priority : 'medium',
      completed: false,
      sourceModule: input.sourceModule || 'personal-os',
      createdAt: now,
      updatedAt: now,
    };
    bucket.tasks.unshift(task);
    bucket.tasks = bucket.tasks.slice(0, 500);
    this.invalidateSearchCacheForUser(userId);
    this.schedulePersist();
    return task;
  }

  updateTask(
    userId: string,
    taskId: string,
    patch: Partial<Pick<UnifiedTask, 'title' | 'notes' | 'dueAt' | 'priority' | 'completed'>>,
  ): UnifiedTask | null {
    const bucket = this.ensureBucket(userId);
    const found = bucket.tasks.find((t) => t.id === taskId);
    if (!found) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) found.title = patch.title.trim().slice(0, 200);
    if (typeof patch.notes === 'string') found.notes = patch.notes.trim().slice(0, 1000);
    if (typeof patch.dueAt === 'string') found.dueAt = patch.dueAt.trim().slice(0, 64) || undefined;
    if (patch.priority === 'low' || patch.priority === 'medium' || patch.priority === 'high') {
      found.priority = patch.priority;
    }
    if (typeof patch.completed === 'boolean') found.completed = patch.completed;
    found.updatedAt = new Date().toISOString();
    this.invalidateSearchCacheForUser(userId);
    this.schedulePersist();
    return found;
  }

  deleteTask(userId: string, taskId: string): boolean {
    const bucket = this.ensureBucket(userId);
    const before = bucket.tasks.length;
    bucket.tasks = bucket.tasks.filter((t) => t.id !== taskId);
    if (bucket.tasks.length !== before) {
      this.invalidateSearchCacheForUser(userId);
      this.schedulePersist();
      return true;
    }
    return false;
  }

  // ---- Personal OS: Reminders ----
  listReminders(userId: string): UnifiedReminder[] {
    return [...this.ensureBucket(userId).reminders];
  }

  createReminder(
    userId: string,
    input: { title: string; remindAt: string; repeat?: UnifiedReminder['repeat'] },
  ): UnifiedReminder {
    const bucket = this.ensureBucket(userId);
    const rem: UnifiedReminder = {
      id: `rem_${crypto.randomBytes(6).toString('hex')}`,
      title: input.title.trim().slice(0, 200),
      remindAt: input.remindAt.trim().slice(0, 64),
      repeat:
        input.repeat === 'daily' || input.repeat === 'weekdays' || input.repeat === 'weekly'
          ? input.repeat
          : 'none',
      active: true,
      createdAt: new Date().toISOString(),
    };
    bucket.reminders.unshift(rem);
    bucket.reminders = bucket.reminders.slice(0, 300);
    this.invalidateSearchCacheForUser(userId);
    this.schedulePersist();
    return rem;
  }

  toggleReminder(userId: string, reminderId: string, active: boolean): UnifiedReminder | null {
    const bucket = this.ensureBucket(userId);
    const rem = bucket.reminders.find((r) => r.id === reminderId);
    if (!rem) return null;
    rem.active = active;
    this.schedulePersist();
    return rem;
  }

  deleteReminder(userId: string, reminderId: string): boolean {
    const bucket = this.ensureBucket(userId);
    const before = bucket.reminders.length;
    bucket.reminders = bucket.reminders.filter((r) => r.id !== reminderId);
    if (bucket.reminders.length !== before) {
      this.invalidateSearchCacheForUser(userId);
      this.schedulePersist();
      return true;
    }
    return false;
  }

  // ---- Personal OS: Calendar Events ----
  listEvents(userId: string): UnifiedCalendarEvent[] {
    return [...this.ensureBucket(userId).events].sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  createEvent(
    userId: string,
    input: { title: string; startAt: string; endAt?: string; location?: string; notes?: string },
  ): UnifiedCalendarEvent {
    const bucket = this.ensureBucket(userId);
    const ev: UnifiedCalendarEvent = {
      id: `evt_${crypto.randomBytes(6).toString('hex')}`,
      title: input.title.trim().slice(0, 200),
      startAt: input.startAt.trim().slice(0, 64),
      endAt: input.endAt ? input.endAt.trim().slice(0, 64) : undefined,
      location: input.location ? input.location.trim().slice(0, 140) : undefined,
      notes: input.notes ? input.notes.trim().slice(0, 600) : undefined,
      createdAt: new Date().toISOString(),
    };
    bucket.events.push(ev);
    bucket.events = bucket.events.slice(-400);
    this.invalidateSearchCacheForUser(userId);
    this.schedulePersist();
    return ev;
  }

  deleteEvent(userId: string, eventId: string): boolean {
    const bucket = this.ensureBucket(userId);
    const before = bucket.events.length;
    bucket.events = bucket.events.filter((e) => e.id !== eventId);
    if (bucket.events.length !== before) {
      this.invalidateSearchCacheForUser(userId);
      this.schedulePersist();
      return true;
    }
    return false;
  }

  // ---- Cross-Module History ----
  addHistory(
    userId: string,
    input: { module: OneModuleId; action: string; title: string; targetId?: string },
  ): UnifiedHistoryItem {
    const bucket = this.ensureBucket(userId);
    const item: UnifiedHistoryItem = {
      id: `hist_${crypto.randomBytes(5).toString('hex')}`,
      module: input.module,
      action: input.action.trim().slice(0, 64),
      title: input.title.trim().slice(0, 200),
      targetId: input.targetId ? String(input.targetId).slice(0, 120) : undefined,
      timestamp: new Date().toISOString(),
    };
    bucket.history.unshift(item);
    bucket.history = bucket.history.slice(0, 200);
    this.schedulePersist();
    return item;
  }

  listHistory(userId: string, limit = 25): UnifiedHistoryItem[] {
    return this.ensureBucket(userId).history.slice(0, Math.min(100, Math.max(1, limit)));
  }

  // ---- Knowledge Graph Links ----
  addKnowledgeLink(userId: string, input: Omit<KnowledgeLink, 'id' | 'createdAt'>): KnowledgeLink {
    const bucket = this.ensureBucket(userId);
    const dup = bucket.knowledgeLinks.find(
      (l) =>
        l.sourceType === input.sourceType &&
        l.sourceId === input.sourceId &&
        l.targetType === input.targetType &&
        l.targetId === input.targetId &&
        l.relation === input.relation,
    );
    if (dup) return dup;
    const link: KnowledgeLink = {
      id: `klink_${crypto.randomBytes(6).toString('hex')}`,
      sourceType: input.sourceType,
      sourceId: String(input.sourceId).slice(0, 140),
      sourceLabel: String(input.sourceLabel).slice(0, 180),
      targetType: input.targetType,
      targetId: String(input.targetId).slice(0, 140),
      targetLabel: String(input.targetLabel).slice(0, 180),
      relation: input.relation,
      note: input.note ? String(input.note).slice(0, 400) : undefined,
      createdAt: new Date().toISOString(),
    };
    bucket.knowledgeLinks.unshift(link);
    bucket.knowledgeLinks = bucket.knowledgeLinks.slice(0, 1500);
    this.schedulePersist();
    return link;
  }

  listKnowledgeLinks(userId: string, nodeId?: string): KnowledgeLink[] {
    const all = this.ensureBucket(userId).knowledgeLinks;
    if (!nodeId) return [...all];
    return all.filter((l) => l.sourceId === nodeId || l.targetId === nodeId);
  }

  deleteKnowledgeLink(userId: string, linkId: string): boolean {
    const bucket = this.ensureBucket(userId);
    const before = bucket.knowledgeLinks.length;
    bucket.knowledgeLinks = bucket.knowledgeLinks.filter((l) => l.id !== linkId);
    if (bucket.knowledgeLinks.length !== before) {
      this.schedulePersist();
      return true;
    }
    return false;
  }

  // ---- Research Reports ----
  saveResearchReport(userId: string, report: Omit<ResearchReport, 'id' | 'createdAt'>): ResearchReport {
    const bucket = this.ensureBucket(userId);
    const created: ResearchReport = {
      ...report,
      id: `res_${crypto.randomBytes(6).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    bucket.researchReports.unshift(created);
    bucket.researchReports = bucket.researchReports.slice(0, 200);
    this.invalidateSearchCacheForUser(userId);
    this.schedulePersist();
    return created;
  }

  listResearchReports(userId: string): ResearchReport[] {
    return [...this.ensureBucket(userId).researchReports];
  }

  getResearchReport(userId: string, reportId: string): ResearchReport | null {
    return this.ensureBucket(userId).researchReports.find((r) => r.id === reportId) || null;
  }

  markResearchSavedToBook(userId: string, reportId: string, bookId: string): ResearchReport | null {
    const report = this.getResearchReport(userId, reportId);
    if (!report) return null;
    report.savedBookId = bookId;
    this.schedulePersist();
    return report;
  }

  // ---- AI Task Lifecycles ----
  upsertAiTask(userId: string, task: Omit<AiTaskRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): AiTaskRecord {
    const bucket = this.ensureBucket(userId);
    const now = new Date().toISOString();
    const existing = task.id ? bucket.aiTasks.find((t) => t.id === task.id) : undefined;
    if (existing) {
      existing.goal = task.goal.slice(0, 300);
      existing.model = task.model.slice(0, 80);
      existing.status = task.status;
      existing.steps = task.steps.slice(0, 20);
      existing.error = task.error ? task.error.slice(0, 400) : undefined;
      existing.updatedAt = now;
      this.schedulePersist();
      return existing;
    }
    const created: AiTaskRecord = {
      id: task.id || `aitask_${crypto.randomBytes(6).toString('hex')}`,
      goal: task.goal.slice(0, 300),
      model: task.model.slice(0, 80),
      status: task.status,
      steps: task.steps.slice(0, 20),
      error: task.error ? task.error.slice(0, 400) : undefined,
      createdAt: now,
      updatedAt: now,
    };
    bucket.aiTasks.unshift(created);
    bucket.aiTasks = bucket.aiTasks.slice(0, 100);
    this.schedulePersist();
    return created;
  }

  listAiTasks(userId: string): AiTaskRecord[] {
    return [...this.ensureBucket(userId).aiTasks];
  }

  // ---- Media Playback State ----
  saveMediaState(userId: string, state: Omit<MediaPlaybackState, 'updatedAt'>): MediaPlaybackState {
    const bucket = this.ensureBucket(userId);
    const saved: MediaPlaybackState = {
      ...state,
      title: String(state.title || '').slice(0, 200),
      positionSec: Math.max(0, Number(state.positionSec) || 0),
      durationSec: Math.max(0, Number(state.durationSec) || 0),
      updatedAt: new Date().toISOString(),
    };
    bucket.mediaState = saved;
    this.schedulePersist();
    return saved;
  }

  getMediaState(userId: string): MediaPlaybackState | null {
    return this.ensureBucket(userId).mediaState;
  }

  // ---- Real Measured Performance Ring Buffer ----
  recordPerf(metric: string, durationMs: number, cached = false): void {
    this.perfRing.push({
      metric: String(metric).slice(0, 80),
      durationMs: Math.max(0, Math.round(durationMs * 10) / 10),
      cached: Boolean(cached),
      timestamp: new Date().toISOString(),
    });
    if (this.perfRing.length > 500) {
      this.perfRing = this.perfRing.slice(-500);
    }
  }

  getPerfSummary(): Record<string, { count: number; cacheHits: number; p50Ms: number; p95Ms: number }> {
    const byMetric = new Map<string, PerfMetricSample[]>();
    for (const s of this.perfRing) {
      const list = byMetric.get(s.metric) || [];
      list.push(s);
      byMetric.set(s.metric, list);
    }
    const out: Record<string, { count: number; cacheHits: number; p50Ms: number; p95Ms: number }> = {};
    for (const [metric, samples] of byMetric.entries()) {
      const sorted = samples.map((s) => s.durationMs).sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
      out[metric] = {
        count: samples.length,
        cacheHits: samples.filter((s) => s.cached).length,
        p50Ms: p50,
        p95Ms: p95,
      };
    }
    return out;
  }
}

export const unifiedCoreStore = new UnifiedCoreStore();

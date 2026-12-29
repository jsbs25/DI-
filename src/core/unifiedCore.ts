/**
 * ONE 3.0 — Unified Intelligence Core (Client Bus & API Client)
 * Provides strict, typed inter-module event communication, authorized
 * cross-module context sync, unified activity history, and real measured
 * performance recording without cross-module internal state mutation.
 */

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

export interface UnifiedSearchResultItem {
  id: string;
  module: OneModuleId;
  type: 'book' | 'annotation' | 'vocab' | 'research' | 'task' | 'reminder' | 'event' | 'message';
  title: string;
  subtitle?: string;
  snippet?: string;
  targetId?: string;
  timestamp?: string;
}

export interface UnifiedSearchResponse {
  success: boolean;
  query: string;
  elapsedMs: number;
  cached: boolean;
  results: UnifiedSearchResultItem[];
}

export interface UnifiedObservatorySnapshot {
  library: {
    totalBooks: number;
    latestBook: { id: string; title: string; author: string; category: string } | null;
  };
  ai: {
    activeModels: number;
    totalModels: number;
    avgLatencyMs: number;
    primaryModel: string | null;
    recentTasks: AiTaskRecord[];
  };
  language: {
    totalCards: number;
    dueCards: number;
  };
  translation: {
    latestTitle: string | null;
    latestTimestamp: string | null;
  };
}

export interface UnifiedContextSnapshot {
  authenticated: boolean;
  userId?: string;
  memberNumber?: string;
  consent: UnifiedConsentSettings;
  counts: {
    openTasks: number;
    activeReminders: number;
    upcomingEvents: number;
    researchReports: number;
    knowledgeLinks: number;
    books: number;
  };
  recentHistory: UnifiedHistoryItem[];
  mediaState: MediaPlaybackState | null;
  activeAiTask: AiTaskRecord | null;
  observatory?: UnifiedObservatorySnapshot;
}

export interface CapturedVocabEntry {
  id: string;
  word: string;
  meaning?: string;
  root?: string;
  dialect?: string;
  sourceModule: OneModuleId;
  sourceId?: string;
  createdAt: string;
  synced?: boolean;
}

export interface FloatingLiveCaptionState {
  active: boolean;
  isRecording: boolean;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  latencyMs?: number | null;
  stability?: 'draft' | 'stable' | 'final';
}

export type OneCoreEventMap = {
  'one:vocab:captured': { word: string; meaning?: string; root?: string; dialect?: string; sourceModule: OneModuleId; sourceId?: string };
  'one:research:saved': { reportId: string; bookId: string; title: string };
  'one:reading:progress': { bookId: string; title: string; progress: number };
  'one:translation:segment': { sourceText: string; translatedText: string; sourceLang: string; targetLang: string; dialect?: string; firstPartialMs?: number };
  'one:interpreter:live-caption': FloatingLiveCaptionState;
  'one:task:updated': { action: 'created' | 'updated' | 'deleted'; taskId: string };
  'one:media:state': MediaPlaybackState;
  'one:ai:task-state': AiTaskRecord;
  'one:knowledge:linked': KnowledgeLink;
  'one:perf:metric': { metric: string; durationMs: number; cached?: boolean; meta?: Record<string, string | number | boolean> };
  'one:navigate': { tab: string; targetId?: string };
};

const CAPTURED_VOCAB_STORAGE_KEY = 'one-v3-captured-vocab';
const MAX_CAPTURED_VOCAB = 120;

export function getCapturedVocabBuffer(): CapturedVocabEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CAPTURED_VOCAB_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistCapturedVocab(
  payload: OneCoreEventMap['one:vocab:captured'],
): CapturedVocabEntry | null {
  const cleanWord = String(payload.word || '').trim();
  if (!cleanWord) return null;
  const entry: CapturedVocabEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    word: cleanWord,
    meaning: payload.meaning?.trim() || undefined,
    root: payload.root?.trim() || undefined,
    dialect: payload.dialect?.trim() || undefined,
    sourceModule: payload.sourceModule,
    sourceId: payload.sourceId,
    createdAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      const existing = getCapturedVocabBuffer();
      const filtered = existing.filter(
        (item) => item.word.toLowerCase() !== cleanWord.toLowerCase(),
      );
      const next = [entry, ...filtered].slice(0, MAX_CAPTURED_VOCAB);
      window.localStorage.setItem(CAPTURED_VOCAB_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
    } catch {
      // Ignore storage quota errors
    }
  }
  return entry;
}

export function removeCapturedVocabItem(wordOrId: string): CapturedVocabEntry[] {
  if (typeof window === 'undefined') return [];
  const next = getCapturedVocabBuffer().filter(
    (item) => item.id !== wordOrId && item.word.toLowerCase() !== wordOrId.toLowerCase(),
  );
  try {
    window.localStorage.setItem(CAPTURED_VOCAB_STORAGE_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

type EventHandler<K extends keyof OneCoreEventMap> = (payload: OneCoreEventMap[K]) => void;

class OneUnifiedEventBus {
  private listeners = new Map<keyof OneCoreEventMap, Set<EventHandler<any>>>();

  emit<K extends keyof OneCoreEventMap>(event: K, payload: OneCoreEventMap[K]): void {
    // Persist cross-module vocab captures even when Language Center is unmounted
    if (event === 'one:vocab:captured') {
      persistCapturedVocab(payload as OneCoreEventMap['one:vocab:captured']);
    }
    const handlers = this.listeners.get(event);
    if (handlers) {
      for (const fn of handlers) {
        try {
          fn(payload);
        } catch {
          // Never allow one module subscriber to break another module
        }
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent(event, { detail: payload }));
      } catch {
        // Ignore in non-DOM environments
      }
    }
  }

  on<K extends keyof OneCoreEventMap>(event: K, handler: EventHandler<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
}

export const oneCoreBus = new OneUnifiedEventBus();

const LOCAL_PERF_KEY = 'one-v3-perf-metrics';
const MAX_LOCAL_PERF = 80;

export interface LocalPerfSample {
  metric: string;
  durationMs: number;
  cached?: boolean;
  timestamp: string;
}

export function recordPerfMetric(
  metric: string,
  durationMs: number,
  cached?: boolean,
  meta?: Record<string, string | number | boolean>,
): void {
  const safeDuration = Math.max(0, Math.round(durationMs * 10) / 10);
  oneCoreBus.emit('one:perf:metric', { metric, durationMs: safeDuration, cached, meta });
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(LOCAL_PERF_KEY);
    const list: LocalPerfSample[] = raw ? JSON.parse(raw) : [];
    list.push({
      metric,
      durationMs: safeDuration,
      cached,
      timestamp: new Date().toISOString(),
    });
    const trimmed = list.slice(-MAX_LOCAL_PERF);
    window.localStorage.setItem(LOCAL_PERF_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
  try {
    void fetch('/api/unified/perf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metric, durationMs: safeDuration, cached: Boolean(cached), meta }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Ignore background telemetry errors
  }
}

export function getLocalPerfSamples(): LocalPerfSample[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_PERF_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function fetchUnifiedContext(): Promise<UnifiedContextSnapshot | null> {
  try {
    const res = await fetch('/api/unified/context', { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.success ? (data.context as UnifiedContextSnapshot) : null;
  } catch {
    return null;
  }
}

export async function recordUnifiedHistory(entry: {
  module: OneModuleId;
  action: string;
  title: string;
  targetId?: string;
}): Promise<void> {
  try {
    await fetch('/api/unified/personal-os/history', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch {
    // Non-blocking history recording
  }
}

export async function createKnowledgeLink(input: Omit<KnowledgeLink, 'id' | 'createdAt'>): Promise<KnowledgeLink | null> {
  try {
    const res = await fetch('/api/unified/knowledge-links', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.success && data.link) {
      oneCoreBus.emit('one:knowledge:linked', data.link as KnowledgeLink);
      return data.link as KnowledgeLink;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchKnowledgeLinks(nodeId?: string): Promise<KnowledgeLink[]> {
  try {
    const qs = nodeId ? `?nodeId=${encodeURIComponent(nodeId)}` : '';
    const res = await fetch(`/api/unified/knowledge-links${qs}`, { credentials: 'include' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.links) ? (data.links as KnowledgeLink[]) : [];
  } catch {
    return [];
  }
}

export async function updateUnifiedConsent(
  patch: Partial<Omit<UnifiedConsentSettings, 'updatedAt'>>,
): Promise<UnifiedConsentSettings | null> {
  try {
    const res = await fetch('/api/unified/consent', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.success ? (data.consent as UnifiedConsentSettings) : null;
  } catch {
    return null;
  }
}

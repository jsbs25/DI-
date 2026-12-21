/**
 * ONE 独一智声 — Shared Frontend Types, Cognitive Engine Models, Global Language Catalog & API Helpers
 */
import { apiUrl } from '../../../apiBase.ts';

export type SovereignCoreMode = 'realtime' | 'classroom';
export type ClassroomSubMode = 'classroom' | 'meeting';
export type SpeakerRoleKey = 'teacher' | 'student' | 'host' | 'participant' | 'self' | 'remote';
export type DualTrackLayout = 'side_by_side' | 'stacked_arabic';
export type InterpreterViewMode = 'stage' | 'immersive';
export type CognitiveTab = 'document' | 'mindmap' | 'citations' | 'uli';

export interface GlobalLanguageOption {
  code: string;
  zh: string;
  native: string;
  en: string;
  rtl?: boolean;
}

export const GLOBAL_LANGUAGES: GlobalLanguageOption[] = [
  { code: 'auto', zh: '全球语种自动识别', native: 'Auto Detect', en: 'Auto Detect' },
  { code: 'zh', zh: '中文（简体）', native: '简体中文', en: 'Chinese' },
  { code: 'en', zh: '英语', native: 'English', en: 'English' },
  { code: 'ar', zh: '阿拉伯语', native: 'العربية', en: 'Arabic', rtl: true },
  { code: 'ja', zh: '日语', native: '日本語', en: 'Japanese' },
  { code: 'ko', zh: '韩语', native: '한국어', en: 'Korean' },
  { code: 'fr', zh: '法语', native: 'Français', en: 'French' },
  { code: 'es', zh: '西班牙语', native: 'Español', en: 'Spanish' },
  { code: 'ru', zh: '俄语', native: 'Русский', en: 'Russian' },
  { code: 'de', zh: '德语', native: 'Deutsch', en: 'German' },
  { code: 'pt', zh: '葡萄牙语', native: 'Português', en: 'Portuguese' },
  { code: 'it', zh: '意大利语', native: 'Italiano', en: 'Italian' },
  { code: 'th', zh: '泰语', native: 'ไทย', en: 'Thai' },
  { code: 'vi', zh: '越南语', native: 'Tiếng Việt', en: 'Vietnamese' },
  { code: 'hi', zh: '印地语', native: 'हिन्दी', en: 'Hindi' },
  { code: 'tr', zh: '土耳其语', native: 'Türkçe', en: 'Turkish' },
  { code: 'id', zh: '印尼语', native: 'Bahasa Indonesia', en: 'Indonesian' },
  { code: 'fa', zh: '波斯语', native: 'فارسی', en: 'Persian', rtl: true },
  { code: 'ur', zh: '乌尔都语', native: 'اردو', en: 'Urdu', rtl: true },
  { code: 'nl', zh: '荷兰语', native: 'Nederlands', en: 'Dutch' },
  { code: 'pl', zh: '波兰语', native: 'Polski', en: 'Polish' },
  { code: 'uk', zh: '乌克兰语', native: 'Українська', en: 'Ukrainian' },
];

export const TARGET_LANGUAGES: GlobalLanguageOption[] = GLOBAL_LANGUAGES.filter((l) => l.code !== 'auto');

export function findLangLabel(code: string): string {
  const c = String(code || '').toLowerCase().split('-')[0];
  const found = GLOBAL_LANGUAGES.find((l) => l.code === c);
  return found ? found.zh : c ? c.toUpperCase() : '自动';
}

export function isRtlCode(code: string): boolean {
  const c = String(code || '').toLowerCase().split('-')[0];
  return c === 'ar' || c === 'he' || c === 'fa' || c === 'ur';
}

export function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(String(text || ''));
}

export interface SovereignCaptionItem {
  id: string;
  direction: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  speakerRole: SpeakerRoleKey;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  stablePrefix?: string;
  draftSuffix?: string;
  startMs: number;
  endMs: number;
  status: 'partial' | 'finalized';
  bookmarkKind?: 'highlight' | 'question' | 'action';
  provider?: string;
}

/**
 * Semantically stitched continuous paragraph (zero fragmented chat bubbles).
 * Streams active words in-place in light gray and settles smoothly into finalized prose.
 */
export interface StitchedParagraph {
  id: string;
  segmentIds: string[];
  speakerId: string;
  speakerLabel: string;
  speakerRole: SpeakerRoleKey;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  draftSourceTail?: string;
  draftTranslatedStable?: string;
  draftTranslatedTail?: string;
  startMs: number;
  endMs: number;
  isLiveStreaming: boolean;
  bookmarkKind?: 'highlight' | 'question' | 'action';
}

export interface LiveDocSection {
  id: string;
  level: 1 | 2;
  heading: string;
  summary: string;
  keyPoints: string[];
  paragraphId: string;
  timestampMs: number;
}

export interface LiveDefinitionCard {
  id: string;
  term: string;
  translation: string;
  rootOrEtymology?: string;
  explanation: string;
  paragraphId: string;
  timestampMs: number;
}

export interface LiveKeywordItem {
  word: string;
  paragraphId: string;
  timestampMs: number;
}

export interface DynamicMindMapLeaf {
  id: string;
  label: string;
  kind: 'argument' | 'term' | 'root' | 'citation';
  detail?: string;
  paragraphId: string;
  timestampMs: number;
}

export interface DynamicMindMapBranch {
  id: string;
  title: string;
  emphasis?: string;
  paragraphId: string;
  timestampMs: number;
  nodes: DynamicMindMapLeaf[];
}

export interface DynamicKnowledgeMindMap {
  centralTopic: string;
  branches: DynamicMindMapBranch[];
}

export interface LiveCognitiveState {
  topicTitle: string;
  rollingSummary: string;
  sections: LiveDocSection[];
  definitions: LiveDefinitionCard[];
  keywords: LiveKeywordItem[];
  mindMap: DynamicKnowledgeMindMap;
  cleanedMap: Record<string, { source: string; translation: string }>;
  provider?: string;
}

export interface VerifiedCitationEntry {
  id: string;
  index?: number;
  paragraphId: string;
  timestampMs: number;
  matchedPhrase: string;
  signalText: string;
  sourceKind: 'local_library' | 'web' | 'classical_knowledge';
  bookTitle: string;
  author?: string;
  locationDetail: string;
  originalExcerpt: string;
  bilingualExplanation: string;
  sourceUrl?: string;
  localBookId?: string;
  confidence?: number;
}

export type PipelineStageStatus = 'idle' | 'active' | 'done' | 'error';

export interface PipelineStageState {
  status: PipelineStageStatus;
  detail: string;
  count?: number;
}

export interface PipelineTelemetryState {
  l1: PipelineStageState;
  l2: PipelineStageState;
  l3: PipelineStageState;
  l4: PipelineStageState;
}

export interface LiveOutlinePoint {
  timeLabel: string;
  heading: string;
  detail: string;
  isExamFocus?: boolean;
  segmentId?: string;
  timestampMs?: number;
}

export interface LiveStructuredSection {
  timeLabel: string;
  segmentId?: string;
  timestampMs?: number;
  heading: string;
  thesis: string;
  details: string[];
}

export interface LiveStructuredNotes {
  documentTitle: string;
  executiveSummary: string;
  sections: LiveStructuredSection[];
  definitions: Array<{ term: string; definition: string }>;
  keywords: string[];
}

export interface LiveKnowledgeRelation {
  fromHeading: string;
  toHeading: string;
  relation: string;
}

export interface SovereignLiveReference {
  id: string;
  segmentId: string;
  timestampMs: number;
  query: string;
  title: string;
  source: "library" | "web";
  status: "matched" | "candidate";
  url?: string;
  docId?: string;
  chapterTitle?: string;
  page?: number | null;
  quote?: string;
  snippet?: string;
}

export interface UserGlossaryItem {
  id?: string;
  source: string;
  target: string;
  note?: string;
  domainTag?: string;
}

export interface SovereignEngineInfo {
  geminiReady: boolean;
  ownModels: Array<{ id: string; name: string; provider: string }>;
  freeRaceReady: boolean;
  globalLanguagesCount: number;
  activeStrategy: 'dual_speed_fusion';
}

export interface MindMapBranch {
  title: string;
  emphasis?: string;
  children: string[];
}

export interface StitchedManuscriptRow {
  paragraphId: string;
  timestamp: string;
  speaker: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  citationIndices?: number[];
}

export interface DossierCitationEntry {
  index: number;
  paragraphId: string;
  timestamp: string;
  matchedPhrase: string;
  sourceKind: 'local_library' | 'web' | 'classical_knowledge';
  bookTitle: string;
  author?: string;
  locationDetail: string;
  originalExcerpt: string;
  bilingualExplanation: string;
  sourceUrl?: string;
}

export interface PublicationDossier {
  sessionId: string;
  title: string;
  subtitle: string;
  sceneType: 'classroom' | 'meeting' | 'call' | 'realtime';
  generatedAt: string;
  durationLabel: string;
  languagesDetected: string[];
  speakerStats: Array<{ label: string; count: number; role: string }>;
  executiveSummary: string[];
  coreTakeaways: string[];
  mindMap: {
    centralTopic: string;
    branches: MindMapBranch[];
  };
  chapters: Array<{
    index: number;
    heading: string;
    timeRange: string;
    synthesizedProse: string;
    examFocusPoints: string[];
    goldenQuotes: Array<{ speaker: string; timestamp: string; quote: string; translation?: string }>;
  }>;
  qaPairs: Array<{
    timestamp: string;
    asker: string;
    question: string;
    responder: string;
    answer: string;
    keyTakeaway: string;
  }>;
  actionTimeline: Array<{
    timestamp: string;
    kind: 'decision' | 'action' | 'milestone';
    owner: string;
    description: string;
    deadline: string;
  }>;
  glossary: Array<{
    term: string;
    translation: string;
    sourceLanguage: string;
    phonetic?: string;
    definition: string;
    example?: string;
  }>;
  selfTestQuiz: Array<{
    id: string;
    kind: 'mcq' | 'short_answer';
    question: string;
    options?: string[];
    correctIndex?: number;
    answer: string;
    explanation: string;
  }>;
  reviewSchedule: Array<{
    stage: string;
    focus: string;
    checklist: string[];
  }>;
  cornellPairs: Array<{
    timestamp: string;
    speaker: string;
    sourceLanguage: string;
    targetLanguage: string;
    original: string;
    translation: string;
    marginCue: string;
    isHighlight?: boolean;
  }>;
  stitchedManuscript?: StitchedManuscriptRow[];
  citationsAppendix?: DossierCitationEntry[];
  dualLayout?: DualTrackLayout;
  provider: string;
}

export interface DossierModuleSelection {
  includeMindMapAndHighlights: boolean;
  includeQaAndTimeline: boolean;
  includeQuizAndReviewPlan: boolean;
  includeGlossaryFlashcards: boolean;
  includeCornellParallel: boolean;
}

export interface LiveDossierPayload {
  stitchedManuscript?: StitchedManuscriptRow[];
  citationsAppendix?: DossierCitationEntry[];
  liveMindMap?: {
    centralTopic: string;
    branches: MindMapBranch[];
  };
  dualLayout?: DualTrackLayout;
}

export function formatMmSs(ms: number): string {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getGuestTempHeaders(): Record<string, string> {
  try {
    let gid = localStorage.getItem('earth-one-guest-temp-id');
    if (!gid) {
      gid = `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('earth-one-guest-temp-id', gid);
    }
    return { 'X-One-Guest-Id': gid };
  } catch {
    return {};
  }
}

export async function sovereignInterpreterFetch<T = any>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(apiUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...getGuestTempHeaders(),
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export async function downloadSovereignPdf(
  sessionId: string,
  modules: DossierModuleSelection,
  customTitle?: string,
  forceRegenerate = false,
  livePayload?: LiveDossierPayload,
): Promise<{ filename: string; pageCount: number }> {
  const res = await fetch(apiUrl(`/api/interpreter/sovereign/sessions/${encodeURIComponent(sessionId)}/dossier/pdf`), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...getGuestTempHeaders(),
    },
    body: JSON.stringify({
      modules,
      customTitle,
      forceRegenerate,
      ...(livePayload || {}),
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `PDF 导出失败 (${res.status})`);
  }
  const blob = await res.blob();
  const pageCount = Number(res.headers.get('X-Dossier-Page-Count') || '1') || 1;
  const filename = `${(customTitle || 'ONE-出版级双语讲义').replace(/[\\/:*?"<>|]+/g, '_')}.pdf`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { filename, pageCount };
}

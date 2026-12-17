import { apiUrl } from '../../apiBase.ts';
export type FlagshipLang = 'ar' | 'en' | 'zh' | 'es' | 'fr' | 'ja';
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';
export type FsrsGrade = 'again' | 'hard' | 'good' | 'easy';

export interface FsrsRatingPreview {
  dueAt: string;
  scheduledDays: number;
  label: string;
}

export interface FsrsVocabCard {
  id: string;
  learnerId: string;
  lang: FlagshipLang;
  word: string;
  vocalizedText: string;
  root: string;
  pattern: string;
  meaning: string;
  pronunciation: string;
  contextSentence: string;
  sourceType: 'library' | 'morphology' | 'graded' | 'acoustic' | 'manual';
  sourceBookId: string;
  sourceBookTitle: string;
  retrievability: number;
  preview: Record<FsrsGrade, FsrsRatingPreview>;
  mastered: boolean;
  fsrs: {
    dueAt: string;
    stability: number;
    difficulty: number;
    scheduledDays: number;
    reps: number;
    lapses: number;
    state: number;
  };
}

export interface PhonemeIssue {
  word: string;
  targetPhoneme: string;
  detectedIssue: string;
  articulatoryCue: string;
  status: 'accurate' | 'shift' | 'missing';
}

export interface AcousticAttemptRecord {
  id: string;
  lang: FlagshipLang;
  targetText: string;
  transcript: string;
  heardNothing: boolean;
  overallScore: number;
  phoneticClarityScore: number;
  prosodyScore: number;
  learnerF0AvgHz: number;
  referenceF0AvgHz: number;
  learnerSps: number;
  honestNotice: string;
  coachingNote: string;
  phonemeIssues: PhonemeIssue[];
  pitchContourHz: number[];
  referenceContourHz: number[];
  createdAt: string;
}

export interface WordTimingCue {
  index: number;
  word: string;
  startMs: number;
  endMs: number;
  stressed: boolean;
  syllables: number;
}

export interface ShadowAlignResponse {
  success: boolean;
  hasNativeAudio: boolean;
  mimeType: string | null;
  audioBase64: string | null;
  fallback: string | null;
  durationMs: number;
  sampleRate: number;
  pitchContourHz: number[];
  rmsContour: number[];
  avgF0Hz: number;
  minF0Hz: number;
  maxF0Hz: number;
  cues: WordTimingCue[];
}

export interface MorphologyTokenAnalysis {
  token: string;
  vocalized: string;
  unvocalized: string;
  transliteration: string;
  pos: string;
  root: string;
  pattern: string;
  syntaxRole: string;
  meaningZh: string;
  meaningEn: string;
  collocations: string[];
  dialectNote?: string;
}

export interface MorphologyAnalysisResult {
  lang: FlagshipLang;
  originalText: string;
  vocalizedText: string;
  unvocalizedText: string;
  grammarSummaryZh: string;
  syntaxStructureZh: string;
  tokens: MorphologyTokenAnalysis[];
  provider: 'gemini' | 'heuristic';
}

export interface LibraryBookForStudy {
  id: string;
  title: string;
  author: string;
  language: string;
  chapterCount: number;
  chapters: Array<{ id: string; title: string; excerpt: string }>;
}

export interface FlagshipOverviewResponse {
  success: boolean;
  learnerId: string;
  geminiConfigured: boolean;
  profile: {
    learnerId: string;
    targetLang: FlagshipLang;
    cefrLevel: CefrLevel;
    dailyGoal: number;
    streakDays: number;
    todayCompleted: number;
    skills: {
      listening: number;
      speaking: number;
      reading: number;
      writing: number;
      vocabulary: number;
      grammar: number;
      pronunciation: number;
    };
  };
  fsrs: {
    dueCount: number;
    totalForLang: number;
    dueAllLangs: number;
    masteredCount: number;
    librarySyncedCount: number;
    syncedThisLoad: number;
  };
  dueQueue: FsrsVocabCard[];
  allCards: FsrsVocabCard[];
  acousticHistory: AcousticAttemptRecord[];
  shadowPrompts: Array<{
    id: string;
    level: CefrLevel;
    text: string;
    unvocalized?: string;
    zh: string;
    focusPhonemes: string[];
  }>;
  libraryBooks: LibraryBookForStudy[];
}

const LEARNER_KEY = 'earth_one_flagship_learner_id';

export function getOrCreateFlagshipLearnerId(): string {
  if (typeof window === 'undefined') return 'guest_default';
  try {
    let id = window.localStorage.getItem(LEARNER_KEY) || '';
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(id)) {
      id = `lrn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.localStorage.setItem(LEARNER_KEY, id);
    }
    return id;
  } catch {
    return 'guest_default';
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Learner-Id': getOrCreateFlagshipLearnerId(),
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function collectLocalLibraryVocab(): Array<{
  word: string;
  meaning?: string;
  pronunciation?: string;
  contextSentence?: string;
  bookId?: string;
  bookTitle?: string;
}> {
  if (typeof window === 'undefined') return [];
  const collected: Array<{
    word: string;
    meaning?: string;
    pronunciation?: string;
    contextSentence?: string;
    bookId?: string;
    bookTitle?: string;
  }> = [];

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) || '';
      if (!k.includes('annotation') && !k.includes('vocab')) continue;
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      for (const item of list) {
        if (!item) continue;
        const vc = item.vocabCard || (item.entryType === 'vocab' ? item : null);
        if (vc && (vc.word || item.selectedText)) {
          collected.push({
            word: String(vc.word || item.selectedText).trim(),
            meaning: String(vc.definition || item.aiExplanation || item.note || '').trim(),
            pronunciation: String(vc.pronunciation || '').trim(),
            contextSentence: String(vc.example || item.selectedText || '').trim(),
            bookId: String(item.bookId || ''),
            bookTitle: String(item.chapterTitle || 'Digital Library'),
          });
        }
      }
    }
  } catch {
    // ignore malformed keys
  }
  return collected.slice(0, 60);
}

export const flagshipApi = {
  getOverview(lang?: FlagshipLang) {
    const q = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    return apiJson<FlagshipOverviewResponse>(`/api/language-intel/flagship/overview${q}`);
  },
  updateProfile(patch: { targetLang?: FlagshipLang; cefrLevel?: CefrLevel; dailyGoal?: number }) {
    return apiJson<{ success: boolean; profile: FlagshipOverviewResponse['profile'] }>(
      '/api/language-intel/flagship/profile',
      { method: 'PUT', body: JSON.stringify(patch) }
    );
  },
  getFsrsQueue(lang?: FlagshipLang) {
    const q = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    return apiJson<{
      success: boolean;
      dueCards: FsrsVocabCard[];
      allCards: FsrsVocabCard[];
      dueCount: number;
      masteredCount: number;
      librarySyncedCount: number;
    }>(`/api/language-intel/flagship/fsrs/queue${q}`);
  },
  addFsrsCard(input: {
    lang: FlagshipLang;
    word: string;
    vocalizedText?: string;
    root?: string;
    pattern?: string;
    meaning?: string;
    pronunciation?: string;
    contextSentence?: string;
    sourceType?: FsrsVocabCard['sourceType'];
    sourceBookId?: string;
    sourceBookTitle?: string;
  }) {
    return apiJson<{ success: boolean; card: FsrsVocabCard; created: boolean }>(
      '/api/language-intel/flagship/fsrs/cards',
      { method: 'POST', body: JSON.stringify(input) }
    );
  },
  reviewFsrsCard(cardId: string, grade: FsrsGrade) {
    return apiJson<{
      success: boolean;
      card: FsrsVocabCard;
      nextLabel: string;
      profile: FlagshipOverviewResponse['profile'];
    }>(`/api/language-intel/flagship/fsrs/cards/${encodeURIComponent(cardId)}/review`, {
      method: 'POST',
      body: JSON.stringify({ grade }),
    });
  },
  deleteFsrsCard(cardId: string) {
    return apiJson<{ success: boolean }>(
      `/api/language-intel/flagship/fsrs/cards/${encodeURIComponent(cardId)}`,
      { method: 'DELETE' }
    );
  },
  syncLibraryVocab() {
    return apiJson<{
      success: boolean;
      added: number;
      dueCount: number;
      librarySyncedCount: number;
      dueCards: FsrsVocabCard[];
    }>('/api/language-intel/flagship/library-sync', {
      method: 'POST',
      body: JSON.stringify({ vocabCards: collectLocalLibraryVocab() }),
    });
  },
  shadowAlign(text: string, lang: FlagshipLang) {
    return apiJson<ShadowAlignResponse>('/api/language-intel/flagship/shadow-align', {
      method: 'POST',
      body: JSON.stringify({ text, lang }),
    });
  },
  acousticDiagnose(payload: {
    lang: FlagshipLang;
    targetText: string;
    audioBase64: string;
    audioMimeType: string;
    durationMs: number;
    voicedRatio: number;
    rmsPeak: number;
    learnerF0AvgHz: number;
    referenceF0AvgHz: number;
    learnerSps: number;
    pitchContourHz: number[];
    referenceContourHz: number[];
  }) {
    return apiJson<{ success: boolean; attempt: AcousticAttemptRecord; audioAnalyzed: boolean }>(
      '/api/language-intel/flagship/acoustic-diagnose',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  analyzeMorphology(text: string, lang: FlagshipLang, wordFocus?: string) {
    return apiJson<{ success: boolean; analysis: MorphologyAnalysisResult }>(
      '/api/language-intel/flagship/morphology-analyze',
      { method: 'POST', body: JSON.stringify({ text, lang, wordFocus }) }
    );
  },
  generateGradedInput(payload: {
    lang: FlagshipLang;
    targetLevel: CefrLevel;
    text?: string;
    bookId?: string;
    chapterId?: string;
    generatePodcast?: boolean;
  }) {
    return apiJson<{
      success: boolean;
      targetLevel: CefrLevel;
      lang: FlagshipLang;
      bookId: string;
      bookTitle: string;
      graded: {
        adaptedText: string;
        unvocalizedText: string;
        translationZh: string;
        knownCoveragePct: number;
        iPlusOneNotesZh: string;
        newVocabulary: Array<{
          word: string;
          vocalizedText: string;
          root: string;
          pattern: string;
          pronunciation: string;
          meaningZh: string;
          contextSentence: string;
        }>;
        podcastDialogue: Array<{ speaker: 'Host' | 'Guest'; text: string }>;
      };
      podcastAudioBase64: string | null;
      podcastMimeType: string | null;
      provider: string;
    }>('/api/language-intel/flagship/graded-input', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

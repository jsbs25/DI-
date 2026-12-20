import { addCardToGlobalSrsDeck, getTodaySrsStats } from '../components/learning/SmartSrsFlashcards.tsx';

export type BridgeOrigin = 'interpreter' | 'language' | 'aihub' | 'library' | 'home';

export interface SavedInterpreterPhrase {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  mode?: string;
  savedAt: number;
}

export interface AiBridgeContext {
  id: string;
  origin: BridgeOrigin;
  sourceText: string;
  translatedText?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  note?: string;
  prompt: string;
  createdAt: number;
}

export interface LanguageBridgeContext {
  id: string;
  word: string;
  translation: string;
  lang: string;
  targetTab: 'flashcards' | 'dictionary' | 'arabic_live' | 'basics';
  createdAt: number;
}

export interface InterpreterContinuitySnapshot {
  sessionId?: string;
  sessionTitle: string;
  lastSource: string;
  lastTranslated: string;
  myLanguage: string;
  otherLanguage: string;
  mode: string;
  segmentsCount: number;
  updatedAt: number;
}

export interface AiContinuitySnapshot {
  threadId?: string;
  threadTitle: string;
  lastSnippet: string;
  spacesCount: number;
  updatedAt: number;
}

export interface StudyBridgeSnapshot {
  savedPhrases: SavedInterpreterPhrase[];
  interpreter: InterpreterContinuitySnapshot | null;
  ai: AiContinuitySnapshot | null;
  srs: {
    reviewedToday: number;
    dueCount: number;
    masteredCount: number;
    totalCount: number;
  };
}

export interface InterpreterBridgeContext {
  id: string;
  origin: BridgeOrigin;
  text: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  autoTranslate?: boolean;
  createdAt: number;
}

const PHRASES_KEY = 'eo_bridge_saved_phrases_v1';
const AI_CONTEXT_KEY = 'eo_bridge_ai_context_v1';
const LANG_CONTEXT_KEY = 'eo_bridge_lang_context_v1';
const INTERP_CONTEXT_KEY = 'eo_bridge_interp_context_v1';
const INTERPRETER_SNAP_KEY = 'eo_bridge_interpreter_snap_v1';
const AI_SNAP_KEY = 'eo_bridge_ai_snap_v1';

export const BRIDGE_UPDATED_EVENT = 'one-study-bridge-updated';
export const BRIDGE_NAVIGATE_EVENT = 'one-request-navigate';
export const AIHUB_CONTEXT_EVENT = 'one-aihub-context-arrived';
export const LANG_CONTEXT_EVENT = 'one-language-context-arrived';
export const INTERPRETER_CONTEXT_EVENT = 'one-interpreter-context-arrived';

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function emitBridgeUpdate() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(BRIDGE_UPDATED_EVENT));
}

export function requestWorkspaceNavigate(tab: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(BRIDGE_NAVIGATE_EVENT, { detail: { tab } }));
}

export function listSavedBridgePhrases(): SavedInterpreterPhrase[] {
  if (typeof window === 'undefined') return [];
  const list = safeJsonParse<SavedInterpreterPhrase[]>(window.localStorage.getItem(PHRASES_KEY), []);
  return Array.isArray(list) ? list : [];
}

export function recordSavedBridgePhrase(input: {
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  mode?: string;
}): SavedInterpreterPhrase[] {
  if (typeof window === 'undefined') return [];
  const src = input.sourceText.trim();
  const tgt = input.translatedText.trim();
  if (!src && !tgt) return listSavedBridgePhrases();
  const existing = listSavedBridgePhrases();
  const norm = src.toLowerCase();
  const entry: SavedInterpreterPhrase = {
    id: `bp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sourceText: src,
    translatedText: tgt,
    sourceLanguage: input.sourceLanguage || 'en',
    targetLanguage: input.targetLanguage || 'zh',
    mode: input.mode,
    savedAt: Date.now(),
  };
  const next = [entry, ...existing.filter((p) => p.sourceText.trim().toLowerCase() !== norm)].slice(0, 30);
  try {
    window.localStorage.setItem(PHRASES_KEY, JSON.stringify(next));
  } catch {}
  emitBridgeUpdate();
  return next;
}

export function removeSavedBridgePhrase(id: string) {
  if (typeof window === 'undefined') return;
  const next = listSavedBridgePhrases().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(PHRASES_KEY, JSON.stringify(next));
  } catch {}
  emitBridgeUpdate();
}

function resolveFlashcardLang(code?: string): 'en' | 'ar' | 'es' | 'fr' {
  const lower = (code || '').trim().toLowerCase();
  if (lower.startsWith('ar')) return 'ar';
  if (lower.startsWith('es')) return 'es';
  if (lower.startsWith('fr')) return 'fr';
  return 'en';
}

export function saveBridgePhraseToSrsAndRecord(input: {
  sourceText: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  phonetic?: string;
  example?: string;
  mode?: string;
}) {
  const src = input.sourceText.trim();
  const tgt = input.translatedText.trim();
  if (!src || !tgt) return;
  const srcIsZh = (input.sourceLanguage || '').trim().toLowerCase().startsWith('zh');
  const foreignCode = srcIsZh ? input.targetLanguage : input.sourceLanguage;
  const cardLang = resolveFlashcardLang(foreignCode);
  const frontText = srcIsZh ? tgt : src;
  const backText = srcIsZh ? src : tgt;
  addCardToGlobalSrsDeck({
    front: frontText.slice(0, 120),
    phonetic: input.phonetic,
    back: backText.slice(0, 180),
    example: input.example || frontText,
    lang: cardLang,
    source: 'custom',
  });
  recordSavedBridgePhrase(input);
}

export function carryPhraseToAi(input: {
  origin: BridgeOrigin;
  sourceText: string;
  translatedText?: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  note?: string;
  prompt?: string;
  isZh?: boolean;
}) {
  if (typeof window === 'undefined') return;
  const src = input.sourceText.trim();
  const tgt = (input.translatedText || '').trim();
  const zh = input.isZh !== false;
  const defaultPrompt = tgt
    ? zh
      ? `请帮我精讲这句表达，拆解其中的重点生词、语法结构、地道语气以及可替换表达：\n原文（${input.sourceLanguage || '外语'}）：${src}\n译文：${tgt}`
      : `Please break down this phrase in detail—key vocabulary, grammar structure, natural nuance, and alternative ways to say it:\nOriginal (${input.sourceLanguage || 'source'}): ${src}\nTranslation: ${tgt}`
    : zh
      ? `请帮我精讲、造句并陪练这个表达：「${src}」`
      : `Please explain, give examples, and help me practice: "${src}"`;

  const ctx: AiBridgeContext = {
    id: `aictx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    origin: input.origin,
    sourceText: src,
    translatedText: tgt || undefined,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: input.targetLanguage,
    note: input.note,
    prompt: (input.prompt || defaultPrompt).trim(),
    createdAt: Date.now(),
  };

  try {
    window.localStorage.setItem(AI_CONTEXT_KEY, JSON.stringify(ctx));
    window.sessionStorage.setItem('eo-aihub-prefill', ctx.prompt);
  } catch {}

  window.dispatchEvent(new CustomEvent(AIHUB_CONTEXT_EVENT, { detail: ctx }));
  requestWorkspaceNavigate('aihub');
}

export function readPendingAiBridgeContext(): AiBridgeContext | null {
  if (typeof window === 'undefined') return null;
  const ctx = safeJsonParse<AiBridgeContext | null>(window.localStorage.getItem(AI_CONTEXT_KEY), null);
  if (!ctx || !ctx.id) return null;
  // Stale after 24 hours
  if (Date.now() - ctx.createdAt > 24 * 3600 * 1000) {
    clearPendingAiBridgeContext();
    return null;
  }
  return ctx;
}

export function clearPendingAiBridgeContext() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AI_CONTEXT_KEY);
  } catch {}
}

export function openLanguageCenterWithTarget(input: {
  word?: string;
  translation?: string;
  lang?: string;
  targetTab?: 'flashcards' | 'dictionary' | 'arabic_live' | 'basics';
}) {
  if (typeof window === 'undefined') return;
  const ctx: LanguageBridgeContext = {
    id: `langctx_${Date.now()}`,
    word: (input.word || '').trim(),
    translation: (input.translation || '').trim(),
    lang: input.lang || 'ar',
    targetTab: input.targetTab || 'flashcards',
    createdAt: Date.now(),
  };
  try {
    window.localStorage.setItem(LANG_CONTEXT_KEY, JSON.stringify(ctx));
  } catch {}
  window.dispatchEvent(new CustomEvent(LANG_CONTEXT_EVENT, { detail: ctx }));
  requestWorkspaceNavigate('arabic-learning');
}

export function consumePendingLanguageBridgeContext(): LanguageBridgeContext | null {
  if (typeof window === 'undefined') return null;
  const ctx = safeJsonParse<LanguageBridgeContext | null>(window.localStorage.getItem(LANG_CONTEXT_KEY), null);
  try {
    window.localStorage.removeItem(LANG_CONTEXT_KEY);
  } catch {}
  if (!ctx || Date.now() - ctx.createdAt > 10 * 60 * 1000) return null;
  return ctx;
}

export function openInterpreterWithText(input: {
  origin: BridgeOrigin;
  text: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  autoTranslate?: boolean;
}) {
  if (typeof window === 'undefined') return;
  const clean = (input.text || '').trim().slice(0, 2000);
  if (!clean) {
    requestWorkspaceNavigate('interpreter');
    return;
  }
  const ctx: InterpreterBridgeContext = {
    id: `interpctx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    origin: input.origin,
    text: clean,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: input.targetLanguage,
    autoTranslate: input.autoTranslate,
    createdAt: Date.now(),
  };
  try {
    window.localStorage.setItem(INTERP_CONTEXT_KEY, JSON.stringify(ctx));
  } catch {}
  window.dispatchEvent(new CustomEvent(INTERPRETER_CONTEXT_EVENT, { detail: ctx }));
  requestWorkspaceNavigate('interpreter');
}

export function consumePendingInterpreterBridgeContext(): InterpreterBridgeContext | null {
  if (typeof window === 'undefined') return null;
  const ctx = safeJsonParse<InterpreterBridgeContext | null>(window.localStorage.getItem(INTERP_CONTEXT_KEY), null);
  try {
    window.localStorage.removeItem(INTERP_CONTEXT_KEY);
  } catch {}
  if (!ctx || !ctx.text || Date.now() - ctx.createdAt > 10 * 60 * 1000) return null;
  return ctx;
}

export function publishInterpreterContinuity(snap: InterpreterContinuitySnapshot) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INTERPRETER_SNAP_KEY, JSON.stringify(snap));
  } catch {}
  emitBridgeUpdate();
}

export function publishAiContinuity(snap: AiContinuitySnapshot) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_SNAP_KEY, JSON.stringify(snap));
  } catch {}
  emitBridgeUpdate();
}

export function readStudyBridgeSnapshot(): StudyBridgeSnapshot {
  if (typeof window === 'undefined') {
    return {
      savedPhrases: [],
      interpreter: null,
      ai: null,
      srs: { reviewedToday: 0, dueCount: 0, masteredCount: 0, totalCount: 0 },
    };
  }
  return {
    savedPhrases: listSavedBridgePhrases(),
    interpreter: safeJsonParse<InterpreterContinuitySnapshot | null>(window.localStorage.getItem(INTERPRETER_SNAP_KEY), null),
    ai: safeJsonParse<AiContinuitySnapshot | null>(window.localStorage.getItem(AI_SNAP_KEY), null),
    srs: getTodaySrsStats(),
  };
}

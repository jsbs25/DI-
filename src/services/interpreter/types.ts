/**
 * ONE INTERPRETER — Shared Frontend Types
 */

export type InterpreterMode =
  | 'face_to_face'
  | 'classroom'
  | 'meeting'
  | 'live_call'
  | 'language_learning';

export type PdfLayoutType =
  | 'vertical'
  | 'reverse_vertical'
  | 'parallel'
  | 'multilingual'
  | 'executive_minutes'
  | 'clean_transcript';

export type CompanionRoomMode = 'pair_bidirectional' | 'broadcast_multilingual';

export type InterpreterBookmarkKind = 'highlight' | 'action' | 'question';

export interface InterpreterBookmark {
  id: string;
  sessionId: string;
  segmentId: string | null;
  timestampMs: number;
  kind: InterpreterBookmarkKind;
  note: string;
  createdAt: string;
}

export type AudioPlaybackMode = 'translated_only' | 'ducking';
export type InterpreterTone = 'natural' | 'formal' | 'casual';
export interface InterpreterGlossaryEntry {
  source: string;
  target: string;
}

export interface InterpreterLanguageSpec {
  code: string;
  nameEn: string;
  nameNative: string;
  nameZh: string;
  rtl: boolean;
  inputRecognition: boolean;
  openaiRealtimeOutput: boolean;
  geminiLiveTranslateOutput: boolean;
  fallbackOutput: boolean;
  regionHint?: string;
}

export interface ProviderAvailability {
  openaiConfigured: boolean;
  geminiConfigured: boolean;
  deeplConfigured: boolean;
  libreTranslateConfigured: boolean;
  livekitConfigured: boolean;
}

export interface ResolvedTranslationRoute {
  transport: 'openai_realtime_webrtc' | 'gemini_live_translate_ws' | 'universal_fallback_ws';
  providerLabel: string;
  modelId: string;
  isFallback: boolean;
  fallbackReason?: string;
  estimatedUsdPerMin: number;
  supportsDirectSpeechOutput: boolean;
}

export interface InterpreterQuotaSummary {
  todayMinutes: number;
  monthMinutes: number;
  monthEstimatedCostUsd: number;
  dailyLimitMinutes: number;
  monthlyLimitMinutes: number;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  allowed: boolean;
  /** 游客不限次（免登录）；2026-12-13 起游客录音临时保存 3 天，开关照常显示。 */
  unlimited?: boolean;
  warning?: string;
  /** F6：游客付费路已熔断降级（免费文字翻译仍不限次）。 */
  guestDegraded?: boolean;
  guestDegradedReason?: string;
}

export interface InterpreterCapabilitiesResponse {
  languages: InterpreterLanguageSpec[];
  openaiDirectOutputCodes: string[];
  availability: ProviderAvailability;
  quota: InterpreterQuotaSummary;
  /** F6：游客付费总额熔断态（tripped 时界面明示降级免费文字翻译）。 */
  guestBreaker?: {
    tripped: boolean;
    reason: string | null;
    message: string | null;
    capUsd: number;
    remainingUsd: number;
    sessionMinutesLimit: number;
    ipDailyMinutesLimit: number;
  };
  /** 2026-12-13 游客临时档案：录音临时保存，3 天后清空，登录后永久保存。 */
  guestTemp?: boolean;
  guestTempNotice?: string;
  pricingReferenceUsdPerMin: {
    openaiRealtimeTranslate: number;
    geminiLiveTranslate: number;
    universalFallback: number;
  };
}

export interface InterpreterSession {
  id: string;
  ownerUserId: string;
  title: string;
  folderName?: string;
  mode: InterpreterMode;
  myLanguage: string;
  otherLanguage: string;
  sourceLanguage: string;
  targetLanguage: string;
  bidirectional: boolean;
  provider: string;
  modelId: string;
  isFallbackProvider: boolean;
  status: 'created' | 'active' | 'paused' | 'ended' | 'error';
  recordingConsentConfirmed: boolean;
  livekitRoomName: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  audioMinutes: number;
  estimatedCostUsd: number;
  createdAt: string;
  updatedAt: string;
  segmentCount?: number;
  hasRecording?: boolean;
  hasRefined?: boolean;
  documentCount?: number;
}

export interface InterpreterSegment {
  id: string;
  sessionId: string;
  seq: number;
  direction: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  speakerUncertain: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  startMs: number;
  endMs: number;
  status: 'partial' | 'finalized' | 'error';
  provider: string;
  confidence: number | null;
  recordingId: string | null;
  createdAt: string;
  lastUpdatedMs?: number;
}

export interface InterpreterRefinedSegment {
  id: string;
  sessionId: string;
  rawSegmentId: string;
  refinedSourceText: string;
  refinedTranslatedText: string;
  terminologyNotes: string;
  uncertainFlagsJson: string;
  provider: string;
  createdAt: string;
}

export interface InterpreterRefinementBundle {
  sessionId: string;
  executiveSummary: string;
  keyVocabularyJson: string;
  glossaryJson: string;
  learningNotes: string;
  provider: string;
  createdAt: string;
}

export interface InterpreterRecording {
  id: string;
  sessionId: string;
  ownerUserId: string;
  mimeType: string;
  totalBytes: number;
  chunkCount: number;
  durationSec: number;
  sha256: string;
  storageRelPath: string;
  status: 'recording' | 'ready' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface InterpreterDocument {
  id: string;
  sessionId: string;
  ownerUserId: string;
  title: string;
  layout: PdfLayoutType;
  includeRefined: boolean;
  includeAiSummary: boolean;
  engine: string;
  byteSize: number;
  pageCount: number;
  storageRelPath: string;
  createdAt: string;
}

export interface AudioControlState {
  playbackMode: AudioPlaybackMode;
  translatedVolume: number; // 0..1
  originalVolume: number; // 0..1
  autoPlay: boolean;
  muted: boolean;
  outputDeviceId: string;
  /** Selected microphone input; empty means the browser system default. */
  inputDeviceId?: string;
  playbackRate?: number; // 0.75 | 1 | 1.15
  noisyRoomMode?: boolean;
  bargeInEnabled?: boolean;
  /** Explicit headphone/earbud full-duplex simultaneous interpretation mode override. */
  earbudMode?: boolean;
  /** Stereo split in bidirectional headphone mode: Channel A (Partner->Me) Left ear, Channel B (Me->Partner) Right ear. */
  earbudStereoSplit?: boolean;
  /** Smoothly lower playback gain on speaker barge-in instead of hard muting. */
  voiceDucking?: boolean;
}

export type PipelineVersion = 'legacy' | 'v2' | 'v3';
export type EngineRolloutMode = 'legacy' | 'shadow' | 'v3';
export type SubtitleLifecycleState = 'PROVISIONAL' | 'STABLE' | 'FINAL';

export type SegmentProcessingState = 'listening' | 'recognizing' | 'translating' | 'finalized';

export interface LivePartialState {
  segmentId: string;
  sessionEpoch?: number;
  sequenceNumber?: number;
  version?: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  sourceLanguage?: string;
  sourceText: string;
  translatedText: string;
  stableSourcePrefix?: string;
  stableTranslatedPrefix?: string;
  targetLanguage: string;
  subtitleState?: SubtitleLifecycleState;
  detectedDialect?: string;
  glossaryHits?: InterpreterGlossaryEntry[];
  state?: SegmentProcessingState;
  isFinalized?: boolean;
  isRevision?: boolean;
  startMs?: number;
  endMs?: number;
  confidence?: number | null;
  provider?: string;
}

export interface ReconciledTranscriptSegment {
  segmentId: string;
  sessionEpoch?: number;
  sequenceNumber: number;
  version: number;
  channel: 'A' | 'B';
  speakerId: string;
  speakerLabel: string;
  speakerUncertain: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  stableSourcePrefix?: string;
  stableTranslatedPrefix?: string;
  subtitleState?: SubtitleLifecycleState;
  detectedDialect?: string;
  glossaryHits?: InterpreterGlossaryEntry[];
  state: SegmentProcessingState;
  startMs: number;
  endMs: number;
  isFinalized: boolean;
  isRevision: boolean;
  confidence: number | null;
  provider: string;
  recordingId: string | null;
  createdAt: string;
  lastUpdatedMs?: number;
}

export interface LiveKitCaptionEvent {
  type: 'one-interpreter-caption';
  participantIdentity: string;
  participantName: string;
  sourceLanguage: string;
  targetLanguage: string;
  sourceText: string;
  translatedText: string;
  isFinal: boolean;
  ts: number;
}

export type InterpreterAudioSource = 'mic' | 'system';

export type SyncAiIntent = 'custom' | 'explain_missed' | 'action_items' | 'summarize';

export interface SyncAiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  intent?: SyncAiIntent;
  provider?: string;
  createdAt: number;
}

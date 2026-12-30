/**
 * ONE 独一智声 · 极简无气泡连续双轨同传工作台 + 三路并行认知中枢 + 出版级 PDF 引擎
 *
 * Upgraded Architecture:
 *  - Modes: 实时翻译 (realtime) & 课堂·开会 (classroom) — Call mode removed per user direction.
 *  - Zero Chat Bubbles: Unified Continuous Dual-Track Stage (Left/Right split or Arabic-optimized Top/Bottom)
 *    with Semantic Stitching Engine & In-Place Finalization + One-Click iPhone Space-Black Immersive Mode.
 *  - Transparent Central Conduit Hub: Real-state SVG hairline flow conduits linking L1 (声学与语义缝合),
 *    L2 (文档与导图编译), L3 (自主引用溯源), and L4 (双语出版引擎).
 *  - Collapsible Right-Side 3-in-1 Cognitive Panel: Live Structured Notes, Timestamp-Bound Dynamic Mind Map,
 *    and Autonomous Local-Library + Web Citation Verification Appendix.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  BookMarked,
  Columns2,
  Cpu,
  Download,
  FileText,
  GraduationCap,
  Headphones,
  History,
  Keyboard,
  Languages,
  Loader2,
  Maximize2,
  Mic,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Play,
  Rows2,
  Send,
  SlidersHorizontal,
  SplitSquareVertical,
  Square,
  Subtitles,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import type {
  AudioControlState,
  InterpreterAudioSource,
  InterpreterGlossaryEntry,
  InterpreterSegment,
  LivePartialState,
} from '../../../services/interpreter/types.ts';
import {
  InterpreterAudioEngine,
  supportsSystemAudioCapture,
} from '../../../services/interpreter/audioEngine.ts';
import type { AcousticTelemetry } from '../../../services/audio/adaptiveSpeechFrontEnd.ts';
import { buildSrtSubtitles, triggerTextDownload } from '../../../services/interpreter/exportFormats.ts';
import { advanceLocalAgreement } from '../../../services/interpreter/localAgreement.ts';
import { stitchSegmentsIntoParagraphs } from '../../../services/interpreter/semanticStitcher.ts';
import {
  analyzeAdaptiveLanguage,
  buildAdaptiveContextHint,
  formatDialectLabelZh,
  formatDomainLabelZh,
  normalizeBaseLang,
  resolveAdaptiveTurnDirection,
  type ArabicDialectProfile,
  type DetectedDomain,
} from '../../../services/interpreter/adaptiveLanguageEngine.ts';
import { RealtimeTtsQueue } from '../../../services/interpreter/realtimeTtsQueue.ts';
import {
  classifyConnectionHealth,
  clearLocalSessionSnapshot,
  loadLocalSessionSnapshot,
  saveLocalSessionSnapshot,
  translateOfflineLocal,
  type ConnectionHealthTier,
} from '../../../services/interpreter/offlineReliabilityEngine.ts';
import { oneToast } from '../../ui/interactions.tsx';
import { createKnowledgeLink, oneCoreBus, recordPerfMetric } from '../../../core/unifiedCore.ts';
import {
  GLOBAL_LANGUAGES,
  TARGET_LANGUAGES,
  formatMmSs,
  isRtlCode,
  sovereignInterpreterFetch,
  type ClassroomSubMode,
  type CognitiveTab,
  type DossierCitationEntry,
  type DualTrackLayout,
  type LiveCognitiveState,
  type PipelineTelemetryState,
  type SovereignCaptionItem,
  type SovereignCoreMode,
  type SovereignEngineInfo,
  type SpeakerRoleKey,
  type StitchedManuscriptRow,
  type StitchedParagraph,
  type UserGlossaryItem,
  type VerifiedCitationEntry,
} from './types.ts';
import { PipelineConduitHub } from './PipelineConduitHub.tsx';
import { ContinuousDualTrackStage } from './ContinuousDualTrackStage.tsx';
import { MinimalCenteredSubtitleStage } from './MinimalCenteredSubtitleStage.tsx';
import { exportTranscriptMarkdown, exportTranscriptTxt, extractArabicRoots } from './arabicRoots.ts';
import { ImmersiveInterpreterView } from './ImmersiveInterpreterView.tsx';
import { CognitiveWorkspacePanel } from './CognitiveWorkspacePanel.tsx';
import { SovereignDossierModal } from './SovereignDossierModal.tsx';
import { OneUliStudio } from './OneUliStudio.tsx';
import { FaceToFaceStage } from './FaceToFaceStage.tsx';
import { LiveGlossaryDrawer, type GlossaryDomainPack } from './LiveGlossaryDrawer.tsx';
import type { WordInspectSavePayload } from './WordInspectPopover.tsx';
import { getInterpreterCopy } from './i18n.ts';
import { uliApi, type UliAnalyzeArabicResponse } from '../../../services/uli/client.ts';
import { atelierInkBus } from '../../atelier/atelierInkBus.ts';

export interface SovereignInterpreterProps {
  lang?: Language;
  pinkTheme?: boolean;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onNavigateHome?: () => void;
  isActive?: boolean;
}

interface ArchivedSessionSummary {
  id: string;
  title: string;
  mode: string;
  sourceLanguage: string;
  targetLanguage: string;
  durationSec: number;
  createdAt: string;
}

const MODE_ITEMS: Array<{
  id: SovereignCoreMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'realtime', label: '实时翻译', icon: Languages },
  { id: 'classroom', label: '课堂·开会', icon: GraduationCap },
];

const EMPTY_COGNITIVE: LiveCognitiveState = {
  topicTitle: '',
  rollingSummary: '',
  sections: [],
  definitions: [],
  keywords: [],
  mindMap: { centralTopic: '', branches: [] },
  cleanedMap: {},
};

function toBcp47Lang(code: string, arabicDialect: ArabicDialectProfile): string {
  switch (code) {
    case 'zh':
      return 'zh-CN';
    case 'en':
      return 'en-US';
    case 'ar':
      return arabicDialect === 'jordanian'
        ? 'ar-JO'
        : arabicDialect === 'levantine'
          ? 'ar-LB'
          : arabicDialect === 'egyptian'
            ? 'ar-EG'
            : arabicDialect === 'gulf'
              ? 'ar-AE'
              : 'ar-SA';
    case 'ja':
      return 'ja-JP';
    case 'ko':
      return 'ko-KR';
    case 'fr':
      return 'fr-FR';
    case 'es':
      return 'es-ES';
    case 'ru':
      return 'ru-RU';
    case 'de':
      return 'de-DE';
    case 'pt':
      return 'pt-BR';
    case 'it':
      return 'it-IT';
    case 'tr':
      return 'tr-TR';
    case 'auto':
    default:
      return typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'zh-CN';
  }
}

export const SovereignInterpreter: React.FC<SovereignInterpreterProps> = ({
  lang = 'zh',
  theme = 'light',
  onNavigateHome,
  isActive = true,
}) => {
  const isDark = theme === 'dark';
  const copy = useMemo(() => getInterpreterCopy(lang), [lang]);

  // Focused Core Modes + Face-to-Face 180° Split-Screen Mode
  const [coreMode, setCoreMode] = useState<SovereignCoreMode>('realtime');
  const [simpleMode, setSimpleMode] = useState<boolean>(true);
  const [faceToFaceMode, setFaceToFaceMode] = useState<boolean>(false);
  const [instantTurbo, setInstantTurbo] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('one_interpreter_instant_turbo') !== '0';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    engineRef.current?.setInstantTurboMode(instantTurbo);
    try {
      window.localStorage.setItem('one_interpreter_instant_turbo', instantTurbo ? '1' : '0');
    } catch {}
  }, [instantTurbo]);
  const [activeChannel, setActiveChannel] = useState<'A' | 'B' | 'AUTO'>('AUTO');
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false);
  const [glossaryOpen, setGlossaryOpen] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const [uliOpen, setUliOpen] = useState<boolean>(false);

  // Audio Source (Mic vs System/Tab Audio) & Live Telemetry / Stability HUD State
  const [audioSource, setAudioSource] = useState<InterpreterAudioSource>('mic');
  const [subtitleStability, setSubtitleStability] = useState<'draft' | 'stable' | 'final'>('final');
  const [detectedEngineDialect, setDetectedEngineDialect] = useState<string>('');
  const [activeGlossaryHits, setActiveGlossaryHits] = useState<InterpreterGlossaryEntry[]>([]);
  const [acousticTelemetry, setAcousticTelemetry] = useState<AcousticTelemetry | null>(null);
  const [engineHealth, setEngineHealth] = useState<{
    status: string;
    message: string;
    droppedFrames: number;
  } | null>(null);

  // Document Picture-in-Picture Floating Subtitle Window State
  const [pipActive, setPipActive] = useState<boolean>(false);
  const pipWindowRef = useRef<Window | null>(null);

  useEffect(() => {
    if (!isActive || !moreMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, moreMenuOpen]);
  const [classroomSubMode, setClassroomSubMode] = useState<ClassroomSubMode>('classroom');

  // View & Layout Modes (Right drawer collapsed by default for a calm, 100%-width translation stage)
  const [dualLayout, setDualLayout] = useState<DualTrackLayout>('side_by_side');
  const [immersiveOpen, setImmersiveOpen] = useState<boolean>(false);
  const [cognitiveOpen, setCognitiveOpen] = useState<boolean>(false);
  const [cognitiveTab, setCognitiveTab] = useState<CognitiveTab>('uli');
  const [showMsaParallel, setShowMsaParallel] = useState<boolean>(true);
  const [uliAnalysisByParaId, setUliAnalysisByParaId] = useState<Record<string, UliAnalyzeArabicResponse>>({});
  const [inspectedParaId, setInspectedParaId] = useState<string | null>(null);
  const analyzedUliSignatureRef = useRef<Map<string, string>>(new Map());

  // Language & Adaptive Understanding State
  const [sourceLang, setSourceLang] = useState<string>('auto');
  const [targetLang, setTargetLang] = useState<string>('zh');
  const [bidirectionalEnabled, setBidirectionalEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('one_interpreter_bidirectional_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [detectedPartnerLang, setDetectedPartnerLang] = useState<string>('en');
  const [detectedDomain, setDetectedDomain] = useState<DetectedDomain>('general');
  const [detectedCodeSwitched, setDetectedCodeSwitched] = useState<boolean>(false);
  const [showSource, setShowSource] = useState<boolean>(true);
  const latestParaElRef = useRef<HTMLElement | null>(null);

  // Audio, Real-Time Speech Synthesis & Headphone Mode Settings
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [earbudMode, setEarbudMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('one_interpreter_earbud_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [earbudStereoSplit, setEarbudStereoSplit] = useState<boolean>(() => {
    try {
      return localStorage.getItem('one_interpreter_earbud_split_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [detectedOutputMode, setDetectedOutputMode] = useState<'speaker' | 'headphones'>('speaker');
  const [outputDevices, setOutputDevices] = useState<Array<{ deviceId: string; label: string; isHeadphones: boolean }>>([]);
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState<string>('');
  const [arabicDialect, setArabicDialect] = useState<ArabicDialectProfile>('jordanian');
  const [firstPartialMs, setFirstPartialMs] = useState<number | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1.08);
  const [tone, setTone] = useState<'natural' | 'formal' | 'casual'>('natural');
  // Default false so full +23.8dB whisper pickup & smart adaptive denoising are active immediately
  const [noisyRoomMode, setNoisyRoomMode] = useState<boolean>(false);

  // High Reliability & Offline Capability State
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [forceOffline, setForceOffline] = useState<boolean>(false);
  const [wsRttMs, setWsRttMs] = useState<number | null>(null);
  const [isFallbackRoute, setIsFallbackRoute] = useState<boolean>(false);
  const [pendingSyncIds, setPendingSyncIds] = useState<string[]>([]);
  const [recoveredLocalCount, setRecoveredLocalCount] = useState<number>(0);
  const effectiveOffline = forceOffline || !browserOnline;

  // Live Streaming Session State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'text-only'>('idle');
  const [isPaused, setIsPaused] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Raw Segments & Live Streaming Partial
  const [segments, setSegments] = useState<SovereignCaptionItem[]>([]);
  const [livePartial, setLivePartial] = useState<SovereignCaptionItem | null>(null);
  const laTrackerRef = useRef<{ segId: string; prevText: string; prevStable: string }>({
    segId: '',
    prevText: '',
    prevStable: '',
  });

  // Classroom / Meeting Speaker Role & Topic Context
  const [activeSpeakerRole, setActiveSpeakerRole] = useState<SpeakerRoleKey>('teacher');
  const [topicHint, setTopicHint] = useState<string>('');
  const [glossary, setGlossary] = useState<UserGlossaryItem[]>([]);
  const [engineInfo, setEngineInfo] = useState<SovereignEngineInfo | null>(null);

  // 3-Way Parallel Background Cognitive Engine State (L2a + L2b + L3)
  const [cognitive, setCognitive] = useState<LiveCognitiveState>(EMPTY_COGNITIVE);
  const [compilingCognitive, setCompilingCognitive] = useState<boolean>(false);
  const [citations, setCitations] = useState<VerifiedCitationEntry[]>([]);
  const [verifyingCitations, setVerifyingCitations] = useState<boolean>(false);
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [highlightedParagraphId, setHighlightedParagraphId] = useState<string | null>(null);
  const [l4Status, setL4Status] = useState<'idle' | 'active' | 'done'>('idle');

  // Quick Text Input & Drawers / Modals
  const [textOpen, setTextOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [textBusy, setTextBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<ArchivedSessionSummary[]>([]);
  const [dossierOpen, setDossierOpen] = useState(false);

  // Refs for stable background orchestration
  const engineRef = useRef<InterpreterAudioEngine | null>(null);
  const ttsQueueRef = useRef<RealtimeTtsQueue | null>(null);
  const lastStreamAudioAtRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const speechFallbackRef = useRef<any>(null);
  const speechFallbackActiveRef = useRef<boolean>(false);
  const isPausedRef = useRef<boolean>(false);
  const elapsedSecRef = useRef<number>(0);
  const lastCompiledHashRef = useRef<string>('');
  const scannedCitationHashesRef = useRef<Set<string>>(new Set());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestParamsRef = useRef({
    sourceLang,
    targetLang,
    bidirectionalEnabled,
    detectedPartnerLang,
    detectedDomain,
    detectedCodeSwitched,
    arabicDialect,
    coreMode,
    classroomSubMode,
    activeSpeakerRole,
    tone,
    topicHint,
    rollingSummary: cognitive.rollingSummary,
    glossary,
    autoSpeak,
    earbudMode,
    earbudStereoSplit,
    selectedOutputDeviceId,
    playbackRate,
    effectiveOffline,
  });

  latestParamsRef.current = {
    sourceLang,
    targetLang,
    bidirectionalEnabled,
    detectedPartnerLang,
    detectedDomain,
    detectedCodeSwitched,
    arabicDialect,
    coreMode,
    classroomSubMode,
    activeSpeakerRole,
    tone,
    topicHint,
    rollingSummary: cognitive.rollingSummary,
    glossary,
    autoSpeak,
    earbudMode,
    earbudStereoSplit,
    selectedOutputDeviceId,
    playbackRate,
    effectiveOffline,
  };
  isPausedRef.current = isPaused;
  elapsedSecRef.current = elapsedSec;

  const isRecording = engineStatus === 'live' || engineStatus === 'connecting' || engineStatus === 'reconnecting';
  const effectivePartnerLang = useMemo(() => {
    const srcBase = normalizeBaseLang(sourceLang);
    const tgtBase = normalizeBaseLang(targetLang);
    if (srcBase !== 'auto' && srcBase !== tgtBase) return srcBase;
    const detectedBase = normalizeBaseLang(detectedPartnerLang);
    if (detectedBase !== 'auto' && detectedBase !== tgtBase) return detectedBase;
    return tgtBase === 'zh' ? 'en' : 'zh';
  }, [sourceLang, targetLang, detectedPartnerLang]);

  const connectionTier: ConnectionHealthTier = useMemo(
    () =>
      classifyConnectionHealth({
        browserOnline,
        forceOffline,
        engineStatus,
        isFallback: isFallbackRoute,
      }),
    [browserOnline, forceOffline, engineStatus, isFallbackRoute],
  );

  // Persist user preferences for bidirectional & headphone modes
  useEffect(() => {
    try {
      localStorage.setItem('one_interpreter_bidirectional_v1', String(bidirectionalEnabled));
      localStorage.setItem('one_interpreter_earbud_v1', String(earbudMode));
      localStorage.setItem('one_interpreter_earbud_split_v1', String(earbudStereoSplit));
    } catch {}
  }, [bidirectionalEnabled, earbudMode, earbudStereoSplit]);

  // Monitor online/offline transitions and enumerate audio output devices (headphones/Bluetooth)
  useEffect(() => {
    const refreshDevices = async () => {
      const { outputs } = await InterpreterAudioEngine.listAudioDevices();
      setOutputDevices(outputs);
      if (outputs.some((o) => o.isHeadphones)) {
        setDetectedOutputMode('headphones');
      }
    };
    void refreshDevices();

    const onOnline = () => {
      setBrowserOnline(true);
      oneToast('网络已恢复，正在同步本地记录并切回旗舰同传通道');
    };
    const onOffline = () => {
      setBrowserOnline(false);
      oneToast('已进入离线本地同传模式，字幕与语音继续运行并本地防丢保存');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (navigator.mediaDevices?.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', refreshDevices);
      }
    };
  }, []);

  // Initialize Real-Time TTS Queue (Neural online + OS offline fallback)
  useEffect(() => {
    const queue = new RealtimeTtsQueue({
      fetchNeuralTts: async (text, language) => {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          base64Audio?: string;
          audioData?: string;
          audioBase64?: string;
          mimeType?: string;
        }>('/api/interpreter/tts', {
          method: 'POST',
          body: JSON.stringify({ text, targetLanguage: language }),
        });
        const audioBase64 = res?.base64Audio || res?.audioBase64 || res?.audioData;
        if (res?.ok && audioBase64) {
          return { audioBase64, mimeType: res.mimeType || 'audio/wav' };
        }
        return null;
      },
      playNeuralViaEngine: async (audioBase64, mimeType, segmentId, channel) => {
        if (engineRef.current) {
          await engineRef.current.playEncodedAudioBase64(audioBase64, mimeType, segmentId, channel);
          return;
        }
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
        audio.playbackRate = latestParamsRef.current.playbackRate;
        const devId = latestParamsRef.current.selectedOutputDeviceId;
        if (devId && typeof (audio as any).setSinkId === 'function') {
          void (audio as any).setSinkId(devId).catch(() => {});
        }
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error('audio_decode_error'));
          audio.play().catch((err) => reject(err));
        });
      },
    });
    ttsQueueRef.current = queue;
    return () => {
      queue.dispose();
      if (ttsQueueRef.current === queue) ttsQueueRef.current = null;
    };
  }, []);

  // Zero-Loss Local Session Recovery on mount (IndexedDB + localStorage)
  useEffect(() => {
    let active = true;
    void loadLocalSessionSnapshot().then((snap) => {
      if (!active || !snap || !snap.segments.length) return;
      if (Date.now() - snap.updatedAt > 12 * 60 * 60 * 1000) return;
      setSegments((cur) => {
        if (cur.length > 0) return cur;
        setRecoveredLocalCount(snap.segments.length);
        if (!snap.isLocalOnly && snap.sessionId) setSessionId(snap.sessionId);
        const unsynced = snap.segments.filter((s) => s.synced === false).map((s) => s.id);
        if (unsynced.length > 0) setPendingSyncIds(unsynced);
        return snap.segments.map((s) => ({
          id: s.id,
          direction: s.direction,
          speakerId: s.speakerId,
          speakerLabel: s.speakerLabel,
          speakerRole: (s.speakerRole as SpeakerRoleKey) || (s.direction === 'B' ? 'remote' : 'self'),
          sourceLanguage: s.sourceLanguage,
          targetLanguage: s.targetLanguage,
          sourceText: s.sourceText,
          translatedText: s.translatedText,
          startMs: s.startMs,
          endMs: s.endMs,
          status: 'finalized',
          provider: s.provider,
        }));
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Zero-Loss Auto-Save to IndexedDB + localStorage after every finalized segment
  useEffect(() => {
    if (segments.length === 0) return;
    const pendingSet = new Set(pendingSyncIds);
    void saveLocalSessionSnapshot({
      sessionId: sessionId || `offline_${Date.now().toString(36)}`,
      isLocalOnly: !sessionId || sessionId.startsWith('offline_'),
      title: topicHint.trim() || '实时同传',
      coreMode,
      sourceLang,
      targetLang,
      updatedAt: Date.now(),
      segments: segments.map((s) => ({
        id: s.id,
        direction: s.direction,
        speakerId: s.speakerId,
        speakerLabel: s.speakerLabel,
        speakerRole: s.speakerRole,
        sourceLanguage: s.sourceLanguage,
        targetLanguage: s.targetLanguage,
        sourceText: s.sourceText,
        translatedText: s.translatedText,
        startMs: s.startMs,
        endMs: s.endMs,
        provider: s.provider,
        synced: !pendingSet.has(s.id),
      })),
    });
  }, [segments, sessionId, topicHint, coreMode, sourceLang, targetLang, pendingSyncIds]);

  // Automatic Background Cloud Sync when connectivity recovers
  useEffect(() => {
    if (effectiveOffline || pendingSyncIds.length === 0 || segments.length === 0) return;
    let cancelled = false;
    const syncNow = async () => {
      try {
        let targetSid = sessionId && !sessionId.startsWith('offline_') ? sessionId : null;
        if (!targetSid) {
          const res = await sovereignInterpreterFetch<{ session: { id: string } }>('/api/interpreter/sessions', {
            method: 'POST',
            body: JSON.stringify({
              title: topicHint.trim() || `离线恢复同传 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
              mode: coreMode === 'classroom' ? classroomSubMode : 'face_to_face',
              myLanguage: targetLang,
              otherLanguage: effectivePartnerLang,
              sourceLanguage: sourceLang,
              targetLanguage: targetLang,
              bidirectional: coreMode === 'realtime' && bidirectionalEnabled,
              recordingConsentConfirmed: true,
            }),
          });
          targetSid = res?.session?.id || null;
          if (targetSid && !cancelled) setSessionId(targetSid);
        }
        if (!targetSid || cancelled) return;

        const syncedOk: string[] = [];
        for (const segId of pendingSyncIds) {
          if (cancelled) break;
          const seg = segments.find((s) => s.id === segId);
          if (!seg) {
            syncedOk.push(segId);
            continue;
          }
          try {
            await sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(targetSid)}/segments`, {
              method: 'POST',
              body: JSON.stringify({
                id: seg.id,
                direction: seg.direction,
                speakerId: seg.speakerId,
                speakerLabel: seg.speakerLabel,
                sourceLanguage: seg.sourceLanguage,
                targetLanguage: seg.targetLanguage,
                sourceText: seg.sourceText,
                translatedText: seg.translatedText,
                startMs: seg.startMs,
                endMs: seg.endMs,
                provider: seg.provider || '离线同步',
              }),
            });
            syncedOk.push(segId);
          } catch {
            break;
          }
        }
        if (!cancelled && syncedOk.length > 0) {
          const okSet = new Set(syncedOk);
          setPendingSyncIds((prev) => prev.filter((id) => !okSet.has(id)));
        }
      } catch {}
    };
    void syncNow();
    return () => {
      cancelled = true;
    };
  }, [
    effectiveOffline,
    pendingSyncIds,
    segments,
    sessionId,
    topicHint,
    coreMode,
    classroomSubMode,
    targetLang,
    effectivePartnerLang,
    sourceLang,
    bidirectionalEnabled,
  ]);

  // Auto-switch to Arabic-optimized Top/Bottom Dual-Track when Arabic/RTL is chosen
  useEffect(() => {
    if (isRtlCode(sourceLang) || isRtlCode(targetLang)) {
      setDualLayout('stacked_arabic');
    }
  }, [sourceLang, targetLang]);

  // Sync default speaker role when toggling 大学课堂 / 商务会议
  useEffect(() => {
    if (coreMode === 'classroom') {
      setActiveSpeakerRole(classroomSubMode === 'classroom' ? 'teacher' : 'host');
    }
  }, [coreMode, classroomSubMode]);

  // Bootstrap Sovereign Engine snapshot & persisted user glossary
  useEffect(() => {
    let active = true;
    sovereignInterpreterFetch<{
      ok: boolean;
      engines: SovereignEngineInfo;
      userGlossary: UserGlossaryItem[];
    }>('/api/interpreter/sovereign/engines')
      .then((res) => {
        if (!active) return;
        if (res?.engines) setEngineInfo(res.engines);
        if (Array.isArray(res?.userGlossary)) setGlossary(res.userGlossary);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Session live timer
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [isRecording, isPaused]);

  // Cleanup audio engine, timers, and Tier-3 speech fallback on unmount
  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      speechFallbackActiveRef.current = false;
      try {
        if (speechFallbackRef.current) {
          speechFallbackRef.current.onend = null;
          speechFallbackRef.current.onresult = null;
          speechFallbackRef.current.onerror = null;
          speechFallbackRef.current.stop();
        }
      } catch {}
      speechFallbackRef.current = null;
      try {
        engineRef.current?.stop();
      } catch {}
      try {
        pipWindowRef.current?.close();
      } catch {}
      pipWindowRef.current = null;
    };
  }, []);

  // L1 Semantic Stitching Engine — merges continuous speech into bubble-free paragraphs
  const stitchedParagraphs = useMemo<StitchedParagraph[]>(
    () => stitchSegmentsIntoParagraphs(segments, livePartial, cognitive.cleanedMap),
    [segments, livePartial, cognitive.cleanedMap],
  );

  // Finalized paragraphs only (fed to L2 Document/MindMap & L3 Citation Verification)
  const finalizedParagraphs = useMemo(
    () => stitchedParagraphs.filter((p) => !p.isLiveStreaming && (p.sourceText.trim() || p.translatedText.trim())),
    [stitchedParagraphs],
  );

  // L2 Parallel Background Compiler (Live Document Editor + Timestamp-Bound Knowledge Mind Map)
  const runCognitiveCompile = useCallback(
    async (paras: StitchedParagraph[], force = false) => {
      if (paras.length === 0) return;
      const hash = paras.map((p) => `${p.id}:${p.translatedText.length}`).join('|');
      if (!force && hash === lastCompiledHashRef.current) return;
      lastCompiledHashRef.current = hash;
      setCompilingCognitive(true);
      try {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          topicTitle: string;
          rollingSummary: string;
          sections: LiveCognitiveState['sections'];
          definitions: LiveCognitiveState['definitions'];
          keywords: LiveCognitiveState['keywords'];
          mindMap: LiveCognitiveState['mindMap'];
          cleanedMap: LiveCognitiveState['cleanedMap'];
          provider?: string;
        }>('/api/interpreter/sovereign/cognitive-compile', {
          method: 'POST',
          body: JSON.stringify({
            mode: coreMode === 'classroom' ? classroomSubMode : 'realtime',
            topicHint,
            targetLanguage: targetLang,
            paragraphs: paras.slice(-24).map((p) => ({
              id: p.id,
              speakerLabel: p.speakerLabel,
              sourceLanguage: p.sourceLanguage,
              targetLanguage: p.targetLanguage,
              sourceText: p.sourceText,
              translatedText: p.translatedText,
              startMs: p.startMs,
              endMs: p.endMs,
            })),
          }),
        });
        if (res?.ok) {
          setCognitive((prev) => ({
            topicTitle: res.topicTitle || prev.topicTitle,
            rollingSummary: res.rollingSummary || prev.rollingSummary,
            sections: Array.isArray(res.sections) && res.sections.length > 0 ? res.sections : prev.sections,
            definitions: Array.isArray(res.definitions) ? res.definitions : prev.definitions,
            keywords: Array.isArray(res.keywords) ? res.keywords : prev.keywords,
            mindMap: res.mindMap?.branches?.length ? res.mindMap : prev.mindMap,
            cleanedMap: { ...prev.cleanedMap, ...(res.cleanedMap || {}) },
            provider: res.provider,
          }));
        }
      } catch {
        // Non-blocking cognitive stream
      } finally {
        setCompilingCognitive(false);
      }
    },
    [coreMode, classroomSubMode, topicHint, targetLang],
  );

  // L3 Silent Autonomous Citation & Source Verification Engine
  const verifyParagraphCitationsNow = useCallback(
    async (para: StitchedParagraph, force = false) => {
      const textBlob = `${para.sourceText} ${para.translatedText}`.trim();
      if (textBlob.length < 10) return;
      const hash = `${para.id}:${textBlob.length}`;
      if (!force && scannedCitationHashesRef.current.has(hash)) return;
      scannedCitationHashesRef.current.add(hash);

      setVerifyingCitations(true);
      try {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          citations?: VerifiedCitationEntry[];
        }>('/api/interpreter/sovereign/verify-citations', {
          method: 'POST',
          body: JSON.stringify({
            targetLanguage: targetLang,
            topicHint,
            paragraph: {
              id: para.id,
              speakerLabel: para.speakerLabel,
              sourceLanguage: para.sourceLanguage,
              targetLanguage: para.targetLanguage,
              sourceText: para.sourceText,
              translatedText: para.translatedText,
              startMs: para.startMs,
              endMs: para.endMs,
            },
          }),
        });
        const found = Array.isArray(res?.citations) ? res.citations : [];
        if (found.length > 0) {
          setCitations((prev) => {
            const seenKeys = new Set(
              prev.map((x) => `${x.paragraphId}::${x.bookTitle.toLowerCase()}::${x.matchedPhrase.toLowerCase()}`),
            );
            const next = [...prev];
            for (const c of found) {
              const key = `${c.paragraphId}::${c.bookTitle.toLowerCase()}::${c.matchedPhrase.toLowerCase()}`;
              if (!seenKeys.has(key)) {
                seenKeys.add(key);
                next.push({ ...c, index: next.length + 1 });
              }
            }
            return next;
          });
        }
      } catch {
        // Silent background lookup; never interrupts L1 translation
      } finally {
        setVerifyingCitations(false);
      }
    },
    [targetLang, topicHint],
  );

  // Automatically orchestrate L2 (debounced 1.5s) and L3 (immediate non-blocking) on finalized paragraphs
  useEffect(() => {
    if (finalizedParagraphs.length === 0) return;

    const timer = setTimeout(() => {
      void runCognitiveCompile(finalizedParagraphs);
    }, 1450);

    const latestPara = finalizedParagraphs[finalizedParagraphs.length - 1];
    if (latestPara) {
      void verifyParagraphCitationsNow(latestPara);
    }

    return () => clearTimeout(timer);
  }, [finalizedParagraphs, runCognitiveCompile, verifyParagraphCitationsNow]);

  // Real-state L1–L4 Central Conduit Hub Telemetry (Zero Fake Telemetry!)
  const pipelineTelemetry = useMemo<PipelineTelemetryState>(() => {
    const l1Active = isRecording && !isPaused;
    const l1Done = stitchedParagraphs.length > 0;
    const l2NodesCount =
      cognitive.sections.length +
      cognitive.mindMap.branches.reduce((acc, b) => acc + 1 + (b.nodes?.length || 0), 0);

    return {
      l1: {
        status: l1Active ? 'active' : l1Done ? 'done' : 'idle',
        detail: l1Active
          ? livePartial
            ? '流式识别与原地定稿中'
            : firstPartialMs
              ? `声学缝合就绪 · ${firstPartialMs}ms`
              : '实时声学监听与缝合中'
          : l1Done
            ? `已缝合 ${stitchedParagraphs.length} 个语义段`
            : '待命 · 连续无气泡引擎',
        count: stitchedParagraphs.length,
      },
      l2: {
        status: compilingCognitive ? 'active' : l2NodesCount > 0 ? 'done' : 'idle',
        detail: compilingCognitive
          ? '实时成稿与生长知识导图…'
          : l2NodesCount > 0
            ? `${cognitive.sections.length} 节笔记 · ${cognitive.mindMap.branches.length} 导图分支`
            : '待命 · 去口水话与导图编译',
        count: cognitive.mindMap.branches.length,
      },
      l3: {
        status: verifyingCitations ? 'active' : citations.length > 0 ? 'done' : 'idle',
        detail: verifyingCitations
          ? '静默检索本地书库与权威网络…'
          : citations.length > 0
            ? `已核验挂载 ${citations.length} 处典籍溯源`
            : '静默捕捉人名、书名与典籍引用',
        count: citations.length,
      },
      l4: {
        status: l4Status,
        detail:
          l4Status === 'active'
            ? '正在编译四章双语矢量 PDF…'
            : l4Status === 'done'
              ? '四章双语矢量 PDF 已就绪'
              : stitchedParagraphs.length > 0
                ? '可一键导出四章出版级 PDF'
                : '四章 RTL/LTR 出版级排版引擎',
      },
    };
  }, [
    isRecording,
    isPaused,
    stitchedParagraphs.length,
    livePartial,
    firstPartialMs,
    compilingCognitive,
    cognitive.sections.length,
    cognitive.mindMap.branches,
    verifyingCitations,
    citations.length,
    l4Status,
  ]);

  // Build 4-Chapter PDF Manuscript & Citations Appendix snapshots from live stitched state
  const livePdfManuscript = useMemo<StitchedManuscriptRow[]>(() => {
    const citByPara = new Map<string, number[]>();
    citations.forEach((c, idx) => {
      const list = citByPara.get(c.paragraphId) || [];
      list.push(c.index ?? idx + 1);
      citByPara.set(c.paragraphId, list);
    });
    return finalizedParagraphs.map((p) => ({
      paragraphId: p.id,
      timestamp: formatMmSs(p.startMs),
      speaker: p.speakerLabel,
      sourceLanguage: p.sourceLanguage,
      targetLanguage: p.targetLanguage,
      sourceText: p.sourceText,
      translatedText: p.translatedText,
      citationIndices: citByPara.get(p.id),
    }));
  }, [finalizedParagraphs, citations]);

  const livePdfCitations = useMemo<DossierCitationEntry[]>(
    () =>
      citations.map((c, idx) => ({
        index: c.index ?? idx + 1,
        paragraphId: c.paragraphId,
        timestamp: formatMmSs(c.timestampMs),
        matchedPhrase: c.matchedPhrase,
        sourceKind: c.sourceKind,
        bookTitle: c.bookTitle,
        author: c.author,
        locationDetail: c.locationDetail,
        originalExcerpt: c.originalExcerpt,
        bilingualExplanation: c.bilingualExplanation,
        sourceUrl: c.sourceUrl,
      })),
    [citations],
  );

  const livePdfMindMap = useMemo(() => {
    if (!cognitive.mindMap.branches.length) return undefined;
    return {
      centralTopic: cognitive.mindMap.centralTopic || topicHint || '实时双语知识导图',
      branches: cognitive.mindMap.branches.map((b) => ({
        title: b.title,
        emphasis: b.emphasis,
        children: (b.nodes || []).map((n) => n.label),
      })),
    };
  }, [cognitive.mindMap, topicHint]);

  // Jump-back from Mind Map node / Live Document timestamp / Citation card to Dual-Track Stage paragraph
  const handleJumpToParagraph = useCallback((paragraphId: string) => {
    if (!paragraphId) return;
    setHighlightedParagraphId(paragraphId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedParagraphId(null);
    }, 3200);
  }, []);

  const handleSelectCitation = useCallback((citationId: string) => {
    setActiveCitationId(citationId);
    setCognitiveOpen(true);
    setCognitiveTab('citations');
  }, []);

  const handleSelectPipelineStage = useCallback(
    (stage: 'l1' | 'l2' | 'l3' | 'l4', targetTab?: CognitiveTab) => {
      if (stage === 'l4') {
        if (stitchedParagraphs.length === 0) {
          oneToast('请先开始同传或输入文字，产生内容后即可一键编译出版级 PDF');
          return;
        }
        setDossierOpen(true);
        return;
      }
      if (stage === 'l2') {
        setCognitiveOpen(true);
        setCognitiveTab((cur) => (cur === 'document' ? 'mindmap' : targetTab || 'document'));
        return;
      }
      if (stage === 'l3') {
        setCognitiveOpen(true);
        setCognitiveTab('citations');
        return;
      }
      // L1 clicked: focus/hint dual-track stage
      if (!isRecording && stitchedParagraphs.length === 0) {
        setTextOpen(true);
      }
    },
    [isRecording, stitchedParagraphs.length],
  );

  const buildAudioControls = useCallback((): AudioControlState => ({
    playbackMode: 'translated_only',
    translatedVolume: autoSpeak ? 1 : 0,
    originalVolume: 0,
    autoPlay: autoSpeak,
    muted: !autoSpeak,
    outputDeviceId: selectedOutputDeviceId,
    inputDeviceId: '',
    playbackRate,
    noisyRoomMode,
    // Headphone mode enables true full-duplex barge-in; speaker mode uses anti-echo protection
    bargeInEnabled: earbudMode || detectedOutputMode === 'headphones',
    earbudMode,
    earbudStereoSplit,
    voiceDucking: true,
  }), [autoSpeak, playbackRate, noisyRoomMode, earbudMode, earbudStereoSplit, detectedOutputMode, selectedOutputDeviceId]);

  useEffect(() => {
    engineRef.current?.updateAudioControls(buildAudioControls());
    if (!autoSpeak) {
      ttsQueueRef.current?.cancelAll();
    }
  }, [buildAudioControls, autoSpeak]);

  useEffect(() => {
    engineRef.current?.updateTranslationPreferences({
      tone,
      glossary: glossary.slice(0, 24).map((g) => ({ source: g.source, target: g.target })),
      contextSummary: buildAdaptiveContextHint({
        arabicDialect,
        detectedDomain,
        isCodeSwitched: detectedCodeSwitched,
        topicHint,
        rollingSummary: cognitive.rollingSummary,
      }),
    });
  }, [tone, glossary, topicHint, cognitive.rollingSummary, arabicDialect, detectedDomain, detectedCodeSwitched]);

  const prevChannelKeyRef = useRef<string>('');
  // Live-sync language pair, bidirectional partner lock & active speaker role changes into the active WS session
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !isRecording) {
      prevChannelKeyRef.current = '';
      return;
    }
    const role: SpeakerRoleKey = coreMode === 'classroom' ? activeSpeakerRole : 'self';
    const isBidi = coreMode === 'realtime' && bidirectionalEnabled;
    const nextKey = `${coreMode}:${sourceLang}:${targetLang}:${effectivePartnerLang}:${isBidi}:${role}`;
    if (!prevChannelKeyRef.current) {
      prevChannelKeyRef.current = nextKey;
      return;
    }
    if (prevChannelKeyRef.current === nextKey) return;
    prevChannelKeyRef.current = nextKey;
    const roleLabel =
      role === 'teacher'
        ? '主讲老师'
        : role === 'student'
          ? '学生提问'
          : role === 'host'
            ? '会议主讲'
            : role === 'participant'
              ? '参会发言'
              : role === 'remote'
                ? '对方'
                : '对方';
    engine.updateChannelConfig('A', {
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      speakerId: 'spk_a',
      speakerLabel: coreMode === 'realtime' && isBidi ? '对方' : roleLabel,
    });
    if (isBidi) {
      engine.updateChannelConfig('B', {
        sourceLanguage: targetLang,
        targetLanguage: effectivePartnerLang,
        speakerId: 'spk_b',
        speakerLabel: '我方',
      });
    }
  }, [sourceLang, targetLang, effectivePartnerLang, bidirectionalEnabled, coreMode, activeSpeakerRole, isRecording]);

  const roleToLabel = useCallback((role: SpeakerRoleKey): string => {
    switch (role) {
      case 'teacher':
        return '主讲老师';
      case 'student':
        return '学生提问';
      case 'host':
        return '会议主讲';
      case 'participant':
        return '参会发言';
      case 'remote':
        return '对方';
      default:
        return '主讲人';
    }
  }, []);

  const speakBrowserFallback = useCallback(
    (text: string, langCode: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return;
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = langCode === 'zh' ? 'zh-CN' : langCode === 'ar' ? 'ar-SA' : langCode === 'ja' ? 'ja-JP' : langCode === 'ko' ? 'ko-KR' : langCode;
        utt.rate = playbackRate;
        window.speechSynthesis.speak(utt);
      } catch {}
    },
    [playbackRate],
  );

  const handleSpeakParagraph = useCallback(
    async (para: StitchedParagraph) => {
      const text = (para.translatedText || para.sourceText).trim();
      if (!text) return;
      if (ttsQueueRef.current) {
        ttsQueueRef.current.enqueue(
          {
            segmentId: `replay_${para.id}_${Date.now()}`,
            text,
            language: para.targetLanguage || targetLang,
            channel: para.direction === 'B' ? 'B' : 'A',
            rate: playbackRate,
            volume: 1,
            preferOffline: effectiveOffline,
            earbudStereoSplit,
            outputDeviceId: selectedOutputDeviceId,
          },
          true,
        );
        return;
      }
      speakBrowserFallback(text, para.targetLanguage || targetLang);
    },
    [targetLang, playbackRate, effectiveOffline, earbudStereoSplit, selectedOutputDeviceId, speakBrowserFallback],
  );

  const resolveBackendSessionMode = useCallback(() => {
    if (coreMode === 'classroom') return classroomSubMode;
    return 'face_to_face';
  }, [coreMode, classroomSubMode]);

  const ensureSessionCreated = useCallback(async (): Promise<string> => {
    if (sessionId) return sessionId;
    if (effectiveOffline) {
      const localId = `offline_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      setSessionId(localId);
      return localId;
    }
    const backendMode = resolveBackendSessionMode();
    const defaultTitle =
      topicHint.trim() ||
      (coreMode === 'classroom'
        ? classroomSubMode === 'classroom'
          ? `课堂笔记 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
          : `会议纪要 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
        : `实时同传 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);

    try {
      const res = await sovereignInterpreterFetch<{ session: { id: string } }>('/api/interpreter/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: defaultTitle,
          mode: backendMode,
          myLanguage: targetLang,
          otherLanguage: effectivePartnerLang,
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          bidirectional: coreMode === 'realtime' && bidirectionalEnabled,
          recordingConsentConfirmed: true,
        }),
      });
      const newId = res.session.id;
      setSessionId(newId);
      return newId;
    } catch {
      const localId = `offline_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      setSessionId(localId);
      return localId;
    }
  }, [
    sessionId,
    effectiveOffline,
    resolveBackendSessionMode,
    topicHint,
    coreMode,
    classroomSubMode,
    targetLang,
    effectivePartnerLang,
    sourceLang,
    bidirectionalEnabled,
  ]);

  const stopSpeechFallback = useCallback(() => {
    speechFallbackActiveRef.current = false;
    const rec = speechFallbackRef.current;
    speechFallbackRef.current = null;
    if (rec) {
      try {
        rec.onend = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.stop();
      } catch {}
    }
  }, []);

  const translateSpokenUtterance = useCallback(
    async (spokenText: string, sid: string) => {
      const cleaned = spokenText.trim();
      if (!cleaned) return;
      const p = latestParamsRef.current;
      const segId = `seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const startedAt = Date.now();
      const nowMs = elapsedSecRef.current * 1000;

      // Adaptive Language Understanding + Bidirectional Turn Routing
      const route = resolveAdaptiveTurnDirection({
        text: cleaned,
        configuredSourceLang: p.sourceLang,
        myLang: p.targetLang,
        lastDetectedPartnerLang: p.detectedPartnerLang,
        bidirectionalEnabled: p.coreMode === 'realtime' && p.bidirectionalEnabled,
      });
      if (route.updatedPartnerLang && route.updatedPartnerLang !== p.detectedPartnerLang) {
        setDetectedPartnerLang(route.updatedPartnerLang);
      }
      if (route.analysis.arabicDialect && route.analysis.arabicDialect !== 'msa') {
        setArabicDialect(route.analysis.arabicDialect);
      }
      if (route.analysis.domain !== 'general') {
        setDetectedDomain(route.analysis.domain);
      }
      setDetectedCodeSwitched(route.analysis.isCodeSwitched);

      const role: SpeakerRoleKey =
        p.coreMode === 'classroom'
          ? p.activeSpeakerRole
          : route.direction === 'B'
            ? 'self'
            : 'remote';
      const labelForTurn =
        p.coreMode === 'realtime' && p.bidirectionalEnabled
          ? route.direction === 'B'
            ? '我方'
            : '对方'
          : roleToLabel(role);

      setLivePartial({
        id: segId,
        direction: route.direction,
        speakerId: route.direction === 'B' ? 'spk_b' : 'spk_a',
        speakerLabel: labelForTurn,
        speakerRole: role,
        sourceLanguage: route.sourceLanguage,
        targetLanguage: route.targetLanguage,
        sourceText: cleaned,
        translatedText: p.effectiveOffline ? '正在离线本地翻译…' : '正在同步语义缝合…',
        startMs: nowMs,
        endMs: nowMs + 1500,
        status: 'partial',
      });

      const commitFinalTurn = (opts: {
        sourceText: string;
        translatedText: string;
        detectedSourceLanguage: string;
        targetLanguage: string;
        provider: string;
        audioBase64?: string;
        audioMimeType?: string;
        isOfflineLocal?: boolean;
      }) => {
        setLivePartial((cur) => (cur?.id === segId ? null : cur));
        const latencyMs = Math.max(12, Date.now() - startedAt);
        setFirstPartialMs(latencyMs);
        recordPerfMetric('interpreter.first_partial', latencyMs, true, { dialect: p.arabicDialect });

        const newSeg: SovereignCaptionItem = {
          id: segId,
          direction: route.direction,
          speakerId: route.direction === 'B' ? 'spk_b' : 'spk_a',
          speakerLabel: labelForTurn,
          speakerRole: role,
          sourceLanguage: opts.detectedSourceLanguage || route.sourceLanguage,
          targetLanguage: opts.targetLanguage,
          sourceText: opts.sourceText,
          translatedText: opts.translatedText,
          startMs: nowMs,
          endMs: nowMs + 2500,
          status: 'finalized',
          provider: opts.provider,
        };

        setSegments((prev) => [...prev, newSeg]);
        oneCoreBus.emit('one:translation:segment', {
          sourceText: newSeg.sourceText,
          translatedText: newSeg.translatedText,
          sourceLang: newSeg.sourceLanguage,
          targetLang: newSeg.targetLanguage,
          dialect: p.arabicDialect,
          firstPartialMs: latencyMs,
        });

        if (opts.isOfflineLocal || sid.startsWith('offline_')) {
          setPendingSyncIds((prev) => (prev.includes(segId) ? prev : [...prev, segId]));
        } else {
          sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sid)}/segments`, {
            method: 'POST',
            body: JSON.stringify({
              id: segId,
              direction: newSeg.direction,
              speakerId: newSeg.speakerId,
              speakerLabel: newSeg.speakerLabel,
              sourceLanguage: newSeg.sourceLanguage,
              targetLanguage: newSeg.targetLanguage,
              sourceText: newSeg.sourceText,
              translatedText: newSeg.translatedText,
              startMs: newSeg.startMs,
              endMs: newSeg.endMs,
              provider: newSeg.provider,
            }),
          }).catch(() => {
            setPendingSyncIds((prev) => (prev.includes(segId) ? prev : [...prev, segId]));
          });
        }

        if (p.autoSpeak) {
          if (opts.audioBase64) {
            if (engineRef.current) {
              void engineRef.current.playEncodedAudioBase64(
                opts.audioBase64,
                opts.audioMimeType || 'audio/wav',
                segId,
                route.direction,
              );
            } else {
              const audio = new Audio(`data:${opts.audioMimeType || 'audio/wav'};base64,${opts.audioBase64}`);
              audio.playbackRate = p.playbackRate;
              if (p.selectedOutputDeviceId && typeof (audio as any).setSinkId === 'function') {
                void (audio as any).setSinkId(p.selectedOutputDeviceId).catch(() => {});
              }
              audio.play().catch(() => speakBrowserFallback(opts.translatedText, opts.targetLanguage));
            }
          } else if (ttsQueueRef.current) {
            ttsQueueRef.current.enqueue({
              segmentId: segId,
              text: opts.translatedText,
              language: opts.targetLanguage,
              sourceText: opts.sourceText,
              sourceLanguage: opts.detectedSourceLanguage,
              channel: route.direction,
              rate: p.playbackRate,
              volume: 1,
              preferOffline: Boolean(opts.isOfflineLocal || p.effectiveOffline),
              earbudStereoSplit: p.earbudStereoSplit,
              outputDeviceId: p.selectedOutputDeviceId,
            });
          } else {
            speakBrowserFallback(opts.translatedText, opts.targetLanguage);
          }
        }
      };

      if (p.effectiveOffline) {
        const local = translateOfflineLocal({
          text: cleaned,
          sourceLang: route.sourceLanguage,
          targetLang: route.targetLanguage,
          glossary: p.glossary,
        });
        commitFinalTurn({
          sourceText: cleaned,
          translatedText: local.translatedText,
          detectedSourceLanguage: local.detectedSourceLanguage,
          targetLanguage: local.targetLanguage,
          provider: 'ONE 离线本地引擎',
          isOfflineLocal: true,
        });
        return;
      }

      try {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          cleanedSource: string;
          translatedText: string;
          detectedSourceLanguage: string;
          audioBase64?: string;
          audioMimeType?: string;
          provider: string;
        }>('/api/interpreter/sovereign/translate', {
          method: 'POST',
          body: JSON.stringify({
            text: cleaned,
            sourceLanguage: route.sourceLanguage,
            targetLanguage: route.targetLanguage,
            lane: 'semantic_speech',
            mode: p.coreMode === 'classroom' ? p.classroomSubMode : 'realtime',
            tone: p.tone,
            contextSummary: buildAdaptiveContextHint({
              arabicDialect: p.arabicDialect,
              detectedDomain: route.analysis.domain,
              isCodeSwitched: route.analysis.isCodeSwitched,
              secondaryLanguage: route.analysis.secondaryLanguage,
              topicHint: p.topicHint,
              rollingSummary: p.rollingSummary,
            }),
            glossary: p.glossary.slice(0, 24),
            speakAudio: p.autoSpeak,
          }),
        });

        if (res?.ok && res.translatedText) {
          commitFinalTurn({
            sourceText: res.cleanedSource || cleaned,
            translatedText: res.translatedText,
            detectedSourceLanguage: res.detectedSourceLanguage || route.sourceLanguage,
            targetLanguage: route.targetLanguage,
            provider: 'ONE 实时语义通道',
            audioBase64: res.audioBase64,
            audioMimeType: res.audioMimeType,
          });
          return;
        }
      } catch {
        const local = translateOfflineLocal({
          text: cleaned,
          sourceLang: route.sourceLanguage,
          targetLang: route.targetLanguage,
          glossary: p.glossary,
        });
        setStatusMessage('网络波动，已无缝切换至离线本地引擎继续翻译');
        commitFinalTurn({
          sourceText: cleaned,
          translatedText: local.translatedText,
          detectedSourceLanguage: local.detectedSourceLanguage,
          targetLanguage: local.targetLanguage,
          provider: 'ONE 离线容灾引擎',
          isOfflineLocal: true,
        });
      }
    },
    [roleToLabel, speakBrowserFallback],
  );

  const startSpeechFallback = useCallback(
    (sid: string): boolean => {
      try {
        engineRef.current?.stop();
      } catch {}
      engineRef.current = null;
      stopSpeechFallback();
      setTextOpen(true);

      const SpeechRecCtor =
        typeof window !== 'undefined'
          ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
          : null;

      if (!SpeechRecCtor) {
        setEngineStatus('text-only');
        setStatusMessage('已切换至文字速译模式，请在下方直接输入任意语言');
        return false;
      }

      try {
        const p = latestParamsRef.current;
        const rec = new SpeechRecCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.lang = toBcp47Lang(p.sourceLang, p.arabicDialect);

        speechFallbackActiveRef.current = true;
        speechFallbackRef.current = rec;

        let interimTimer: ReturnType<typeof setTimeout> | null = null;
        let utteranceEpoch = 0;
        let interimInFlight = false;
        let interimDirty = false;
        let latestInterimText = '';
        let latestInterimRoute: ReturnType<typeof resolveAdaptiveTurnDirection> | null = null;
        let lastInterimSent = '';
        let lastInterimStartedAt = 0;
        let fallbackLaState = { prevText: '', prevStable: '' };

        const clearInterimJob = () => {
          utteranceEpoch += 1;
          interimInFlight = false;
          interimDirty = false;
          latestInterimText = '';
          latestInterimRoute = null;
          lastInterimSent = '';
          lastInterimStartedAt = 0;
          fallbackLaState = { prevText: '', prevStable: '' };
          if (interimTimer) {
            clearTimeout(interimTimer);
            interimTimer = null;
          }
        };

        const launchNextInterimFastCaption = () => {
          if (!speechFallbackActiveRef.current || interimInFlight || !interimDirty) return;
          const textSnapshot = latestInterimText.trim();
          const routeSnapshot = latestInterimRoute;
          if (!routeSnapshot || textSnapshot.length < 2 || textSnapshot === lastInterimSent) {
            interimDirty = false;
            return;
          }

          interimDirty = false;
          interimInFlight = true;
          lastInterimSent = textSnapshot;
          lastInterimStartedAt = Date.now();
          const myEpoch = utteranceEpoch;
          const latest = latestParamsRef.current;

          void sovereignInterpreterFetch<{
            ok: boolean;
            translatedText: string;
            detectedSourceLanguage?: string;
          }>('/api/interpreter/sovereign/translate', {
            method: 'POST',
            body: JSON.stringify({
              text: textSnapshot,
              sourceLanguage: routeSnapshot.sourceLanguage,
              targetLanguage: routeSnapshot.targetLanguage,
              lane: 'fast_caption',
              mode: latest.coreMode === 'classroom' ? latest.classroomSubMode : 'realtime',
              tone: latest.tone,
              glossary: latest.glossary.slice(0, 24),
              speakAudio: false,
            }),
          })
            .then((res) => {
              // NEVER drop response just because more interim words arrived — ONLY drop if utterance finalized!
              if (!speechFallbackActiveRef.current || myEpoch !== utteranceEpoch) return;
              if (res?.ok && res.translatedText) {
                const la = advanceLocalAgreement(
                  fallbackLaState.prevText,
                  fallbackLaState.prevStable,
                  res.translatedText,
                  false,
                );
                fallbackLaState = { prevText: res.translatedText, prevStable: la.stable };
                setLivePartial((prev) =>
                  prev && prev.id === 'speech_interim'
                    ? {
                        ...prev,
                        sourceLanguage: res.detectedSourceLanguage || prev.sourceLanguage,
                        translatedText: la.full,
                        stablePrefix: la.stable,
                        draftSuffix: la.draft,
                        endMs: Date.now(),
                      }
                    : prev,
                );
              }
            })
            .catch(() => {})
            .finally(() => {
              if (myEpoch === utteranceEpoch) {
                interimInFlight = false;
              }
              if (
                speechFallbackActiveRef.current &&
                myEpoch === utteranceEpoch &&
                !interimInFlight &&
                interimDirty &&
                latestInterimText.trim() !== lastInterimSent &&
                !interimTimer
              ) {
                const elapsed = Math.max(0, Date.now() - lastInterimStartedAt);
                const delay = Math.max(30, 240 - elapsed);
                interimTimer = setTimeout(() => {
                  interimTimer = null;
                  launchNextInterimFastCaption();
                }, delay);
              }
            });
        };

        rec.onresult = (event: any) => {
          if (!speechFallbackActiveRef.current || isPausedRef.current) return;
          let interim = '';
          let finalText = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const transcript = String(res?.[0]?.transcript || '');
            if (res.isFinal) finalText += transcript;
            else interim += transcript;
          }
          const cleanInterim = interim.trim();
          if (cleanInterim) {
            const cur = latestParamsRef.current;
            const route = resolveAdaptiveTurnDirection({
              text: cleanInterim,
              configuredSourceLang: cur.sourceLang,
              myLang: cur.targetLang,
              lastDetectedPartnerLang: cur.detectedPartnerLang,
              bidirectionalEnabled: cur.coreMode === 'realtime' && cur.bidirectionalEnabled,
            });
            const role: SpeakerRoleKey =
              cur.coreMode === 'classroom'
                ? cur.activeSpeakerRole
                : route.direction === 'B'
                  ? 'self'
                  : 'remote';
            const turnLabel =
              cur.coreMode === 'realtime' && cur.bidirectionalEnabled
                ? route.direction === 'B'
                  ? '我方'
                  : '对方'
                : roleToLabel(role);
            setAudioLevel(0.46);

            // Offline path: 0ms simultaneous translation while speaking!
            if (cur.effectiveOffline) {
              const local = translateOfflineLocal({
                text: cleanInterim,
                sourceLang: route.sourceLanguage,
                targetLang: route.targetLanguage,
                glossary: cur.glossary,
              });
              setLivePartial({
                id: 'speech_interim',
                direction: route.direction,
                speakerId: route.direction === 'B' ? 'spk_b' : 'spk_a',
                speakerLabel: turnLabel,
                speakerRole: role,
                sourceLanguage: local.detectedSourceLanguage || route.sourceLanguage,
                targetLanguage: local.targetLanguage,
                sourceText: cleanInterim,
                translatedText: local.translatedText,
                startMs: elapsedSecRef.current * 1000,
                endMs: Date.now(),
                status: 'partial',
              });
            } else {
              // Online fallback path: immediately show live source words while keeping prior live translation,
              // and stream live mid-sentence translation every ~180ms WHILE the user is still speaking!
              setLivePartial((prev) => ({
                id: 'speech_interim',
                direction: route.direction,
                speakerId: route.direction === 'B' ? 'spk_b' : 'spk_a',
                speakerLabel: turnLabel,
                speakerRole: role,
                sourceLanguage: route.sourceLanguage,
                targetLanguage: route.targetLanguage,
                sourceText: cleanInterim,
                translatedText:
                  prev && prev.id === 'speech_interim' && prev.translatedText
                    ? prev.translatedText
                    : '',
                startMs: prev?.id === 'speech_interim' ? prev.startMs : elapsedSecRef.current * 1000,
                endMs: Date.now(),
                status: 'partial',
              }));

              if (cleanInterim.length >= 2 && cleanInterim !== lastInterimSent) {
                latestInterimText = cleanInterim;
                latestInterimRoute = route;
                interimDirty = true;
                // Leading-edge scheduling: NEVER clear an armed timer or abort an in-flight pass while speaking!
                if (!interimInFlight && !interimTimer) {
                  const elapsed = lastInterimStartedAt > 0 ? Math.max(0, Date.now() - lastInterimStartedAt) : 9999;
                  const delay = lastInterimStartedAt === 0 ? 60 : Math.max(30, 240 - elapsed);
                  interimTimer = setTimeout(() => {
                    interimTimer = null;
                    launchNextInterimFastCaption();
                  }, delay);
                }
              }
            }
          }
          if (finalText.trim()) {
            clearInterimJob();
            setAudioLevel(0.14);
            void translateSpokenUtterance(finalText.trim(), sid);
          }
        };

        rec.onerror = (evt: any) => {
          const code = String(evt?.error || '');
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            stopSpeechFallback();
            setEngineStatus('text-only');
            setStatusMessage('麦克风权限未开启，已为您展开下方文字速译输入框');
          }
        };

        rec.onend = () => {
          if (speechFallbackActiveRef.current && !isPausedRef.current) {
            try {
              const cur = latestParamsRef.current;
              rec.lang = toBcp47Lang(cur.sourceLang, cur.arabicDialect);
              rec.start();
            } catch {
              setTimeout(() => {
                if (speechFallbackActiveRef.current && !isPausedRef.current && speechFallbackRef.current === rec) {
                  try {
                    rec.start();
                  } catch {}
                }
              }, 350);
            }
          }
        };

        rec.start();
        setEngineStatus('live');
        setStatusMessage('实时声学与三路并行认知引擎已就绪');
        return true;
      } catch {
        stopSpeechFallback();
        setEngineStatus('text-only');
        setStatusMessage('已切换至文字速译模式，请在下方直接输入任意语言');
        return false;
      }
    },
    [roleToLabel, stopSpeechFallback, translateSpokenUtterance],
  );

  const handleStartSession = async (overrideSource?: InterpreterAudioSource) => {
    if (isRecording && !overrideSource) {
      await handleStopSession();
      return;
    }
    if (isRecording && overrideSource) {
      await handleStopSession();
    }

    const targetSource: InterpreterAudioSource = overrideSource ?? audioSource;
    stopSpeechFallback();
    setEngineHealth(null);
    setActiveGlossaryHits([]);
    setSubtitleStability('draft');
    setStatusMessage(
      effectiveOffline
        ? '正在启动离线本地同传…'
        : targetSource === 'system'
          ? '请选择要采集的标签页或窗口并勾选「分享音频」…'
          : '正在连接实时同传…',
    );
    setEngineStatus('connecting');
    try {
      const sid = await ensureSessionCreated();
      if (effectiveOffline) {
        const offlineVoiceOk = startSpeechFallback(sid);
        if (offlineVoiceOk) {
          setStatusMessage('离线本地同传已就绪（本地语音识别 + 离线词库 + 本地语音合成）');
        } else {
          setStatusMessage('离线模式已就绪，请在下方输入任意中/阿/英句子即时离线翻译');
        }
        return;
      }

      const roleForStart: SpeakerRoleKey = coreMode === 'classroom' ? activeSpeakerRole : 'self';
      const isBidirectional = coreMode === 'realtime' && (bidirectionalEnabled || faceToFaceMode);

      const engine = new InterpreterAudioEngine(
        {
          onStatusChange: (status, detail) => {
            if (speechFallbackActiveRef.current) return;
            setEngineStatus(status);
            if (detail) setStatusMessage(detail);
            else if (status === 'live') {
              setStatusMessage(
                targetSource === 'system'
                  ? '系统/标签页音频实时同传已就绪'
                  : isBidirectional
                    ? '双向全双工实时同传已就绪'
                    : '连续双轨同传已就绪',
              );
            } else if (status === 'idle') setStatusMessage('');
          },
          onRouteResolved: (route) => {
            if (speechFallbackActiveRef.current) return;
            setIsFallbackRoute(Boolean(route.isFallback));
            setStatusMessage(
              route.isFallback
                ? '已自动切入高可靠容灾语音通道'
                : isBidirectional
                  ? '自适应双向同传引擎已就绪'
                  : '实时同传引擎已就绪',
            );
          },
          onOutputModeChange: (mode) => {
            setDetectedOutputMode(mode);
            if (mode === 'headphones' && !latestParamsRef.current.earbudMode) {
              oneToast('检测到耳机连接，已自动启用全双工无回声同传');
            }
          },
          onStreamAudioReceived: ({ channel, segmentId }) => {
            lastStreamAudioAtRef.current[channel] = Date.now();
            if (segmentId) {
              ttsQueueRef.current?.markStreamAudioReceived(segmentId);
            }
            if (laTrackerRef.current.segId) {
              ttsQueueRef.current?.markStreamAudioReceived(laTrackerRef.current.segId);
            }
          },
          onRttMeasured: (rttMs) => {
            setWsRttMs(rttMs);
          },
          onHealth: (health) => {
            setEngineHealth({
              status: health.status,
              message: health.message,
              droppedFrames: health.droppedFrames,
            });
          },
          onAcousticTelemetry: (telemetry) => {
            setAcousticTelemetry(telemetry);
          },
          onOfflineChange: (offline) => {
            setBrowserOnline(!offline);
            if (offline && !speechFallbackActiveRef.current) {
              setStatusMessage('网络中断，已自动切换至离线本地同传模式');
              startSpeechFallback(sid);
            }
          },
          onPartial: (partial: LivePartialState) => {
            const p = latestParamsRef.current;

            if (partial.detectedDialect) {
              setDetectedEngineDialect(partial.detectedDialect);
            }
            if (Array.isArray(partial.glossaryHits) && partial.glossaryHits.length > 0) {
              setActiveGlossaryHits(partial.glossaryHits);
            }
            if (partial.subtitleState === 'FINAL' || partial.isFinalized) {
              setSubtitleStability('final');
            } else if (
              partial.subtitleState === 'STABLE' ||
              Boolean(partial.stableTranslatedPrefix && partial.stableTranslatedPrefix.trim())
            ) {
              setSubtitleStability('stable');
            } else {
              setSubtitleStability('draft');
            }

            // P0 Fix: Background polish revisions (isFinalized/isRevision) update finalized segments in place
            // instead of spawning a duplicate ghost livePartial at the bottom of the stage.
            if (partial.isFinalized || partial.isRevision) {
              const revisedSrc = (partial.sourceText || '').trim();
              const revisedTr = (partial.translatedText || '').trim();
              if (revisedSrc || revisedTr) {
                setSegments((prev) => {
                  const idx = prev.findIndex((s) => s.id === partial.segmentId);
                  if (idx < 0) return prev;
                  const next = [...prev];
                  next[idx] = {
                    ...next[idx],
                    sourceText: revisedSrc || next[idx].sourceText,
                    translatedText: revisedTr || next[idx].translatedText,
                  };
                  return next;
                });
              }
              return;
            }

            const inferredRole: SpeakerRoleKey =
              p.coreMode === 'classroom'
                ? partial.channel === 'B'
                  ? p.classroomSubMode === 'classroom'
                    ? 'student'
                    : 'participant'
                  : p.activeSpeakerRole
                : partial.channel === 'B'
                  ? 'remote'
                  : 'self';

            setLivePartial((cur) => {
              const incomingIsSpec = partial.segmentId === 'spec_live';
              const curIsReal = Boolean(cur && cur.id !== 'spec_live' && cur.id !== 'speech_interim');
              // Never let a bare client `spec_live` overwrite an already-streaming real server translation
              if (incomingIsSpec && curIsReal && cur?.translatedText?.trim()) {
                return cur;
              }
              const sameSeg = Boolean(cur && cur.id === partial.segmentId);
              const replacingSpec = Boolean(!incomingIsSpec && cur && (cur.id === 'spec_live' || cur.id === 'speech_interim'));
              const keepCur = sameSeg || replacingSpec;
              const nextSrc = (partial.sourceText || '').trim()
                ? partial.sourceText
                : (keepCur && cur ? cur.sourceText : '');
              const incomingTr = (partial.translatedText || '').trim();
              const nextTrRaw = incomingTr
                ? partial.translatedText
                : (keepCur && cur ? cur.translatedText : '');

              const tracker = laTrackerRef.current;
              const prevText =
                tracker.segId === partial.segmentId || (replacingSpec && tracker.segId === 'spec_live')
                  ? tracker.prevText
                  : '';
              const prevStable =
                tracker.segId === partial.segmentId || (replacingSpec && tracker.segId === 'spec_live')
                  ? tracker.prevStable
                  : '';

              let stablePrefix = keepCur && cur ? cur.stablePrefix : undefined;
              let draftSuffix = keepCur && cur ? cur.draftSuffix : undefined;
              let fullTranslated = nextTrRaw;

              if (incomingTr) {
                const engineStable = (partial.stableTranslatedPrefix || '').trim();
                const la = advanceLocalAgreement(prevText, prevStable, incomingTr, false);
                const resolvedStable =
                  engineStable && incomingTr.startsWith(engineStable) && engineStable.length >= la.stable.length
                    ? engineStable
                    : la.stable;
                const resolvedDraft = incomingTr.startsWith(resolvedStable)
                  ? incomingTr.slice(resolvedStable.length)
                  : la.draft;
                laTrackerRef.current = {
                  segId: partial.segmentId,
                  prevText: incomingTr,
                  prevStable: resolvedStable,
                };
                stablePrefix = resolvedStable;
                draftSuffix = resolvedDraft;
                fullTranslated = incomingTr;
              }

              if (!nextSrc.trim() && !fullTranslated.trim()) {
                return cur;
              }

              return {
                id: partial.segmentId,
                direction: partial.channel,
                speakerId: partial.speakerId || (keepCur && cur ? cur.speakerId : partial.channel === 'B' ? 'spk_b' : 'spk_a'),
                speakerLabel:
                  p.coreMode === 'realtime' && p.bidirectionalEnabled
                    ? partial.channel === 'B'
                      ? '我方'
                      : '对方'
                    : roleToLabel(inferredRole),
                speakerRole: inferredRole,
                sourceLanguage: partial.sourceLanguage && partial.sourceLanguage !== 'auto'
                  ? partial.sourceLanguage
                  : (keepCur && cur ? cur.sourceLanguage : p.sourceLang),
                targetLanguage: partial.targetLanguage || (keepCur && cur ? cur.targetLanguage : p.targetLang),
                sourceText: nextSrc,
                translatedText: fullTranslated,
                stablePrefix,
                draftSuffix,
                startMs: partial.startMs ?? (keepCur && cur ? cur.startMs : elapsedSecRef.current * 1000),
                endMs: Date.now(),
                status: 'partial',
              };
            });
          },
          onSegmentFinalized: (seg: InterpreterSegment) => {
            const p = latestParamsRef.current;
            setSubtitleStability('final');
            laTrackerRef.current = { segId: '', prevText: '', prevStable: '' };
            setLivePartial((cur) => {
              if (!cur) return null;
              if (cur.id === seg.id || cur.id === 'spec_live' || cur.id === 'speech_interim') return null;
              const curSrc = cur.sourceText.trim();
              const segSrc = (seg.sourceText || '').trim();
              if (curSrc && segSrc && curSrc === segSrc) return null;
              return cur;
            });
            const inferredRole: SpeakerRoleKey =
              p.coreMode === 'classroom'
                ? seg.direction === 'B'
                  ? p.classroomSubMode === 'classroom'
                    ? 'student'
                    : 'participant'
                  : p.activeSpeakerRole
                : seg.direction === 'B'
                  ? 'remote'
                  : 'self';

            const item: SovereignCaptionItem = {
              id: seg.id,
              direction: seg.direction,
              speakerId: seg.speakerId || 'spk_a',
              speakerLabel:
                p.coreMode === 'realtime' && p.bidirectionalEnabled
                  ? seg.direction === 'B'
                    ? '我方'
                    : '对方'
                  : roleToLabel(inferredRole),
              speakerRole: inferredRole,
              sourceLanguage: seg.sourceLanguage || p.sourceLang,
              targetLanguage: seg.targetLanguage || p.targetLang,
              sourceText: seg.sourceText,
              translatedText: seg.translatedText,
              startMs: seg.startMs || elapsedSecRef.current * 1000,
              endMs: seg.endMs || Date.now(),
              status: 'finalized',
              provider: seg.provider,
            };

            // Adaptive Language Understanding: update detected partner language, dialect & domain live!
            const langAnalysis = analyzeAdaptiveLanguage(item.sourceText, item.sourceLanguage);
            if (langAnalysis.arabicDialect && langAnalysis.arabicDialect !== 'msa') {
              setArabicDialect(langAnalysis.arabicDialect);
            }
            if (langAnalysis.domain !== 'general') {
              setDetectedDomain(langAnalysis.domain);
            }
            setDetectedCodeSwitched(langAnalysis.isCodeSwitched);
            const myBase = normalizeBaseLang(p.targetLang);
            const detectedSrcBase = normalizeBaseLang(item.sourceLanguage !== 'auto' ? item.sourceLanguage : langAnalysis.language);
            if (
              p.sourceLang === 'auto' &&
              detectedSrcBase !== 'auto' &&
              detectedSrcBase !== myBase &&
              detectedSrcBase !== p.detectedPartnerLang
            ) {
              setDetectedPartnerLang(detectedSrcBase);
            }

            setSegments((prev) => {
              const idx = prev.findIndex((x) => x.id === item.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = { ...next[idx], ...item, bookmarkKind: next[idx].bookmarkKind };
                return next;
              }
              return [...prev, item];
            });

            // Guaranteed Real-Time Speech Synthesis with Strict Anti-Double-Speak & Anti-Gibberish Guard:
            // Only synthesize via TTS queue if no live PCM audio arrived for this channel within 6.5s.
            const chKey: 'A' | 'B' = item.direction === 'B' ? 'B' : 'A';
            const recentlyStreamedAudio = Date.now() - lastStreamAudioAtRef.current[chKey] < 6500;
            if (p.autoSpeak && item.translatedText.trim() && !recentlyStreamedAudio && ttsQueueRef.current) {
              ttsQueueRef.current.enqueue({
                segmentId: item.id,
                text: item.translatedText,
                language: item.targetLanguage,
                sourceText: item.sourceText,
                sourceLanguage: item.sourceLanguage,
                channel: chKey,
                rate: p.playbackRate,
                volume: 1,
                preferOffline: p.effectiveOffline,
                earbudStereoSplit: p.earbudStereoSplit,
                outputDeviceId: p.selectedOutputDeviceId,
              });
            }

            oneCoreBus.emit('one:translation:segment', {
              sourceText: item.sourceText,
              translatedText: item.translatedText,
              sourceLang: item.sourceLanguage,
              targetLang: item.targetLanguage,
              dialect: p.arabicDialect,
            });
          },
          onSegmentCancelled: (segId: string) => {
            if (laTrackerRef.current.segId === segId) {
              laTrackerRef.current = { segId: '', prevText: '', prevStable: '' };
            }
            setLivePartial((cur) => (cur?.id === segId ? null : cur));
          },
          onCaptureStatus: (cap) => {
            if (speechFallbackActiveRef.current) return;
            if (cap.state === 'error' && cap.detail) {
              setStatusMessage(cap.detail);
            } else if (cap.state === 'capturing') {
              setStatusMessage('麦克风已接通，正在实时聆听并语义缝合');
            } else if (cap.state === 'muted' && cap.detail) {
              setStatusMessage(cap.detail);
            }
          },
          onAudioLevel: (lvl) => setAudioLevel(lvl),
          onLatencyMetric: (metric: string, latencyMs: number) => {
            if (
              latencyMs > 0 &&
              Number.isFinite(latencyMs) &&
              (metric === 'client_first_visible_translated_text_ms' ||
                metric === 'first_visible_translated_text_ms' ||
                metric === 'first_translated_transcript_ms' ||
                metric === 'speculative_ms')
            ) {
              const rounded = Math.round(latencyMs);
              setFirstPartialMs(rounded);
              recordPerfMetric('interpreter.first_partial', rounded, false, {
                dialect: latestParamsRef.current.arabicDialect,
              });
            }
          },
          onError: (msg) => {
            if (speechFallbackActiveRef.current) return;
            setStatusMessage(msg);
          },
          onTextOnlyMode: () => {
            startSpeechFallback(sid);
          },
        },
        buildAudioControls(),
      );

      engine.setInstantTurboMode(instantTurbo);
      engine.updateTranslationPreferences({
        tone,
        glossary: glossary.slice(0, 24).map((g) => ({ source: g.source, target: g.target })),
        contextSummary: buildAdaptiveContextHint({
          arabicDialect,
          detectedDomain,
          isCodeSwitched: detectedCodeSwitched,
          topicHint,
          rollingSummary: cognitive.rollingSummary,
        }),
        engineMode: 'v3',
      });
      engine.unlockAudio();
      engineRef.current = engine;

      const started = await engine.start({
        sessionId: sid,
        channelA: {
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          speakerId: 'spk_a',
          speakerLabel: isBidirectional ? '对方' : roleToLabel(roleForStart),
        },
        channelB: isBidirectional
          ? {
              sourceLanguage: targetLang,
              targetLanguage: effectivePartnerLang,
              speakerId: 'spk_b',
              speakerLabel: '我方',
            }
          : undefined,
        bidirectional: isBidirectional,
        preferProvider: 'auto',
        pipelineVersion: 'v2',
        engineMode: 'v3',
        classroomTopic: topicHint,
        audioSource: targetSource,
        onAudioSourceNotice: (notice, actualSource) => {
          setAudioSource(actualSource);
          oneToast(notice);
        },
      });

      if (started.actualSource) {
        setAudioSource(started.actualSource);
      }

      if (!started.ok && !speechFallbackActiveRef.current) {
        const msg = started.error || '麦克风或语音通道启动失败';
        const isPermissionDenied = /permission|denied|notallowed|麦克风权限|拒绝|取消系统声音|未检测到系统音轨/i.test(msg);
        if (!isPermissionDenied && targetSource === 'mic') {
          const fallbackOk = startSpeechFallback(sid);
          if (fallbackOk) return;
        }
        setTextOpen(true);
        setEngineStatus('error');
        setStatusMessage(msg);
        oneToast(msg);
      }
    } catch (err: any) {
      const msg = String(err?.message || '启动失败，请重试');
      setTextOpen(true);
      setEngineStatus('error');
      setStatusMessage(msg);
      oneToast(msg);
    }
  };

  const handleSwitchAudioSource = async (nextSource: InterpreterAudioSource) => {
    if (nextSource === 'system' && !supportsSystemAudioCapture()) {
      oneToast(
        lang === 'en'
          ? 'System/Tab audio capture is supported on desktop Chrome/Edge browsers.'
          : '当前设备暂不支持系统/标签页音频采集，请在桌面端浏览器使用',
      );
      return;
    }
    setAudioSource(nextSource);
    if (isRecording) {
      await handleStartSession(nextSource);
    } else {
      oneToast(
        nextSource === 'system'
          ? lang === 'en'
            ? 'Switched to System/Tab Audio — tap Start to pick a tab & share audio'
            : '已切换为系统/标签页音频（适用于网课、Zoom、YouTube），点击开始同传即可选择共享音频'
          : lang === 'en'
            ? 'Switched to Microphone input'
            : '已切换为麦克风采集',
      );
    }
  };

  const handleStopSession = async () => {
    stopSpeechFallback();
    ttsQueueRef.current?.cancelAll();
    try {
      engineRef.current?.stop();
    } catch {}
    engineRef.current = null;
    setEngineStatus('idle');
    setIsPaused(false);
    setAudioLevel(0);
    setLivePartial(null);
    setStatusMessage('');
    if (sessionId && !sessionId.startsWith('offline_') && !effectiveOffline) {
      sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ended', durationSec: elapsedSec }),
      }).catch(() => {});
    }
  };

  const handleTogglePause = () => {
    if (!isRecording) return;
    const next = !isPaused;
    setIsPaused(next);
    isPausedRef.current = next;
    if (engineRef.current) engineRef.current.setPaused(next);
    if (speechFallbackActiveRef.current && speechFallbackRef.current) {
      try {
        if (next) speechFallbackRef.current.stop();
        else speechFallbackRef.current.start();
      } catch {}
    }
  };

  const handleSwitchMode = async (nextMode: SovereignCoreMode) => {
    if (nextMode === coreMode) return;
    if (isRecording) await handleStopSession();
    setCoreMode(nextMode);
    setSessionId(null);
    setSegments([]);
    setLivePartial(null);
    setCognitive(EMPTY_COGNITIVE);
    setCitations([]);
    setElapsedSec(0);
    setL4Status('idle');
    lastCompiledHashRef.current = '';
    scannedCitationHashesRef.current.clear();
  };

  // Instant Text Input Translation (supports Adaptive Bidirectional Routing + Offline Local Fallback!)
  const submitQuickText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || textBusy) return;
    setTextBusy(true);
    try {
      const sid = await ensureSessionCreated();
      const route = resolveAdaptiveTurnDirection({
        text,
        configuredSourceLang: sourceLang,
        myLang: targetLang,
        lastDetectedPartnerLang: detectedPartnerLang,
        bidirectionalEnabled: coreMode === 'realtime' && bidirectionalEnabled,
      });
      if (route.updatedPartnerLang && route.updatedPartnerLang !== detectedPartnerLang) {
        setDetectedPartnerLang(route.updatedPartnerLang);
      }
      if (route.analysis.arabicDialect && route.analysis.arabicDialect !== 'msa') {
        setArabicDialect(route.analysis.arabicDialect);
      }
      if (route.analysis.domain !== 'general') {
        setDetectedDomain(route.analysis.domain);
      }
      setDetectedCodeSwitched(route.analysis.isCodeSwitched);

      const nowMs = elapsedSec * 1000 || segments.length * 4000;
      const role: SpeakerRoleKey =
        coreMode === 'classroom' ? activeSpeakerRole : route.direction === 'B' ? 'self' : 'remote';
      const segId = `seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const turnSpeakerLabel =
        coreMode === 'realtime' && bidirectionalEnabled
          ? route.direction === 'B'
            ? '我方'
            : '对方'
          : roleToLabel(role);

      const appendTextTurn = (opts: {
        cleanedSource: string;
        translatedText: string;
        detectedSourceLanguage: string;
        provider: string;
        audioBase64?: string;
        audioMimeType?: string;
        isOfflineLocal?: boolean;
      }) => {
        const newSeg: SovereignCaptionItem = {
          id: segId,
          direction: route.direction,
          speakerId: route.direction === 'B' ? 'spk_b' : 'spk_a',
          speakerLabel: turnSpeakerLabel,
          speakerRole: role,
          sourceLanguage: opts.detectedSourceLanguage || route.sourceLanguage,
          targetLanguage: route.targetLanguage,
          sourceText: opts.cleanedSource || text,
          translatedText: opts.translatedText,
          startMs: nowMs,
          endMs: nowMs + 3000,
          status: 'finalized',
          provider: opts.provider,
        };
        setSegments((prev) => [...prev, newSeg]);
        setTextDraft('');

        if (opts.isOfflineLocal || sid.startsWith('offline_')) {
          setPendingSyncIds((prev) => (prev.includes(segId) ? prev : [...prev, segId]));
        } else {
          sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sid)}/segments`, {
            method: 'POST',
            body: JSON.stringify({
              id: segId,
              direction: newSeg.direction,
              speakerId: newSeg.speakerId,
              speakerLabel: newSeg.speakerLabel,
              sourceLanguage: newSeg.sourceLanguage,
              targetLanguage: newSeg.targetLanguage,
              sourceText: newSeg.sourceText,
              translatedText: newSeg.translatedText,
              startMs: newSeg.startMs,
              endMs: newSeg.endMs,
              provider: opts.provider,
            }),
          }).catch(() => {
            setPendingSyncIds((prev) => (prev.includes(segId) ? prev : [...prev, segId]));
          });
        }

        if (autoSpeak) {
          if (opts.audioBase64) {
            if (engineRef.current) {
              void engineRef.current.playEncodedAudioBase64(
                opts.audioBase64,
                opts.audioMimeType || 'audio/wav',
                segId,
                route.direction,
              );
            } else {
              const audio = new Audio(`data:${opts.audioMimeType || 'audio/wav'};base64,${opts.audioBase64}`);
              audio.playbackRate = playbackRate;
              if (selectedOutputDeviceId && typeof (audio as any).setSinkId === 'function') {
                void (audio as any).setSinkId(selectedOutputDeviceId).catch(() => {});
              }
              audio.play().catch(() => speakBrowserFallback(opts.translatedText, route.targetLanguage));
            }
          } else if (ttsQueueRef.current) {
            ttsQueueRef.current.enqueue({
              segmentId: segId,
              text: opts.translatedText,
              language: route.targetLanguage,
              sourceText: opts.cleanedSource || text,
              sourceLanguage: opts.detectedSourceLanguage,
              channel: route.direction,
              rate: playbackRate,
              volume: 1,
              preferOffline: Boolean(opts.isOfflineLocal || effectiveOffline),
              earbudStereoSplit,
              outputDeviceId: selectedOutputDeviceId,
            });
          } else {
            speakBrowserFallback(opts.translatedText, route.targetLanguage);
          }
        }
      };

      if (effectiveOffline) {
        const local = translateOfflineLocal({
          text,
          sourceLang: route.sourceLanguage,
          targetLang: route.targetLanguage,
          glossary,
        });
        appendTextTurn({
          cleanedSource: text,
          translatedText: local.translatedText,
          detectedSourceLanguage: local.detectedSourceLanguage,
          provider: 'ONE 离线本地引擎',
          isOfflineLocal: true,
        });
        return;
      }

      try {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          cleanedSource: string;
          translatedText: string;
          detectedSourceLanguage: string;
          audioBase64?: string;
          audioMimeType?: string;
          provider: string;
        }>('/api/interpreter/sovereign/translate', {
          method: 'POST',
          body: JSON.stringify({
            text,
            sourceLanguage: route.sourceLanguage,
            targetLanguage: route.targetLanguage,
            lane: 'semantic_speech',
            mode: coreMode === 'classroom' ? classroomSubMode : 'realtime',
            tone,
            contextSummary: buildAdaptiveContextHint({
              arabicDialect,
              detectedDomain: route.analysis.domain,
              isCodeSwitched: route.analysis.isCodeSwitched,
              secondaryLanguage: route.analysis.secondaryLanguage,
              topicHint,
              rollingSummary: cognitive.rollingSummary,
            }),
            glossary: glossary.slice(0, 24),
            speakAudio: autoSpeak,
          }),
        });
        if (res?.ok && res.translatedText) {
          appendTextTurn({
            cleanedSource: res.cleanedSource || text,
            translatedText: res.translatedText,
            detectedSourceLanguage: res.detectedSourceLanguage || route.sourceLanguage,
            provider: res.provider,
            audioBase64: res.audioBase64,
            audioMimeType: res.audioMimeType,
          });
          return;
        }
      } catch {
        const local = translateOfflineLocal({
          text,
          sourceLang: route.sourceLanguage,
          targetLang: route.targetLanguage,
          glossary,
        });
        oneToast('网络暂不可达，已用离线本地引擎即时完成翻译');
        appendTextTurn({
          cleanedSource: text,
          translatedText: local.translatedText,
          detectedSourceLanguage: local.detectedSourceLanguage,
          provider: 'ONE 离线容灾引擎',
          isOfflineLocal: true,
        });
      }
    } finally {
      setTextBusy(false);
    }
  };

  const handleTranslateText = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitQuickText(textDraft);
  };

  const handleToggleParagraphRole = (para: StitchedParagraph) => {
    const primary: SpeakerRoleKey = classroomSubMode === 'classroom' ? 'teacher' : 'host';
    const secondary: SpeakerRoleKey = classroomSubMode === 'classroom' ? 'student' : 'participant';
    const nextRole = para.speakerRole === primary ? secondary : primary;
    const nextLabel = roleToLabel(nextRole);
    const idSet = new Set(para.segmentIds);
    setSegments((prev) =>
      prev.map((s) => (idSet.has(s.id) ? { ...s, speakerRole: nextRole, speakerLabel: nextLabel } : s)),
    );
    if (sessionId) {
      para.segmentIds.forEach((segId) => {
        sovereignInterpreterFetch(
          `/api/interpreter/sessions/${encodeURIComponent(sessionId)}/segments/${encodeURIComponent(segId)}/speaker`,
          { method: 'PATCH', body: JSON.stringify({ speakerLabel: nextLabel }) },
        ).catch(() => {});
      });
    }
  };

  const handleBookmarkParagraph = (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => {
    const idSet = new Set(para.segmentIds);
    setSegments((prev) => prev.map((s) => (idSet.has(s.id) ? { ...s, bookmarkKind: kind } : s)));
    oneToast(kind === 'highlight' ? '已标记为重点段落' : kind === 'question' ? '已标记为问答' : '已标记为行动项');
    if (sessionId && para.segmentIds[0]) {
      sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/bookmarks`, {
        method: 'POST',
        body: JSON.stringify({
          segmentId: para.segmentIds[0],
          timestampMs: para.startMs,
          kind,
          note: (para.translatedText || para.sourceText).slice(0, 120),
        }),
      }).catch(() => {});
    }
  };

  const saveVocabEntry = useCallback(
    (payload: WordInspectSavePayload) => {
      const cleanWord = String(payload.word || '').trim().slice(0, 120);
      if (!cleanWord) return;
      const cleanMeaning = String(payload.meaning || '').trim().slice(0, 320);
      const rawLang = String(payload.language || sourceLang || 'en').toLowerCase().split('-')[0];
      const detectedLang = /[\u0600-\u06FF]/.test(cleanWord)
        ? 'ar'
        : /[\u4e00-\u9fff]/.test(cleanWord)
          ? 'zh'
          : rawLang === 'auto'
            ? 'en'
            : rawLang;
      const localRoots = detectedLang === 'ar' ? extractArabicRoots(cleanWord, 1) : [];
      const rootStr = payload.root || localRoots[0]?.root;

      oneCoreBus.emit('one:vocab:captured', {
        word: cleanWord,
        meaning: cleanMeaning || undefined,
        root: rootStr,
        dialect: arabicDialect,
        sourceModule: 'interpreter',
        sourceId: payload.sourceId,
      });

      void createKnowledgeLink({
        sourceType: 'translation',
        sourceId: payload.sourceId || `tr_${Date.now()}`,
        sourceLabel: cleanWord.slice(0, 80),
        targetType: 'vocab',
        targetId: `vocab_${payload.sourceId || Date.now()}`,
        targetLabel: (cleanMeaning || cleanWord).slice(0, 80),
        relation: 'translated_from',
      });

      // Persist to backend Interpreter vocab endpoint (writes to Language Center FSRS deck)
      sovereignInterpreterFetch('/api/interpreter/save-vocab', {
        method: 'POST',
        body: JSON.stringify({
          term: cleanWord,
          word: cleanWord,
          language: detectedLang,
          translation: cleanMeaning || undefined,
          context: (payload.context || cleanMeaning || cleanWord).slice(0, 380),
        }),
      }).catch(() => {});

      // Best-effort sync to Language Center vocabulary FSRS route directly
      const supportedIntelLangs = new Set(['ar', 'en', 'zh', 'fr', 'es', 'ru', 'ja', 'ko', 'de']);
      if (supportedIntelLangs.has(detectedLang)) {
        sovereignInterpreterFetch('/api/language-intel/vocabulary/save', {
          method: 'POST',
          body: JSON.stringify({
            lang: detectedLang,
            word: cleanWord,
            source: 'interpreter',
            context: (payload.context || '').slice(0, 480) || undefined,
            definition: cleanMeaning || undefined,
          }),
        }).catch(() => {});
      }

      oneToast(copy.vocabSyncedToast);
    },
    [arabicDialect, copy.vocabSyncedToast, sourceLang],
  );

  const handleCaptureVocab = (para: StitchedParagraph) => {
    saveVocabEntry({
      word: (para.sourceText || para.translatedText).slice(0, 80),
      meaning: para.translatedText.slice(0, 160),
      language: para.sourceLanguage || sourceLang,
      context: `${para.sourceText} — ${para.translatedText}`.slice(0, 360),
      sourceId: para.id,
    });
  };

  const handleAddGlossaryTerm = (source: string, target: string, domainTag?: string) => {
    const cleanSource = source.trim();
    const cleanTarget = target.trim();
    if (!cleanSource || !cleanTarget) return;
    setGlossary((prev) => [
      { source: cleanSource, target: cleanTarget, domainTag: domainTag || coreMode },
      ...prev.filter((g) => g.source !== cleanSource),
    ]);
    oneToast(`术语「${cleanSource} → ${cleanTarget}」已生效`);
    sovereignInterpreterFetch<{ ok?: boolean; terms?: UserGlossaryItem[] }>('/api/interpreter/sovereign/glossary', {
      method: 'POST',
      body: JSON.stringify({ source: cleanSource, target: cleanTarget, domainTag: domainTag || coreMode }),
    })
      .then((res) => {
        if (Array.isArray(res?.terms)) setGlossary(res.terms);
      })
      .catch(() => {});
  };

  const handleApplyGlossaryPack = (pack: GlossaryDomainPack) => {
    setGlossary((prev) => {
      const existing = new Set(prev.map((g) => g.source.trim().toLowerCase()));
      const additions = pack.terms.filter((t) => !existing.has(t.source.trim().toLowerCase()));
      return [...additions, ...prev];
    });
    oneToast(
      lang === 'en'
        ? `Loaded ${pack.label.en} glossary pack (${pack.terms.length} terms)`
        : `已加载「${pack.label.zh}」领域术语包（${pack.terms.length} 条）`,
    );
    sovereignInterpreterFetch<{ ok?: boolean; terms?: UserGlossaryItem[] }>('/api/interpreter/sovereign/glossary', {
      method: 'POST',
      body: JSON.stringify({ terms: pack.terms }),
    })
      .then((res) => {
        if (Array.isArray(res?.terms)) setGlossary(res.terms);
      })
      .catch(() => {});
  };

  const handleDeleteGlossaryTerm = (item: UserGlossaryItem) => {
    setGlossary((prev) => prev.filter((g) => (item.id ? g.id !== item.id : g.source !== item.source)));
    if (item.id) {
      sovereignInterpreterFetch(`/api/interpreter/sovereign/glossary/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleExportSrt = useCallback(() => {
    const sourceItems: InterpreterSegment[] =
      stitchedParagraphs.length > 0
        ? stitchedParagraphs
            .filter((p) => p.sourceText || p.translatedText)
            .map((p, idx) => ({
              id: p.id,
              sessionId: sessionId || 'local',
              seq: idx + 1,
              direction: p.direction === 'B' ? 'B' : 'A',
              speakerId: p.speakerId,
              speakerLabel: p.speakerLabel,
              speakerUncertain: false,
              sourceLanguage: p.sourceLanguage,
              targetLanguage: p.targetLanguage,
              sourceText: p.sourceText,
              translatedText: p.translatedText,
              startMs: p.startMs,
              endMs: Math.max(p.endMs, p.startMs + 2400),
              status: 'finalized',
              provider: 'one',
              confidence: null,
              recordingId: null,
              createdAt: new Date().toISOString(),
            }))
        : [];
    if (sourceItems.length === 0) return;
    const srt = buildSrtSubtitles(sourceItems);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerTextDownload(`one-interpreter-${stamp}.srt`, srt, 'application/x-subrip;charset=utf-8');
    oneToast(lang === 'en' ? 'Exported bilingual subtitles (.srt)' : '已导出双语字幕 (.srt)');
  }, [lang, sessionId, stitchedParagraphs]);

  const handleTapFaceToFaceSide = async (side: 'partner' | 'me') => {
    const desiredChannel: 'A' | 'B' = side === 'partner' ? 'A' : 'B';
    if (!bidirectionalEnabled) setBidirectionalEnabled(true);

    if (isRecording && !isPaused && activeChannel === desiredChannel) {
      setActiveChannel('AUTO');
      engineRef.current?.setActiveChannel('AUTO');
      handleTogglePause();
      return;
    }

    setActiveChannel(desiredChannel);
    if (isRecording) {
      if (isPaused) handleTogglePause();
      engineRef.current?.setActiveChannel(desiredChannel);
      return;
    }

    await handleStartSession();
    engineRef.current?.setActiveChannel(desiredChannel);
  };

  const handleSpeakFaceText = useCallback(
    (text: string, langCode: string, channel: 'A' | 'B') => {
      const clean = text.trim();
      if (!clean) return;
      if (ttsQueueRef.current) {
        ttsQueueRef.current.enqueue(
          {
            segmentId: `f2f_${Date.now()}`,
            text: clean,
            language: langCode,
            channel,
            rate: playbackRate,
            volume: 1,
            preferOffline: effectiveOffline,
            earbudStereoSplit,
            outputDeviceId: selectedOutputDeviceId,
          },
          true,
        );
        return;
      }
      speakBrowserFallback(clean, langCode);
    },
    [effectiveOffline, earbudStereoSplit, playbackRate, selectedOutputDeviceId, speakBrowserFallback],
  );

  // Floating Picture-in-Picture Subtitle Window (`documentPictureInPicture`)
  const syncPipWindowContent = useCallback(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed) return;
    const doc = pipWin.document;
    const latestPara = stitchedParagraphs[stitchedParagraphs.length - 1];
    const srcText = (
      livePartial?.sourceText ||
      [latestPara?.sourceText, latestPara?.draftSourceTail].filter(Boolean).join(' ') ||
      ''
    ).trim();
    const tgtText = (
      livePartial?.translatedText ||
      [latestPara?.translatedText, latestPara?.draftTranslatedStable, latestPara?.draftTranslatedTail]
        .filter(Boolean)
        .join('') ||
      ''
    ).trim();
    const activeSrcLang = livePartial?.sourceLanguage || latestPara?.sourceLanguage || sourceLang;
    const activeTgtLang = livePartial?.targetLanguage || latestPara?.targetLanguage || targetLang;
    const latency = firstPartialMs ?? wsRttMs;

    const statusEl = doc.getElementById('one-pip-status');
    const dotEl = doc.getElementById('one-pip-dot');
    const metaEl = doc.getElementById('one-pip-meta');
    const srcEl = doc.getElementById('one-pip-src');
    const tgtEl = doc.getElementById('one-pip-tgt');

    if (statusEl) {
      statusEl.textContent = isRecording
        ? isPaused
          ? copy.pause
          : `${copy.liveBadge} · ${formatMmSs(elapsedSec * 1000)}`
        : copy.title;
    }
    if (dotEl) {
      dotEl.style.background = isRecording && !isPaused ? '#EF5A43' : '#64748B';
    }
    if (metaEl) {
      const stab =
        subtitleStability === 'final'
          ? copy.stabilityFinal
          : subtitleStability === 'stable'
            ? copy.stabilityStable
            : copy.stabilityDraft;
      metaEl.textContent = [
        `${activeSrcLang.toUpperCase()}→${activeTgtLang.toUpperCase()}`,
        latency ? `${latency}ms` : '',
        stab,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    if (srcEl) {
      srcEl.dir = isRtlCode(activeSrcLang) ? 'rtl' : 'ltr';
      srcEl.textContent = srcText;
      srcEl.style.display = srcText ? 'block' : 'none';
    }
    if (tgtEl) {
      tgtEl.dir = isRtlCode(activeTgtLang) ? 'rtl' : 'ltr';
      tgtEl.textContent = tgtText || copy.pipEmptyHint;
      tgtEl.style.opacity = tgtText ? '1' : '0.6';
    }
  }, [
    copy,
    elapsedSec,
    firstPartialMs,
    isPaused,
    isRecording,
    livePartial,
    sourceLang,
    stitchedParagraphs,
    subtitleStability,
    targetLang,
    wsRttMs,
  ]);

  useEffect(() => {
    if (pipActive) syncPipWindowContent();
  }, [pipActive, syncPipWindowContent]);

  const handleTogglePip = async () => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      try {
        pipWindowRef.current.close();
      } catch {}
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    const dpip = typeof window !== 'undefined' ? (window as any).documentPictureInPicture : null;
    if (!dpip || typeof dpip.requestWindow !== 'function') {
      oneToast(copy.pipFallbackToast);
      return;
    }

    try {
      const pipWin: Window = await dpip.requestWindow({ width: 540, height: 210 });
      pipWindowRef.current = pipWin;
      const doc = pipWin.document;
      doc.title = `ONE · ${copy.title}`;
      doc.body.innerHTML = '';
      doc.body.style.margin = '0';
      doc.body.style.padding = '14px 18px';
      doc.body.style.background = 'rgba(11, 13, 18, 0.96)';
      doc.body.style.color = '#F8FAFC';
      doc.body.style.fontFamily =
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans Arabic", system-ui, sans-serif';
      doc.body.style.display = 'flex';
      doc.body.style.flexDirection = 'column';
      doc.body.style.justifyContent = 'space-between';
      doc.body.style.height = '100vh';
      doc.body.style.boxSizing = 'border-box';
      doc.body.style.overflow = 'hidden';

      doc.body.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#94A3B8;margin-bottom:8px;">
          <div style="display:flex;align-items:center;gap:6px;font-weight:600;color:#E2E8F0;">
            <span id="one-pip-dot" style="width:7px;height:7px;border-radius:999px;background:#EF5A43;display:inline-block;"></span>
            <span id="one-pip-status"></span>
          </div>
          <div id="one-pip-meta" style="font-family:ui-monospace,SFMono-Regular,monospace;font-size:10.5px;"></div>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:6px;overflow:hidden;">
          <div id="one-pip-src" style="font-size:13.5px;line-height:1.45;color:#CBD5E1;display:none;overflow:hidden;text-overflow:ellipsis;"></div>
          <div id="one-pip-tgt" style="font-size:21px;font-weight:600;line-height:1.42;color:#FFFFFF;overflow:hidden;"></div>
        </div>
      `;

      pipWin.addEventListener('pagehide', () => {
        if (pipWindowRef.current === pipWin) {
          pipWindowRef.current = null;
        }
        setPipActive(false);
      });
      setPipActive(true);
      window.requestAnimationFrame(() => syncPipWindowContent());
    } catch {
      oneToast(copy.pipFallbackToast);
    }
  };

  const openHistoryDrawer = async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await sovereignInterpreterFetch<{ sessions?: ArchivedSessionSummary[] }>(
        '/api/interpreter/sessions?limit=30',
      );
      setArchivedSessions(Array.isArray(res?.sessions) ? res.sessions : []);
    } catch {
      setArchivedSessions([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadArchivedSession = async (arch: ArchivedSessionSummary) => {
    if (isRecording) await handleStopSession();
    try {
      const res = await sovereignInterpreterFetch<{
        session: ArchivedSessionSummary;
        segments?: Array<any>;
      }>(`/api/interpreter/sessions/${encodeURIComponent(arch.id)}`);
      setSessionId(arch.id);
      setTopicHint(arch.title || '');
      if (arch.mode === 'classroom' || arch.mode === 'meeting') {
        setCoreMode('classroom');
        setClassroomSubMode(arch.mode === 'meeting' ? 'meeting' : 'classroom');
      } else {
        setCoreMode('realtime');
      }
      const loaded: SovereignCaptionItem[] = (res.segments || []).map((s: any) => ({
        id: String(s.id),
        direction: s.direction === 'B' ? 'B' : 'A',
        speakerId: String(s.speakerId || 'spk_a'),
        speakerLabel: String(s.speakerLabel || '主讲人'),
        speakerRole: /学生|参会/.test(String(s.speakerLabel || ''))
          ? 'student'
          : /对方/.test(String(s.speakerLabel || ''))
            ? 'remote'
            : 'teacher',
        sourceLanguage: String(s.sourceLanguage || 'auto'),
        targetLanguage: String(s.targetLanguage || 'zh'),
        sourceText: String(s.sourceText || ''),
        translatedText: String(s.translatedText || ''),
        startMs: Number(s.startMs || 0),
        endMs: Number(s.endMs || 0),
        status: 'finalized',
      }));
      setCognitive(EMPTY_COGNITIVE);
      setCitations([]);
      lastCompiledHashRef.current = '';
      scannedCitationHashesRef.current.clear();
      setSegments(loaded);
      setHistoryOpen(false);
      oneToast(`已载入历史记录（${loaded.length} 段），后台认知引擎正在同步重算`);
    } catch (err: any) {
      oneToast(String(err?.message || '读取历史记录失败'));
    }
  };

  const handleSwapLanguages = () => {
    if (sourceLang === 'auto') {
      setSourceLang(targetLang);
      setTargetLang(targetLang === 'zh' ? 'en' : 'zh');
    } else {
      const prevSrc = sourceLang;
      setSourceLang(targetLang);
      setTargetLang(prevSrc);
    }
  };

  const micScale = isRecording && !isPaused ? 1 + Math.min(0.2, audioLevel * 1.05) : 1;

  // Silent sub-15ms offline ONE-ULI Arabic USIR/Dialect/MSA enrichment for finalized Arabic paragraphs
  useEffect(() => {
    const candidates = finalizedParagraphs.slice(-12);
    for (const para of candidates) {
      const text = (para.sourceText || '').trim();
      if (!text || !/[\u0600-\u06FF]/.test(text)) continue;
      if (analyzedUliSignatureRef.current.get(para.id) === text) continue;
      analyzedUliSignatureRef.current.set(para.id, text);
      void uliApi
        .analyzeArabic({
          text,
          sourceLanguage: para.sourceLanguage || 'auto',
          dialectHint:
            arabicDialect === 'jordanian'
              ? 'ar-JO-urban'
              : arabicDialect === 'levantine'
                ? 'ar-LEV'
                : 'ar-MSA',
        })
        .then((res) => {
          setUliAnalysisByParaId((prev) => ({ ...prev, [para.id]: res }));
        })
        .catch(() => {});
    }
  }, [finalizedParagraphs, arabicDialect]);

  const handleInspectParagraphUli = useCallback(
    async (para: StitchedParagraph) => {
      setInspectedParaId(para.id);
      setCognitiveTab('uli');
      setCognitiveOpen(true);
      const text = (para.sourceText || '').trim();
      if (text && !uliAnalysisByParaId[para.id]) {
        try {
          const res = await uliApi.analyzeArabic({ text, sourceLanguage: para.sourceLanguage || 'auto' });
          setUliAnalysisByParaId((prev) => ({ ...prev, [para.id]: res }));
        } catch {}
      }
    },
    [uliAnalysisByParaId],
  );

  const inspectedPara = useMemo(() => {
    if (inspectedParaId) {
      const hit = finalizedParagraphs.find((p) => p.id === inspectedParaId);
      if (hit) return hit;
    }
    return finalizedParagraphs[finalizedParagraphs.length - 1] || null;
  }, [inspectedParaId, finalizedParagraphs]);

  const inspectedUliAnalysis = inspectedPara ? uliAnalysisByParaId[inspectedPara.id] || null : null;
  const drawerBadgeCount = cognitive.sections.length + citations.length;

  // Sync live status & callbacks with persistent Calligraphic Ink Fish dock
  const startSessionRef = useRef(handleStartSession);
  startSessionRef.current = handleStartSession;
  const togglePauseRef = useRef(handleTogglePause);
  togglePauseRef.current = handleTogglePause;
  const submitQuickTextRef = useRef(submitQuickText);
  submitQuickTextRef.current = submitQuickText;

  useEffect(() => {
    if (!isActive) return;
    atelierInkBus.setState({
      isLive: Boolean(isRecording && !isPaused),
      trRunning: Boolean(isRecording),
      trMicActive: Boolean(isRecording && !isPaused),
      pillLabelOverride:
        engineStatus === 'connecting'
          ? '唤醒同传引擎…'
          : isRecording
            ? `停止同传 · ${formatMmSs(elapsedSec * 1000)}`
            : undefined,
    });
  }, [isActive, isRecording, isPaused, engineStatus, elapsedSec]);

  useEffect(() => {
    if (!isActive) return;
    return atelierInkBus.registerCallbacks({
      onTrToggleStream: () => {
        void startSessionRef.current();
      },
      onTrToggleMic: () => {
        if (isRecording) {
          togglePauseRef.current();
        } else {
          void startSessionRef.current();
        }
      },
      onTrTextSubmit: (text) => {
        const clean = text.trim();
        if (!clean) return;
        // Natural-language intent execution for hidden interpreter controls
        if (clean.length <= 28) {
          if (/^(打开|切换|进入)?(双栏对照|双栏模式)/.test(clean)) {
            setUliOpen(false);
            setFaceToFaceMode(false);
            setCoreMode('realtime');
            setSimpleMode(false);
            oneToast('已切换至双栏对照视图');
            return;
          }
          if (/^(打开|切换|进入)?(面对面|分屏|180)/.test(clean)) {
            setUliOpen(false);
            setSimpleMode(false);
            setFaceToFaceMode(true);
            setBidirectionalEnabled(true);
            oneToast('已切换至面对面 180° 双向分屏模式');
            return;
          }
          if (/^(打开|切换|进入)?(课堂|会议|课堂会议)/.test(clean)) {
            setUliOpen(false);
            setFaceToFaceMode(false);
            setCoreMode('classroom');
            setSimpleMode(false);
            oneToast('已切换至课堂会议模式');
            return;
          }
          if (/^(打开|切换|进入)?(语言实验室|ULI|实验室)/i.test(clean)) {
            setUliOpen(true);
            oneToast('已打开语言实验室');
            return;
          }
          if (/^(打开|进入)?(沉浸|全屏|深空黑)/.test(clean)) {
            setImmersiveOpen(true);
            return;
          }
          if (/^(切换|改为)?(大字字幕|简洁字幕|极简模式)/.test(clean)) {
            setUliOpen(false);
            setFaceToFaceMode(false);
            setCoreMode('realtime');
            setSimpleMode(true);
            oneToast('已回到极简大字字幕');
            return;
          }
          if (/^(切换|改为)?(中阿|中文.*阿|中.*阿)/.test(clean)) {
            setSourceLang('zh');
            setTargetLang('ar');
            oneToast('已切换为 中 → 阿');
            return;
          }
          if (/^(切换|改为)?(阿中|阿.*中)/.test(clean)) {
            setSourceLang('ar');
            setTargetLang('zh');
            oneToast('已切换为 阿 → 中');
            return;
          }
          if (/^(切换|改为)?(中英|中.*英)/.test(clean)) {
            setSourceLang('zh');
            setTargetLang('en');
            oneToast('已切换为 中 → 英');
            return;
          }
          if (/^(切换|改为)?(英中|英.*中)/.test(clean)) {
            setSourceLang('en');
            setTargetLang('zh');
            oneToast('已切换为 英 → 中');
            return;
          }
          if (/^(打开|开启)?耳机模式/.test(clean)) {
            setEarbudMode(true);
            setAutoSpeak(true);
            oneToast('已开启耳机全双工同传模式');
            return;
          }
          if (/^(关闭|静音)朗读/.test(clean)) {
            setAutoSpeak(false);
            oneToast('已关闭自动朗读');
            return;
          }
          if (/^(打开|开启)朗读/.test(clean)) {
            setAutoSpeak(true);
            oneToast('已开启自动朗读');
            return;
          }
          if (/^(打开|查看)历史/.test(clean)) {
            openHistoryDrawer();
            return;
          }
          if (/^(清空|清除)(字幕|记录)?$/.test(clean)) {
            handleClearTranscript();
            oneToast('已清空字幕');
            return;
          }
        }
        atelierInkBus.launchInkToElement(latestParaElRef.current, 14);
        void submitQuickTextRef.current(clean);
      },
    });
  }, [isActive, isRecording]);

  // Launch charcoal Bezier ink filaments whenever new translated text condenses (only while active)
  const latestTranslatedSig = stitchedParagraphs[stitchedParagraphs.length - 1]?.translatedText || '';
  useEffect(() => {
    if (!isActive || !latestTranslatedSig) return;
    atelierInkBus.launchInkToElement(latestParaElRef.current, 10);
  }, [isActive, stitchedParagraphs.length, latestTranslatedSig]);

  // Emit global live-caption state so switching to Library / AI Center / Language Center shows the Floating Bilingual Bar
  useEffect(() => {
    const latestPara = stitchedParagraphs[stitchedParagraphs.length - 1];
    const sourceText = (
      livePartial?.sourceText ||
      [latestPara?.sourceText, latestPara?.draftSourceTail].filter(Boolean).join(' ') ||
      ''
    ).trim();
    const translatedText = (
      livePartial?.translatedText ||
      [latestPara?.translatedText, latestPara?.draftTranslatedStable, latestPara?.draftTranslatedTail]
        .filter(Boolean)
        .join('') ||
      ''
    ).trim();
    const active = isRecording || Boolean(livePartial?.translatedText || stitchedParagraphs.length);
    const stability: 'draft' | 'stable' | 'final' = livePartial ? subtitleStability : 'final';

    oneCoreBus.emit('one:interpreter:live-caption', {
      active,
      isRecording,
      sourceText,
      translatedText,
      sourceLang: livePartial?.sourceLanguage || latestPara?.sourceLanguage || sourceLang,
      targetLang: livePartial?.targetLanguage || latestPara?.targetLanguage || targetLang,
      latencyMs: firstPartialMs ?? wsRttMs ?? null,
      stability,
    });
  }, [
    isRecording,
    livePartial,
    stitchedParagraphs,
    sourceLang,
    targetLang,
    firstPartialMs,
    wsRttMs,
    subtitleStability,
  ]);

  // Clear global live-caption on unmount
  useEffect(() => {
    return () => {
      oneCoreBus.emit('one:interpreter:live-caption', {
        active: false,
        isRecording: false,
        sourceText: '',
        translatedText: '',
        sourceLang: 'auto',
        targetLang: 'zh',
        latencyMs: null,
        stability: 'final',
      });
    };
  }, []);

  // Guarded Studio Keyboard Shortcuts (ONLY when isActive and user is NOT typing in an input/textarea)
  const swapLangsRef = useRef(handleSwapLanguages);
  swapLangsRef.current = handleSwapLanguages;
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setGlossaryOpen(false);
        setMoreMenuOpen(false);
        setSettingsOpen(false);
        setHistoryOpen(false);
        setTextOpen(false);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (isRecording) {
          togglePauseRef.current();
        } else {
          void startSessionRef.current();
        }
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'm') {
        e.preventDefault();
        setAutoSpeak((v) => {
          const next = !v;
          oneToast(next ? copy.unmuteTts : copy.muteTts);
          return next;
        });
      } else if (lower === 's') {
        e.preventDefault();
        swapLangsRef.current();
        oneToast(copy.swapLanguages);
      } else if (lower === 'f') {
        e.preventDefault();
        setImmersiveOpen((v) => !v);
      } else if (lower === 'k') {
        e.preventDefault();
        setTextOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, isRecording, copy.muteTts, copy.unmuteTts, copy.swapLanguages]);

  // Listen to platform-wide AI Center voice/agent commands (`one-interpreter-command`)
  const aiCommandStartRef = useRef<() => Promise<void>>(async () => {});
  aiCommandStartRef.current = handleStartSession;
  useEffect(() => {
    const onCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        mode?: 'realtime' | 'classroom';
        sourceLang?: string;
        targetLang?: string;
        bidirectional?: boolean;
        earbudMode?: boolean;
        earbudStereoSplit?: boolean;
        offlineMode?: boolean;
        autoStart?: boolean;
      }>)?.detail;
      if (!detail) return;
      if (detail.mode === 'classroom') {
        setCoreMode('classroom');
        setSimpleMode(false);
      } else if (detail.mode === 'realtime') {
        setCoreMode('realtime');
      }
      if (detail.sourceLang) setSourceLang(detail.sourceLang);
      if (detail.targetLang) setTargetLang(detail.targetLang);
      if (typeof detail.bidirectional === 'boolean') setBidirectionalEnabled(detail.bidirectional);
      if (typeof detail.earbudMode === 'boolean') {
        setEarbudMode(detail.earbudMode);
        if (detail.earbudMode) setAutoSpeak(true);
      }
      if (typeof detail.earbudStereoSplit === 'boolean') {
        setEarbudStereoSplit(detail.earbudStereoSplit);
        if (detail.earbudStereoSplit) {
          setEarbudMode(true);
          setAutoSpeak(true);
        }
      }
      if (typeof detail.offlineMode === 'boolean') setForceOffline(detail.offlineMode);
      if (detail.autoStart && !engineRef.current) {
        window.setTimeout(() => {
          void aiCommandStartRef.current();
        }, 220);
      }
    };
    window.addEventListener('one-interpreter-command', onCommand);
    return () => window.removeEventListener('one-interpreter-command', onCommand);
  }, []);

  // Coordinate microphone cleanly with always-on J.A.R.V.I.S. wake-word sentinel so they never contend for mic access
  useEffect(() => {
    const micActive = engineStatus === 'connecting' || engineStatus === 'live' || engineStatus === 'reconnecting';
    window.dispatchEvent(new CustomEvent('one-mic-busy', { detail: { busy: micActive } }));
    return () => {
      if (micActive) {
        window.dispatchEvent(new CustomEvent('one-mic-busy', { detail: { busy: false } }));
      }
    };
  }, [engineStatus]);

  const handleClearTranscript = () => {
    ttsQueueRef.current?.cancelAll();
    setSegments([]);
    setLivePartial(null);
    setPendingSyncIds([]);
    setRecoveredLocalCount(0);
    void clearLocalSessionSnapshot();
  };

  const ATELIER_LANG_PRESETS: { id: string; src: string; tgt: string; label: string }[] = [
    { id: 'auto-zh', src: 'auto', tgt: 'zh', label: '自动 → 中' },
    { id: 'ar-zh', src: 'ar', tgt: 'zh', label: '阿 → 中' },
    { id: 'zh-ar', src: 'zh', tgt: 'ar', label: '中 → 阿' },
    { id: 'en-zh', src: 'en', tgt: 'zh', label: '英 → 中' },
    { id: 'zh-en', src: 'zh', tgt: 'en', label: '中 → 英' },
  ];

  const buildExportTurns = useCallback(() => {
    return stitchedParagraphs
      .filter((para) => para.sourceText || para.translatedText)
      .map((para) => {
        const srcLangObj = GLOBAL_LANGUAGES.find((l) => l.code === para.sourceLanguage);
        const tgtLangObj = TARGET_LANGUAGES.find((l) => l.code === para.targetLanguage);
        const arText = [
          /[\u0600-\u06FF]/.test(para.translatedText) ? para.translatedText : '',
          /[\u0600-\u06FF]/.test(para.sourceText) ? para.sourceText : '',
        ]
          .filter(Boolean)
          .join(' ');
        const tsMs = Date.now() - Math.max(0, elapsedSec * 1000 - para.startMs);
        return {
          speaker: (para.speakerRole === 'self' || para.speakerRole === 'teacher' || para.speakerRole === 'host'
            ? 'A'
            : 'B') as 'A' | 'B',
          sourceText: para.sourceText,
          translatedText: para.translatedText,
          sourceLabel: srcLangObj?.zh || para.sourceLanguage,
          targetLabel: tgtLangObj?.zh || para.targetLanguage,
          createdAt: new Date(tsMs).toISOString(),
          rootNotes: arText ? extractArabicRoots(arText, 4) : undefined,
        };
      })
      .reverse();
  }, [elapsedSec, stitchedParagraphs]);

  const telemetryLatencyMs = firstPartialMs ?? wsRttMs;
  const stabilityLabel =
    subtitleStability === 'final'
      ? copy.stabilityFinal
      : subtitleStability === 'stable'
        ? copy.stabilityStable
        : copy.stabilityDraft;
  const telemetryDialectLabel =
    detectedEngineDialect ||
    (sourceLang === 'ar' || targetLang === 'ar' ? formatDialectLabelZh(arabicDialect) : '');

  const isStatusAlert = Boolean(
    statusMessage && /失败|权限|拒绝|无法|错误|error|denied|failed|未检测/i.test(statusMessage),
  );

  const renderTelemetryHudPill = () => {
    if (!isRecording && firstPartialMs === null && wsRttMs === null) return null;
    const isLivePulse = Boolean(acousticTelemetry?.speechActive || (isRecording && !isPaused));
    return (
      <div
        className="hidden md:inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] px-2.5 py-1 text-[11px] text-[var(--ink-stone)] shrink-0"
        title={copy.shortcutsHint}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
            isLivePulse
              ? 'bg-[var(--accent-vermilion)] animate-pulse'
              : 'bg-[var(--accent-brass)]'
          }`}
        />
        <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-primary)]">
          {audioSource === 'system' ? (
            <Monitor className="w-3 h-3 text-[var(--accent-brass)]" />
          ) : (
            <Mic className="w-3 h-3 text-[var(--ink-stone)]" />
          )}
          <span>{audioSource === 'system' ? copy.systemAudioSource : copy.micSource}</span>
        </span>
        <span aria-hidden="true" className="opacity-35">·</span>
        <span className="atelier-mono text-[10.5px] tabular-nums text-[var(--ink-stone)]">
          {telemetryLatencyMs !== null
            ? `${firstPartialMs !== null ? copy.firstPartialLabel : copy.rttLabel} ${telemetryLatencyMs}ms`
            : effectiveOffline
              ? '0ms'
              : 'LIVE'}
        </span>
        <span aria-hidden="true" className="opacity-35">·</span>
        <span
          className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium ${
            subtitleStability === 'final' || subtitleStability === 'stable'
              ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
              : 'border border-[var(--hairline-strong)] text-[var(--ink-stone)]'
          }`}
        >
          {stabilityLabel}
        </span>
        {telemetryDialectLabel && (
          <>
            <span aria-hidden="true" className="opacity-35">·</span>
            <span className="max-w-[96px] truncate text-[var(--ink-stone)]">{telemetryDialectLabel}</span>
          </>
        )}
        {engineHealth && engineHealth.droppedFrames > 0 && (
          <span
            className="px-1.5 rounded-[4px] bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)] font-mono text-[10px]"
            title={engineHealth.message}
          >
            -{engineHealth.droppedFrames}f
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="h-full w-full flex flex-col overflow-hidden select-none bg-transparent text-[var(--ink-primary)] transition-colors duration-200 relative">
      {/* Single Serene 52px Top Bar */}
      {!uliOpen && (simpleMode || faceToFaceMode) ? (
        <header className="grid h-[52px] shrink-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)_minmax(0,auto)] items-center gap-2 border-b border-[var(--hairline)] bg-[var(--bg-paper)]/92 backdrop-blur-md px-4 sm:px-6 pt-[var(--one-safe-top)] z-20">
          {/* Left: Back + Title + Live Telemetry HUD (active only) */}
          <div className="flex items-center gap-2.5 min-w-0 justify-self-start">
            {onNavigateHome && (
              <button
                type="button"
                onClick={onNavigateHome}
                aria-label="返回主页"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 stroke-[1.55]" />
              </button>
            )}
            <span className="atelier-serif-zh text-[15px] font-normal tracking-[0.06em] text-[var(--ink-primary)] whitespace-nowrap">
              {copy.title}
            </span>
            {isRecording && !isPaused && <span className="atelier-vermilion-dot is-active" />}
            {renderTelemetryHudPill()}
          </div>

          {/* Center: Refined Language Pair Selector */}
          <div className="flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 justify-self-center">
            {/* Mobile (<sm): compact zero-overflow direction trigger */}
            <button
              type="button"
              onClick={() => setMoreMenuOpen(true)}
              className="sm:hidden inline-flex h-8 max-w-[168px] items-center gap-1.5 rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 text-[12px] text-[var(--ink-primary)] cursor-pointer"
              aria-label={copy.swapLanguages}
            >
              <span className="truncate">
                {sourceLang === 'auto'
                  ? 'Auto'
                  : (GLOBAL_LANGUAGES.find((l) => l.code === sourceLang)?.zh || sourceLang).replace(/（.*?）/g, '')}
              </span>
              <ArrowLeftRight className="w-3 h-3 shrink-0 text-[var(--accent-brass)]" />
              <span className="truncate">
                {(TARGET_LANGUAGES.find((l) => l.code === targetLang)?.zh || targetLang).replace(/（.*?）/g, '')}
              </span>
            </button>

            {/* Tablet & Desktop (sm+): direct inline language selectors */}
            <div className="hidden sm:flex items-center gap-1 min-w-0 rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/80 px-1.5 py-0.5">
              <select
                aria-label="源语言"
                value={sourceLang}
                onChange={(e) => setSourceLang(e.target.value)}
                className="max-w-[168px] truncate rounded-[5px] bg-transparent px-2 py-1 !text-[12.5px] text-[var(--ink-primary)] hover:bg-[var(--bg-console)] outline-none cursor-pointer transition-colors"
              >
                {GLOBAL_LANGUAGES.map((l) => (
                  <option
                    key={l.code}
                    value={l.code}
                    className="bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                  >
                    {lang === 'en' ? l.en : lang === 'ar' ? l.native : l.zh}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleSwapLanguages}
                aria-label={copy.swapLanguages}
                title={`${copy.swapLanguages} (S)`}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-[var(--ink-archive)] hover:bg-[var(--bg-console)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 stroke-[1.5]" />
              </button>
              <select
                aria-label="目标输出语言"
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                className="max-w-[155px] truncate rounded-[5px] bg-transparent px-2 py-1 !text-[12.5px] text-[var(--ink-primary)] hover:bg-[var(--bg-console)] outline-none cursor-pointer transition-colors"
              >
                {TARGET_LANGUAGES.map((l) => (
                  <option
                    key={l.code}
                    value={l.code}
                    className="bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                  >
                    {lang === 'en' ? l.en : lang === 'ar' ? l.native : l.zh}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Right: Instant Turbo Toggle + Clean Audio Output + More Icon */}
          <div className="flex items-center gap-1.5 shrink-0 justify-self-end">
            <button
              type="button"
              onClick={() => setInstantTurbo((v) => !v)}
              title={instantTurbo ? '瞬译极速已开启：说完立即 0ms 触发翻译与朗读' : '点击开启瞬译极速模式'}
              className={`hidden sm:inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                instantTurbo
                  ? 'border-[var(--accent-brass)]/55 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                  : 'border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/70 text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span>{instantTurbo ? (lang === 'en' ? 'Turbo' : '瞬译极速') : (lang === 'en' ? 'Balanced' : '均衡')}</span>
            </button>
            {effectiveOffline && (
              <span
                title={copy.offlineReady}
                className="inline-flex h-8 w-8 items-center justify-center text-[var(--accent-brass)]"
              >
                <WifiOff className="w-3.5 h-3.5 stroke-[1.6]" />
              </span>
            )}
            <button
              type="button"
              onClick={() => setAutoSpeak((v) => !v)}
              title={`${autoSpeak ? copy.muteTts : copy.unmuteTts} (M)`}
              aria-label={autoSpeak ? copy.muteTts : copy.unmuteTts}
              className={`flex h-8 w-8 items-center justify-center rounded-[6px] transition-colors cursor-pointer ${
                autoSpeak
                  ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                  : 'text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {autoSpeak ? <Volume2 className="w-4 h-4 stroke-[1.55]" /> : <VolumeX className="w-4 h-4 stroke-[1.55]" />}
            </button>
            <button
              type="button"
              onClick={() => setMoreMenuOpen(true)}
              title={copy.moreSettings}
              aria-label={copy.moreSettings}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4 stroke-[1.55]" />
            </button>
          </div>
        </header>
      ) : (
      <header className="h-[52px] px-3 sm:px-6 border-b border-[var(--hairline)] bg-[var(--bg-paper)]/92 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-4 shrink-0 z-20">
        {/* Left: Back + Brand + Live Telemetry HUD */}
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              className="h-8 w-8 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="flex items-center gap-2 min-w-0">
            <span className="atelier-serif-zh text-[15px] font-normal tracking-[0.05em] text-[var(--ink-primary)] whitespace-nowrap">
              {copy.title}
            </span>
            {renderTelemetryHudPill()}
          </div>
        </div>

        {/* Center: Hairline Mode Switcher */}
        <nav
          aria-label="核心工作模式"
          className="flex items-center gap-0.5 p-0.5 rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] max-w-full overflow-x-auto shrink min-w-0"
        >
          {MODE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = !uliOpen && !faceToFaceMode && coreMode === item.id;
            const modeLabel = item.id === 'classroom' ? copy.modeClassroom : copy.modeDual;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setUliOpen(false);
                  setFaceToFaceMode(false);
                  void handleSwitchMode(item.id);
                }}
                className={`h-7 px-3 sm:px-3.5 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-semibold'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{modeLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setUliOpen(true)}
            className={`h-7 px-3 sm:px-3.5 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              uliOpen
                ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-semibold'
                : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>{copy.modeUli}</span>
          </button>
        </nav>

        {/* Right: Minimal Quiet Utilities */}
        <div className="flex items-center gap-1 shrink-0">
          {!uliOpen && (
            <>
              <button
                type="button"
                onClick={() => setDualLayout((l) => (l === 'side_by_side' ? 'stacked_arabic' : 'side_by_side'))}
                title={dualLayout === 'side_by_side' ? '切换上下阿语优化排版' : '切换左右对照排版'}
                aria-label="切换排版"
                className="h-8 w-8 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                {dualLayout === 'side_by_side' ? (
                  <Columns2 className="w-4 h-4" />
                ) : (
                  <Rows2 className="w-4 h-4 text-[var(--accent-brass)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setCognitiveOpen((v) => !v)}
                title={copy.cognitiveNotes}
                aria-label={copy.cognitiveNotes}
                className={`h-8 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  cognitiveOpen
                    ? 'border-[var(--accent-brass)]/40 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-console)]'
                }`}
              >
                {cognitiveOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">{copy.cognitiveNotes}</span>
                {drawerBadgeCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-[4px] text-[10px] font-mono bg-[var(--accent-brass)] text-[var(--i2-on-brand)]">
                    {drawerBadgeCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setImmersiveOpen(true)}
                title={`${copy.modeImmersive} (F)`}
                aria-label={copy.modeImmersive}
                className="h-8 w-8 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={openHistoryDrawer}
            aria-label="历史归档"
            title="历史归档"
            className="h-8 w-8 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <History className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setUliOpen(false);
              setFaceToFaceMode(false);
              setSimpleMode(true);
            }}
            title={copy.modeSimple}
            className="h-8 px-2.5 rounded-[6px] border border-[var(--hairline-strong)] text-xs font-medium text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] transition-colors whitespace-nowrap cursor-pointer"
          >
            {copy.modeSimple}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={copy.moreSettings}
            title={copy.moreSettings}
            className="h-8 w-8 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>
      )}

      {/* Main Content Area: Minimal Stage / Face-to-Face 180° / Dual-Track Classroom / ONE-ULI Studio */}
      {uliOpen ? (
        <OneUliStudio
          sessionId={sessionId}
          latestTranscriptText={
            livePartial?.sourceText ||
            finalizedParagraphs[finalizedParagraphs.length - 1]?.sourceText ||
            ''
          }
          glossary={glossary}
          onAddGlossaryTerm={handleAddGlossaryTerm}
        />
      ) : (
        <div className="flex-1 min-h-0 flex overflow-hidden relative">
          {faceToFaceMode ? (
            <FaceToFaceStage
              lang={lang}
              paragraphs={stitchedParagraphs}
              sourceLang={sourceLang}
              targetLang={targetLang}
              partnerLang={effectivePartnerLang}
              isRecording={isRecording}
              isPaused={isPaused}
              activeChannel={activeChannel}
              audioLevel={audioLevel}
              statusMessage={statusMessage}
              onTapSpeakSide={(side) => void handleTapFaceToFaceSide(side)}
              onSwapLanguages={handleSwapLanguages}
              onSpeakText={handleSpeakFaceText}
            />
          ) : simpleMode ? (
            <MinimalCenteredSubtitleStage
              lang={lang}
              paragraphs={stitchedParagraphs}
              sourceLangLabel={GLOBAL_LANGUAGES.find((l) => l.code === sourceLang)?.zh || sourceLang}
              targetLangLabel={TARGET_LANGUAGES.find((l) => l.code === targetLang)?.zh || targetLang}
              isRecording={isRecording}
              bidirectionalEnabled={coreMode === 'realtime' && bidirectionalEnabled}
              earbudMode={earbudMode || detectedOutputMode === 'headphones'}
              offlineMode={effectiveOffline}
              showSource={showSource}
              latestParaRef={latestParaElRef}
              statusMessage={statusMessage}
              audioLevel={audioLevel}
              onSpeakParagraph={handleSpeakParagraph}
              onCaptureVocab={handleCaptureVocab}
              onSaveWord={saveVocabEntry}
              onSpeakWord={speakBrowserFallback}
              onOpenQuickText={() => setTextOpen(true)}
              onStartRecording={() => void handleStartSession()}
              onSelectQuickMode={(targetMode) => {
                setUliOpen(false);
                if (targetMode === 'dual') {
                  setFaceToFaceMode(false);
                  setSimpleMode(false);
                  setCoreMode('classroom');
                } else if (targetMode === 'face') {
                  setSimpleMode(false);
                  setFaceToFaceMode(true);
                  setBidirectionalEnabled(true);
                } else {
                  setFaceToFaceMode(false);
                  setCoreMode('realtime');
                  setSimpleMode(true);
                  void handleStartSession();
                }
              }}
              onBookmarkParagraph={handleBookmarkParagraph}
              onInspectParagraphUli={(para) => {
                setSimpleMode(false);
                setFaceToFaceMode(false);
                void handleInspectParagraphUli(para);
              }}
            />
          ) : (
          <ContinuousDualTrackStage
            lang={lang}
            coreMode={coreMode}
            classroomSubMode={classroomSubMode}
            onChangeClassroomSubMode={setClassroomSubMode}
            topicHint={topicHint}
            onChangeTopicHint={setTopicHint}
            activeSpeakerRole={activeSpeakerRole}
            onSelectActiveRole={setActiveSpeakerRole}
            paragraphs={stitchedParagraphs}
            layout={dualLayout}
            sourceLang={sourceLang}
            targetLang={targetLang}
            onChangeSourceLang={setSourceLang}
            onChangeTargetLang={setTargetLang}
            onSwapLanguages={handleSwapLanguages}
            arabicDialect={
              arabicDialect === 'jordanian' || arabicDialect === 'levantine' || arabicDialect === 'msa'
                ? arabicDialect
                : 'msa'
            }
            onChangeArabicDialect={setArabicDialect}
            showMsaParallel={showMsaParallel}
            onToggleMsaParallel={() => setShowMsaParallel((v) => !v)}
            uliAnalysisByParaId={uliAnalysisByParaId}
            onInspectParagraphUli={(para) => void handleInspectParagraphUli(para)}
            onQuickTranslateText={submitQuickText}
            onStartRecording={() => void handleStartSession()}
            textBusy={textBusy}
            audioLevel={audioLevel}
            citations={citations}
            highlightedParagraphId={highlightedParagraphId}
            statusMessage={statusMessage}
            isRecording={isRecording}
            onSelectCitation={handleSelectCitation}
            onSpeakParagraph={handleSpeakParagraph}
            onCaptureVocab={handleCaptureVocab}
            onSaveWord={saveVocabEntry}
            onSpeakWord={speakBrowserFallback}
            onBookmarkParagraph={handleBookmarkParagraph}
            onToggleParagraphRole={coreMode === 'classroom' ? handleToggleParagraphRole : undefined}
          />
          )}

          {/* On-Demand Right Drawer (Docked cleanly on LG desktop, slide-over backdrop on smaller screens) */}
          {cognitiveOpen && (
            <div className="fixed inset-0 z-30 lg:static lg:inset-auto flex justify-end bg-black/25 lg:bg-transparent">
              <div
                className="flex-1 lg:hidden"
                onClick={() => setCognitiveOpen(false)}
              />
              <CognitiveWorkspacePanel
                activeTab={cognitiveTab}
                onChangeTab={setCognitiveTab}
                coreMode={coreMode}
                cognitive={cognitive}
                compilingCognitive={compilingCognitive}
                citations={citations}
                verifyingCitations={verifyingCitations}
                activeCitationId={activeCitationId}
                paragraphs={finalizedParagraphs}
                glossary={glossary}
                targetLanguage={targetLang}
                onJumpToParagraph={handleJumpToParagraph}
                onRefreshCognitive={() => void runCognitiveCompile(finalizedParagraphs, true)}
                onScanCitationsNow={() => {
                  const latest = finalizedParagraphs[finalizedParagraphs.length - 1];
                  if (latest) void verifyParagraphCitationsNow(latest, true);
                }}
                onAddGlossaryTerm={handleAddGlossaryTerm}
                onOpenPdfStudio={() => setDossierOpen(true)}
                inspectedUliAnalysis={inspectedUliAnalysis}
                inspectedSourceText={inspectedPara?.sourceText}
                onOpenFullUliStudio={() => {
                  setCognitiveOpen(false);
                  setUliOpen(true);
                }}
                onClose={() => setCognitiveOpen(false)}
              />
            </div>
          )}
        </div>
      )}

      {/* Always-Visible Noir Obsidian Precision Console + Quick Text Drawer + Error Banner */}
      {(!uliOpen || isRecording) && (
        <div className="pointer-events-none px-3 sm:px-6 pb-3 sm:pb-5 pt-1 shrink-0 z-20">
          <div className="max-w-5xl mx-auto space-y-2 pointer-events-auto">
            {/* Persistent Error / Fallback Status Banner */}
            {statusMessage && isStatusAlert && (
              <div className="mx-auto max-w-2xl rounded-[10px] border border-[var(--accent-vermilion)]/40 bg-[var(--bg-elevated)]/95 backdrop-blur-md px-3.5 py-2 shadow-[0_12px_32px_rgba(0,0,0,0.35)] flex items-center justify-between gap-2 text-[12px] text-[var(--accent-vermilion)]">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="truncate">{statusMessage}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!textOpen && (
                    <button
                      type="button"
                      onClick={() => setTextOpen(true)}
                      className="px-2.5 py-1 rounded-[6px] bg-[var(--accent-vermilion)] text-[#F8F3EC] text-[11px] font-medium cursor-pointer"
                    >
                      {copy.fallbackTextPrompt}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStatusMessage('')}
                    aria-label={copy.dismiss}
                    className="h-6 w-6 rounded-[5px] inline-flex items-center justify-center hover:bg-[var(--bg-console)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Quick Text-Translate Drawer */}
            {textOpen && !uliOpen && (
              <form
                onSubmit={handleTranslateText}
                className="mx-auto max-w-2xl rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/96 backdrop-blur-xl shadow-[0_18px_46px_rgba(0,0,0,0.42)] p-1.5 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder={copy.quickTextPlaceholder}
                  autoFocus
                  className="flex-1 min-w-0 bg-transparent px-3.5 py-2 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] outline-none"
                />
                <button
                  type="submit"
                  disabled={textBusy || !textDraft.trim()}
                  className="min-h-[36px] px-4 rounded-[8px] bg-[var(--accent-brass)] hover:opacity-92 text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0 cursor-pointer transition-opacity"
                >
                  {textBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>{copy.quickTranslateBtn}</span>
                </button>
              </form>
            )}

            {/* Sculpted Noir Obsidian Precision Console */}
            <footer className="one-quantum-beam one-quantum-console relative mx-auto w-fit max-w-full rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/95 backdrop-blur-xl px-3 py-2 shadow-[0_20px_54px_rgba(0,0,0,0.42)] flex flex-wrap sm:flex-nowrap items-center justify-center gap-2">
              {/* 1. Primary Tactile Imperial Vermilion Record Trigger + Pause */}
              <div className="flex items-center gap-1.5 shrink-0">
                {isRecording && (
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    title={isPaused ? copy.resume : copy.pause}
                    aria-label={isPaused ? copy.resume : copy.pause}
                    className="h-9 w-9 rounded-[8px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--accent-brass)] inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  </button>
                )}

                <div className="relative flex items-center justify-center">
                  {isRecording && !isPaused && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-[8px] bg-[var(--accent-vermilion)]/22 transition-transform duration-150 pointer-events-none"
                      style={{ transform: `scale(${micScale})` }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void handleStartSession()}
                    title={`${isRecording ? copy.stop : copy.startInterpret} (Space)`}
                    aria-label={isRecording ? copy.stop : copy.startInterpret}
                    className={`relative h-9 px-4 rounded-[8px] text-[12.5px] font-medium tracking-[0.02em] inline-flex items-center gap-1.5 transition-all active:scale-[0.98] whitespace-nowrap cursor-pointer ${
                      isRecording
                        ? 'bg-[var(--bg-console)] border border-[var(--accent-vermilion)]/60 text-[var(--accent-vermilion)]'
                        : 'bg-[var(--accent-vermilion)] hover:opacity-92 text-[#F8F3EC]'
                    }`}
                  >
                    {engineStatus === 'connecting' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isRecording ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : audioSource === 'system' ? (
                      <Monitor className="w-3.5 h-3.5" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" />
                    )}
                    <span className={isRecording ? 'atelier-mono text-[11.5px] tabular-nums' : undefined}>
                      {engineStatus === 'connecting'
                        ? copy.connecting
                        : isRecording
                          ? `${copy.stop} · ${formatMmSs(elapsedSec * 1000)}`
                          : coreMode === 'classroom' && !simpleMode && !faceToFaceMode
                            ? copy.startClassroom
                            : copy.startInterpret}
                    </span>
                  </button>
                </div>
              </div>

              {/* 2. Compact Single-Button Audio Source Toggle (Mic / System Audio) */}
              <button
                type="button"
                onClick={() => void handleSwitchAudioSource(audioSource === 'mic' ? 'system' : 'mic')}
                title={
                  audioSource === 'mic'
                    ? `${copy.micSource} · 点击切换至${copy.systemAudioSource}`
                    : `${copy.systemAudioSource} · 点击切换至${copy.micSource}`
                }
                aria-label={audioSource === 'mic' ? copy.micSource : copy.systemAudioSource}
                className={`h-8 px-2.5 rounded-[7px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  audioSource === 'system'
                    ? 'border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/35'
                }`}
              >
                {audioSource === 'system' ? <Monitor className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{audioSource === 'system' ? copy.systemAudioSource : copy.micSource}</span>
              </button>

              <span aria-hidden="true" className="hidden sm:inline-block h-4 w-px bg-[var(--hairline-strong)]" />

              {/* 3. Clean 4-Item Hairline Segmented Mode Switcher (字幕 / 双轨 / 180° / 沉浸) */}
              <div className="inline-flex items-center p-0.5 rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-console)] shrink-0">
                <button
                  type="button"
                  title={copy.modeSimple}
                  onClick={() => {
                    setUliOpen(false);
                    setFaceToFaceMode(false);
                    setCoreMode('realtime');
                    setSimpleMode(true);
                  }}
                  className={`h-7 px-2.5 rounded-[6px] text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    !uliOpen && simpleMode && !faceToFaceMode
                      ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-semibold'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {lang === 'en' ? 'Subs' : lang === 'ar' ? 'ترجمة' : '字幕'}
                </button>
                <button
                  type="button"
                  title={copy.modeDual}
                  onClick={() => {
                    setUliOpen(false);
                    setFaceToFaceMode(false);
                    setSimpleMode(false);
                  }}
                  className={`h-7 px-2.5 rounded-[6px] text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    !uliOpen && !simpleMode && !faceToFaceMode
                      ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-semibold'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {lang === 'en' ? 'Dual' : lang === 'ar' ? 'مزدوج' : '双轨'}
                </button>
                <button
                  type="button"
                  title={copy.modeFaceToFace}
                  onClick={() => {
                    setUliOpen(false);
                    setSimpleMode(false);
                    setFaceToFaceMode(true);
                    setBidirectionalEnabled(true);
                  }}
                  className={`h-7 px-2.5 rounded-[6px] text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                    !uliOpen && faceToFaceMode
                      ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-semibold'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>180°</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImmersiveOpen(true)}
                  title={`${copy.modeImmersive} (F)`}
                  className="h-7 px-2.5 rounded-[6px] text-[11.5px] font-medium inline-flex items-center gap-1 text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{lang === 'en' ? 'Full' : lang === 'ar' ? 'كامل' : '沉浸'}</span>
                </button>
              </div>

              <span aria-hidden="true" className="hidden sm:inline-block h-4 w-px bg-[var(--hairline-strong)]" />

              {/* 4. Compact Right Icon Group (Quick Text K, Glossary, Notes Drawer, PiP, Export) */}
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setTextOpen((v) => !v)}
                  aria-label={copy.quickText}
                  title={`${copy.quickText} (K)`}
                  className={`h-8 w-8 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                    textOpen
                      ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                      : 'text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--bg-console)]'
                  }`}
                >
                  <Keyboard className="w-4 h-4 stroke-[1.6]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGlossaryOpen(true)}
                  aria-label={copy.glossary}
                  title={`${copy.glossaryTitle}${glossary.length > 0 ? ` (${glossary.length})` : ''}`}
                  className={`relative h-8 w-8 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                    glossaryOpen || activeGlossaryHits.length > 0
                      ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                      : 'text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--bg-console)]'
                  }`}
                >
                  <BookMarked className="w-4 h-4 stroke-[1.6]" />
                  {glossary.length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--accent-brass)] text-[9px] font-mono text-[var(--i2-on-brand)] flex items-center justify-center tabular-nums">
                      {glossary.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setCognitiveOpen((v) => !v)}
                  aria-label={copy.cognitiveNotes}
                  title={copy.cognitiveNotes}
                  className={`relative h-8 w-8 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                    cognitiveOpen
                      ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                      : 'text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--bg-console)]'
                  }`}
                >
                  {cognitiveOpen ? <PanelRightClose className="w-4 h-4 stroke-[1.6]" /> : <PanelRightOpen className="w-4 h-4 stroke-[1.6]" />}
                  {drawerBadgeCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--accent-vermilion)] text-[9px] font-mono text-[#F8F3EC] flex items-center justify-center">
                      {drawerBadgeCount}
                    </span>
                  )}
                </button>

                {/* Floating PiP Subtitles Button */}
                <button
                  type="button"
                  onClick={() => void handleTogglePip()}
                  aria-label={copy.pipButton}
                  title={copy.pipButton}
                  className={`h-8 w-8 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                    pipActive
                      ? 'bg-[var(--accent-vermilion)] text-[#F8F3EC]'
                      : 'text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--bg-console)]'
                  }`}
                >
                  <PictureInPicture2 className="w-4 h-4 stroke-[1.6]" />
                </button>

                {/* Quick Export Popover (.srt / .md / .txt / PDF) */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setExportMenuOpen((v) => !v)}
                    disabled={stitchedParagraphs.length === 0}
                    aria-label={copy.exportLabel}
                    title={copy.exportLabel}
                    className={`h-8 w-8 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-35 ${
                      exportMenuOpen
                        ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                        : 'text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--bg-console)]'
                    }`}
                  >
                    <Download className="w-4 h-4 stroke-[1.6]" />
                  </button>

                  {exportMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-11 right-0 w-48 rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/98 backdrop-blur-xl shadow-[0_18px_46px_rgba(0,0,0,0.45)] p-1.5 z-40 text-[12.5px]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          handleExportSrt();
                          setExportMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 rounded-[7px] text-left hover:bg-[var(--bg-console)] flex items-center gap-2 text-[var(--ink-primary)] cursor-pointer transition-colors"
                      >
                        <Subtitles className="w-3.5 h-3.5 text-[var(--accent-brass)]" />
                        <span>{copy.exportSrt}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const turns = buildExportTurns();
                          if (turns.length > 0) {
                            exportTranscriptMarkdown(turns);
                            oneToast('已导出 Markdown 字幕文稿');
                          }
                          setExportMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 rounded-[7px] text-left hover:bg-[var(--bg-console)] flex items-center gap-2 text-[var(--ink-primary)] cursor-pointer transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[var(--ink-stone)]" />
                        <span>{copy.exportMd}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const turns = buildExportTurns();
                          if (turns.length > 0) {
                            exportTranscriptTxt(turns);
                            oneToast('已导出纯文本字幕 (.txt)');
                          }
                          setExportMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 rounded-[7px] text-left hover:bg-[var(--bg-console)] flex items-center gap-2 text-[var(--ink-primary)] cursor-pointer transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[var(--ink-stone)]" />
                        <span>{copy.exportTxt}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          setDossierOpen(true);
                        }}
                        className="w-full px-3 py-2 rounded-[7px] text-left hover:bg-[var(--bg-console)] flex items-center gap-2 text-[var(--ink-primary)] cursor-pointer transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-[var(--ink-stone)]" />
                        <span>{copy.exportPdf}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </footer>
          </div>
        </div>
      )}

      {/* Full-Feature More Tools & Settings Drawer (zero feature loss) */}
      {moreMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px] sm:items-stretch sm:justify-end"
          onClick={() => setMoreMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="更多功能与设置"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[84dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--nh-border)] bg-[var(--nh-surface)]/96 shadow-2xl backdrop-blur-xl sm:h-full sm:max-h-full sm:max-w-[380px] sm:rounded-none sm:border-y-0 sm:border-r-0 sm:border-l"
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
              <span className="h-1 w-10 rounded-full bg-[var(--nh-ink-subtle)]/40" />
            </div>
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--nh-border)] px-5 py-3.5">
              <h2 className="text-[15px] font-semibold text-[var(--nh-ink)]">工具与设置</h2>
              <button
                type="button"
                onClick={() => setMoreMenuOpen(false)}
                aria-label="关闭"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--nh-border)] px-5 pb-8">
              <section className="py-4 space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--nh-ink-muted)]">常用语种方向</h3>
                <div className="flex flex-wrap gap-1.5">
                  {ATELIER_LANG_PRESETS.map((preset) => {
                    const active = sourceLang === preset.src && targetLang === preset.tgt;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setSourceLang(preset.src);
                          setTargetLang(preset.tgt);
                          setMoreMenuOpen(false);
                        }}
                        className={`rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--ink-primary)] bg-[var(--ink-primary)] text-[var(--bg-paper)]'
                            : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:border-[var(--ink-primary)] hover:text-[var(--nh-ink)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowSource((v) => !v)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-[12px] font-medium cursor-pointer transition-colors ${
                      showSource
                        ? 'border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                        : 'border-[var(--hairline-strong)] text-[var(--ink-stone)]'
                    }`}
                  >
                    {showSource ? '显示原文：开' : '显示原文：关'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      openHistoryDrawer();
                    }}
                    className="rounded-lg border border-[var(--nh-border)] px-3 py-2 text-[12px] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
                  >
                    历史归档
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleClearTranscript();
                      setMoreMenuOpen(false);
                    }}
                    className="rounded-lg border border-[var(--nh-border)] px-3 py-2 text-[12px] text-[var(--nh-ink-muted)] hover:text-[var(--accent-vermilion)] cursor-pointer"
                  >
                    清空
                  </button>
                </div>
              </section>

              <section className="py-4 space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--nh-ink-muted)]">视图与模式</h3>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setUliOpen(false);
                      setFaceToFaceMode(false);
                      setCoreMode('realtime');
                      setSimpleMode(true);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-[13px] font-medium cursor-pointer transition-colors ${
                      !uliOpen && simpleMode && !faceToFaceMode ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]' : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Languages className="h-4 w-4 shrink-0" />
                    <span>{copy.modeSimple}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUliOpen(false);
                      setFaceToFaceMode(false);
                      setCoreMode('realtime');
                      setSimpleMode(false);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-[13px] font-medium cursor-pointer transition-colors ${
                      !uliOpen && !simpleMode && !faceToFaceMode && coreMode === 'realtime' ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]' : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Columns2 className="h-4 w-4 shrink-0" />
                    <span>{copy.modeDual}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUliOpen(false);
                      setFaceToFaceMode(false);
                      setCoreMode('classroom');
                      setSimpleMode(false);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-[13px] font-medium cursor-pointer transition-colors ${
                      !uliOpen && !faceToFaceMode && coreMode === 'classroom' ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]' : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <GraduationCap className="h-4 w-4 shrink-0" />
                    <span>{copy.modeClassroom}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFaceToFaceMode(false);
                      setUliOpen(true);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-[13px] font-medium cursor-pointer transition-colors ${
                      uliOpen ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]' : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Cpu className="h-4 w-4 shrink-0" />
                    <span>{copy.modeUli}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUliOpen(false);
                    setSimpleMode(false);
                    setFaceToFaceMode(true);
                    setBidirectionalEnabled(true);
                    setMoreMenuOpen(false);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <SplitSquareVertical className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                  <span>{copy.modeFaceToFace}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setImmersiveOpen(true);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <Maximize2 className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                  <span>{copy.modeImmersive}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    void handleTogglePip();
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <PictureInPicture2 className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                  <span>{pipActive ? copy.pipActive : copy.pipButton}</span>
                </button>
              </section>

              <section className="py-4 space-y-3">
                <h3 className="text-xs font-medium text-[var(--nh-ink-muted)]">自适应理解与双向实时翻译</h3>
                <div className="flex items-center justify-between rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[var(--nh-ink)]">双向自动互译</div>
                    <div className="text-[11px] text-[var(--nh-ink-muted)]">
                      {bidirectionalEnabled
                        ? `自动识别对方 (${effectivePartnerLang.toUpperCase()}) ↔ 我方 (${targetLang.toUpperCase()})`
                        : '仅单向聆听并译为目标语'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBidirectionalEnabled((v) => !v)}
                    className={`min-h-[30px] px-3 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                      bidirectionalEnabled
                        ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                        : 'border border-[var(--hairline-strong)] text-[var(--ink-stone)]'
                    }`}
                  >
                    {bidirectionalEnabled ? '已开启' : '已关闭'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--nh-ink-muted)]">
                  <span className="rounded-md bg-[var(--nh-surface-muted)] px-2 py-1">
                    领域：{formatDomainLabelZh(detectedDomain)}
                  </span>
                  <span className="rounded-md bg-[var(--nh-surface-muted)] px-2 py-1">
                    阿语口音：{formatDialectLabelZh(arabicDialect) || '标准阿语'}
                  </span>
                  {detectedCodeSwitched && (
                    <span className="rounded-md bg-[var(--nh-signal-soft)] px-2 py-1 text-[var(--nh-signal)]">
                      混语自适应中
                    </span>
                  )}
                </div>
              </section>

              <section className="py-4 space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--nh-ink-muted)]">实时语音合成与耳机模式</h3>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAutoSpeak((v) => !v)}
                    className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-[13px] font-medium cursor-pointer transition-colors ${
                      autoSpeak
                        ? 'border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                    <span>{autoSpeak ? '自动播报' : '静默字幕'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !earbudMode;
                      setEarbudMode(next);
                      if (next) setAutoSpeak(true);
                      oneToast(next ? '已开启耳机全双工同传模式（无回声阻断）' : '已切换为扬声器防回声模式');
                    }}
                    className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-[13px] font-medium cursor-pointer transition-colors ${
                      earbudMode
                        ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                        : 'border-[var(--hairline-strong)] text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Headphones className="h-4 w-4" />
                    <span>{earbudMode ? '耳机全双工' : detectedOutputMode === 'headphones' ? '已接入耳机' : '扬声器'}</span>
                  </button>
                </div>

                {/* Left/Right Ear Stereo Split for shared earbuds / simultaneous listening */}
                <button
                  type="button"
                  onClick={() => {
                    const next = !earbudStereoSplit;
                    setEarbudStereoSplit(next);
                    if (next && !earbudMode) setEarbudMode(true);
                    oneToast(next ? '已开启左右耳声道分离（左耳听对方，右耳听我方）' : '已恢复双耳均衡声道');
                  }}
                  className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-[13px] text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <span>左右耳声道分离（共享耳机）</span>
                  <span className={`text-xs font-medium ${earbudStereoSplit ? 'text-[var(--nh-signal)]' : 'text-[var(--nh-ink-muted)]'}`}>
                    {earbudStereoSplit ? '左对方 / 右我方' : '关闭'}
                  </span>
                </button>

                {/* Playback speed & output device selector */}
                <div className="flex items-center justify-between rounded-xl px-3 py-1.5 text-[13px] text-[var(--nh-ink)]">
                  <span>语音播报语速</span>
                  <div className="flex items-center gap-1">
                    {[0.92, 1.0, 1.08, 1.18].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setPlaybackRate(rate)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-mono cursor-pointer transition-colors ${
                          Math.abs(playbackRate - rate) < 0.02
                            ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                            : 'bg-[var(--bg-console)] text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {rate.toFixed(2)}x
                      </button>
                    ))}
                  </div>
                </div>

                {outputDevices.length > 0 && (
                  <div className="px-3 pt-1">
                    <label className="block text-[11px] text-[var(--nh-ink-muted)] mb-1">音频输出设备</label>
                    <select
                      aria-label="音频输出设备"
                      value={selectedOutputDeviceId}
                      onChange={(e) => setSelectedOutputDeviceId(e.target.value)}
                      className="w-full min-h-[34px] rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] px-2.5 text-xs text-[var(--nh-ink)] outline-none cursor-pointer"
                    >
                      <option value="">系统默认输出</option>
                      {outputDevices.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.isHeadphones ? '🎧 ' : ''}{dev.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDualLayout((l) => (l === 'side_by_side' ? 'stacked_arabic' : 'side_by_side'))}
                  className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-3 text-[13px] text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    {dualLayout === 'side_by_side' ? <Columns2 className="h-4 w-4 text-[var(--nh-ink-muted)]" /> : <Rows2 className="h-4 w-4 text-[var(--nh-signal)]" />}
                    <span>双栏排版方向</span>
                  </span>
                  <span className="text-xs text-[var(--nh-ink-muted)]">
                    {dualLayout === 'side_by_side' ? '左右对照' : '上下阿语优化'}
                  </span>
                </button>
              </section>

              <section className="py-4 space-y-2.5">
                <h3 className="text-xs font-medium text-[var(--nh-ink-muted)]">高可靠性与离线能力</h3>
                <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/60 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--nh-ink)]">
                      {connectionTier === 'offline_local' ? (
                        <WifiOff className="h-3.5 w-3.5 text-[var(--accent-vermilion)]" />
                      ) : (
                        <Wifi className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                      )}
                      {connectionTier === 'online_flagship'
                        ? '旗舰实时通道 · 正常'
                        : connectionTier === 'reconnecting'
                          ? '正在自动热重连…'
                          : connectionTier === 'online_fallback'
                            ? '高可靠容灾通道'
                            : '离线本地引擎运行中'}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--nh-ink-muted)] tabular-nums">
                      {wsRttMs !== null && !effectiveOffline ? `RTT ${wsRttMs}ms` : effectiveOffline ? '0ms 本地' : '待机'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--nh-ink-muted)]">
                    <span>本地防丢缓存：{segments.length} 条</span>
                    <span>
                      {pendingSyncIds.length > 0
                        ? `待恢复同步：${pendingSyncIds.length} 条`
                        : recoveredLocalCount > 0
                          ? `已自动恢复 ${recoveredLocalCount} 条`
                          : '云端/本地一致'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !forceOffline;
                      setForceOffline(next);
                      oneToast(next ? '已切换至离线本地同传模式（零流量运行）' : '已恢复在线旗舰同传通道');
                    }}
                    className={`w-full min-h-[34px] rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      forceOffline
                        ? 'border-[var(--accent-brass)] bg-[var(--accent-brass)] text-[var(--i2-on-brand)]'
                        : 'border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50'
                    }`}
                  >
                    {forceOffline ? '退出离线模式（恢复云端同步）' : '切换为纯离线本地模式'}
                  </button>
                </div>
              </section>

              <section className="py-4 space-y-1">
                <h3 className="mb-1.5 text-xs font-medium text-[var(--nh-ink-muted)]">笔记、归档与设置</h3>
                <button
                  type="button"
                  onClick={() => {
                    setSimpleMode(false);
                    setCognitiveOpen(true);
                    setMoreMenuOpen(false);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <PanelRightOpen className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                    <span>语义、词根与笔记</span>
                  </span>
                  {drawerBadgeCount > 0 && (
                    <span className="font-mono text-xs tabular-nums text-[var(--nh-signal)]">{drawerBadgeCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExportSrt();
                    setMoreMenuOpen(false);
                  }}
                  disabled={stitchedParagraphs.length === 0}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors disabled:opacity-40"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Subtitles className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                    <span>{copy.exportSrt}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const turns = buildExportTurns();
                    if (turns.length > 0) {
                      exportTranscriptMarkdown(turns);
                      oneToast('已导出 Markdown 字幕文稿');
                    }
                    setMoreMenuOpen(false);
                  }}
                  disabled={stitchedParagraphs.length === 0}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors disabled:opacity-40"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Download className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                    <span>{copy.exportMd}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const turns = buildExportTurns();
                    if (turns.length > 0) {
                      exportTranscriptTxt(turns);
                      oneToast('已导出纯文本字幕 (.txt)');
                    }
                    setMoreMenuOpen(false);
                  }}
                  disabled={stitchedParagraphs.length === 0}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors disabled:opacity-40"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Download className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                    <span>导出纯文本 (.txt)</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setDossierOpen(true);
                  }}
                  disabled={stitchedParagraphs.length === 0}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors disabled:opacity-40"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <FileText className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                    <span>导出双语 PDF</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    void openHistoryDrawer();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <History className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                  <span>历史归档</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer transition-colors"
                >
                  <SlidersHorizontal className="h-4 w-4 text-[var(--nh-ink-muted)]" />
                  <span>声学与方言设置</span>
                </button>
              </section>
            </div>
          </aside>
        </div>
      )}

      {/* Fullscreen iPhone Space-Black Immersive Mode */}
      <ImmersiveInterpreterView
        open={immersiveOpen}
        onExit={() => setImmersiveOpen(false)}
        paragraphs={stitchedParagraphs}
        citations={citations}
        sourceLang={sourceLang}
        targetLang={targetLang}
        isRecording={isRecording}
        isPaused={isPaused}
        elapsedSec={elapsedSec}
        audioLevel={audioLevel}
        autoSpeak={autoSpeak}
        telemetry={pipelineTelemetry}
        onToggleRecord={() => void handleStartSession()}
        onTogglePause={handleTogglePause}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        onSelectCitationAndExit={(citationId) => {
          setImmersiveOpen(false);
          handleSelectCitation(citationId);
        }}
      />

      {/* Slide-Over Engine, Arabic Dialect & Voice Preferences Drawer */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm h-full border-l border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] p-5 overflow-y-auto space-y-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">声学与认知引擎偏好</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[34px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--nh-ink-muted)]">阿拉伯语口音优化</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'msa', label: '标准 MSA' },
                    { id: 'jordanian', label: '约旦口音' },
                    { id: 'levantine', label: '黎凡特' },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setArabicDialect(d.id)}
                    className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      arabicDialect === d.id
                        ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--nh-ink-muted)]">同声播报语速</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: '自然 1.0x', rate: 1.0 },
                  { label: '敏捷 1.1x', rate: 1.08 },
                  { label: '追赶 1.25x', rate: 1.25 },
                ].map((opt) => (
                  <button
                    key={opt.rate}
                    type="button"
                    onClick={() => setPlaybackRate(opt.rate)}
                    className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      playbackRate === opt.rate
                        ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-medium text-[var(--nh-ink-muted)]">翻译风格</div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'natural' as const, label: '地道自然' },
                  { id: 'formal' as const, label: '学术正式' },
                  { id: 'casual' as const, label: '日常口语' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTone(opt.id)}
                    className={`min-h-[36px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      tone === opt.id
                        ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                <span>
                  <span className="block text-sm font-medium">嘈杂环境强化降噪</span>
                  <span className="block text-xs text-[var(--nh-ink-muted)]">默认开启超敏轻声直通（耳语可识别）；身处嘈杂大厅时开启此项</span>
                </span>
                <input
                  type="checkbox"
                  checked={noisyRoomMode}
                  onChange={(e) => setNoisyRoomMode(e.target.checked)}
                  className="w-4 h-4 accent-[var(--nh-signal)]"
                />
              </label>

              <div className="pt-2 text-[11px] text-[var(--nh-ink-muted)]">
                {copy.shortcutsHint}
              </div>
            </div>

            {engineInfo && (
              <div className="pt-4 border-t border-[var(--nh-border)] space-y-1.5 text-xs text-[var(--nh-ink-muted)]">
                <div className="font-semibold text-[var(--nh-ink)]">实时同传状态</div>
                <div>实时双轨同传：{engineInfo.geminiReady ? '旗舰实时通道已就绪' : '文字翻译模式'}</div>
                <div>声学拾音：超敏轻声增益 + 柔和降噪已开启</div>
                <div>支持语种：{engineInfo.globalLanguagesCount} 种全球语言</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Slide-Over History Archive Drawer */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full border-l border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] p-5 overflow-y-auto space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">历史会话与出版归档</h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="min-h-[34px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {historyLoading ? (
              <div className="py-12 text-center text-xs text-[var(--nh-ink-muted)]">正在读取历史归档…</div>
            ) : archivedSessions.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--nh-ink-muted)]">
                暂无已保存的翻译会话，开始录制或速译后将自动归档，随时可重新编译四章出版级 PDF。
              </div>
            ) : (
              <div className="divide-y divide-[var(--nh-border)]">
                {archivedSessions.map((arch) => (
                  <button
                    key={arch.id}
                    type="button"
                    onClick={() => loadArchivedSession(arch)}
                    className="w-full text-left py-3.5 hover:bg-[var(--nh-surface-muted)] px-2 -mx-2 rounded-lg transition-colors cursor-pointer"
                  >
                    <div className="text-sm font-semibold truncate">{arch.title || '未命名会话'}</div>
                    <div className="mt-1 text-xs text-[var(--nh-ink-muted)] flex items-center gap-2 tabular-nums">
                      <span>
                        {arch.mode === 'classroom'
                          ? '大学课堂'
                          : arch.mode === 'meeting'
                            ? '商务会议'
                            : '实时翻译'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{formatMmSs((arch.durationSec || 0) * 1000)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(arch.createdAt).toLocaleDateString('zh-CN')}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Live Glossary & Domain Presets Quick Drawer */}
      <LiveGlossaryDrawer
        open={glossaryOpen}
        lang={lang}
        glossary={glossary}
        activeHits={activeGlossaryHits}
        onClose={() => setGlossaryOpen(false)}
        onAddTerm={handleAddGlossaryTerm}
        onApplyPack={handleApplyGlossaryPack}
        onDeleteTerm={handleDeleteGlossaryTerm}
      />

      {/* L4 Publication-Grade 4-Chapter Bilingual Vector PDF Studio Modal */}
      <SovereignDossierModal
        open={dossierOpen}
        onClose={() => setDossierOpen(false)}
        sessionId={sessionId}
        sceneType={coreMode === 'classroom' ? classroomSubMode : 'realtime'}
        defaultTitle={
          topicHint.trim() ||
          cognitive.topicTitle ||
          (coreMode === 'classroom'
            ? classroomSubMode === 'classroom'
              ? '课堂精编双语知识讲义'
              : '会议执行纪要与双语正稿'
            : '实时同传双语精编手稿')
        }
        segments={segments}
        stitchedManuscript={livePdfManuscript}
        citationsAppendix={livePdfCitations}
        liveMindMap={livePdfMindMap}
        dualLayout={dualLayout}
        isDark={isDark}
        onPdfCompilingChange={(active, done) => {
          setL4Status(active ? 'active' : done ? 'done' : 'idle');
        }}
      />
    </div>
  );
};

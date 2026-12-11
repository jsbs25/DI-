/**
 * ONE INTERPRETER — Universal Real-Time AI Interpreter Workspace
 * Quiet Futurism / Apple-level simplicity matching One Interface 2.0 (--i2-* light & dark tokens).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Headphones,
  History,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Pause,
  PhoneCall,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioControlState,
  InterpreterCapabilitiesResponse,
  InterpreterDocument,
  InterpreterLanguageSpec,
  InterpreterMode,
  InterpreterRecording,
  InterpreterRefinementBundle,
  InterpreterRefinedSegment,
  InterpreterSegment,
  InterpreterSession,
  LiveKitCaptionEvent,
  LivePartialState,
  PdfLayoutType,
} from '../../services/interpreter/types';
import { ChunkedRecordingUploader, InterpreterAudioEngine } from '../../services/interpreter/audioEngine';
import { LiveKitInterpreterSidecar, type LiveKitParticipantTrackState } from '../../services/interpreter/livekitBridge';
import { LanguageSelectorModal } from './LanguageSelectorModal';

const MODES: Array<{ id: InterpreterMode; label: string; labelZh: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'face_to_face', label: 'Face-to-Face', labelZh: '面对面', icon: ArrowLeftRight },
  { id: 'classroom', label: 'Classroom', labelZh: '课堂', icon: GraduationCap },
  { id: 'meeting', label: 'Meeting', labelZh: '会议', icon: Users },
  { id: 'live_call', label: 'Live Call', labelZh: '实时通话', icon: PhoneCall },
  { id: 'language_learning', label: 'Learning', labelZh: '语言学习', icon: BookOpen },
];

const PDF_LAYOUTS: Array<{ id: PdfLayoutType; title: string; desc: string }> = [
  { id: 'vertical', title: 'Layout A · Vertical Bilingual', desc: 'Original paragraph on top, translation directly below' },
  { id: 'reverse_vertical', title: 'Layout B · Reverse Vertical', desc: 'Translation on top, original paragraph below' },
  { id: 'parallel', title: 'Layout C · Parallel Columns', desc: 'Side-by-side two-column table with timestamps' },
  { id: 'multilingual', title: 'Layout D · Multilingual Record', desc: 'Speaker + timestamp + original + translation + notes' },
];

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatMs(ms: number): string {
  return formatTimer(Math.floor(Math.max(0, ms) / 1000));
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const OneInterpreter: React.FC = () => {
  // Capabilities & languages
  const [capabilities, setCapabilities] = useState<InterpreterCapabilitiesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active mode & languages
  const [mode, setMode] = useState<InterpreterMode>('face_to_face');
  const [myLanguage, setMyLanguage] = useState<string>('zh');
  const [otherLanguage, setOtherLanguage] = useState<string>('en');
  const [bidirectional, setBidirectional] = useState<boolean>(true);
  const [activeSpeakerDir, setActiveSpeakerDir] = useState<'AUTO' | 'A' | 'B'>('AUTO');
  const [singleMicMode, setSingleMicMode] = useState<boolean>(true);
  const [preferProvider, setPreferProvider] = useState<'auto' | 'openai' | 'gemini' | 'fallback'>('auto');

  // Language selector modal
  const [langModalTarget, setLangModalTarget] = useState<'my' | 'other' | 'livekit' | null>(null);

  // Active session & live state
  const [activeSession, setActiveSession] = useState<InterpreterSession | null>(null);
  const [engineStatus, setEngineStatus] = useState<'idle' | 'connecting' | 'live' | 'reconnecting' | 'error'>('idle');
  const [statusDetail, setStatusDetail] = useState<string>('');
  const [routeNotice, setRouteNotice] = useState<{ providerLabel: string; isFallback: boolean; fallbackReason?: string } | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Transcripts & live partial
  const [segments, setSegments] = useState<InterpreterSegment[]>([]);
  const [livePartials, setLivePartials] = useState<Record<string, LivePartialState>>({});
  const [refinedSegments, setRefinedSegments] = useState<InterpreterRefinedSegment[]>([]);
  const [refinementBundle, setRefinementBundle] = useState<InterpreterRefinementBundle | null>(null);
  const [refining, setRefining] = useState<boolean>(false);

  // Speaker correction inline editor
  const [editingSpeakerSegId, setEditingSpeakerSegId] = useState<string | null>(null);
  const [editingSpeakerName, setEditingSpeakerName] = useState<string>('');

  // Quick text utterance input (silent / accessibility / live testing)
  const [quickText, setQuickText] = useState<string>('');
  const [sendingQuickText, setSendingQuickText] = useState<boolean>(false);
  const [replayingSegId, setReplayingSegId] = useState<string | null>(null);

  // Audio playback controls (Part 5)
  const [showAudioMixer, setShowAudioMixer] = useState<boolean>(false);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioControls, setAudioControls] = useState<AudioControlState>({
    playbackMode: 'ducking',
    translatedVolume: 0.92,
    originalVolume: 0.3,
    autoPlay: true,
    muted: false,
    outputDeviceId: '',
  });

  // Recording controls (Part 6)
  const [recordEnabled, setRecordEnabled] = useState<boolean>(false);
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(false);
  const [showConsentPrompt, setShowConsentPrompt] = useState<boolean>(false);
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused' | 'finalizing' | 'saved' | 'error'>('idle');
  const [recordings, setRecordings] = useState<InterpreterRecording[]>([]);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Post-session workspace tab
  const [activeTab, setActiveTab] = useState<'stream' | 'refined' | 'pdf' | 'livekit'>('stream');

  // PDF Export controls (Part 8)
  const [pdfLayout, setPdfLayout] = useState<PdfLayoutType>('vertical');
  const [pdfUseRefined, setPdfUseRefined] = useState<boolean>(false);
  const [pdfIncludeSummary, setPdfIncludeSummary] = useState<boolean>(true);
  const [pdfIncludeVocab, setPdfIncludeVocab] = useState<boolean>(true);
  const [pdfIncludeGlossary, setPdfIncludeGlossary] = useState<boolean>(true);
  const [pdfIncludeNotes, setPdfIncludeNotes] = useState<boolean>(true);
  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);
  const [documents, setDocuments] = useState<InterpreterDocument[]>([]);
  const [latestPdfUrl, setLatestPdfUrl] = useState<string | null>(null);

  // Archive drawer (Part 9.5)
  const [showArchive, setShowArchive] = useState<boolean>(false);
  const [archiveSessions, setArchiveSessions] = useState<InterpreterSession[]>([]);
  const [archiveSearch, setArchiveSearch] = useState<string>('');
  const [archiveModeFilter, setArchiveModeFilter] = useState<string>('all');
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');

  // LiveKit Sidecar (Part 10)
  const [lkUrl, setLkUrl] = useState<string>('');
  const [lkToken, setLkToken] = useState<string>('');
  const [lkTargetLang, setLkTargetLang] = useState<string>('zh');
  const [lkStatus, setLkStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const [lkDetail, setLkDetail] = useState<string>('');
  const [lkParticipants, setLkParticipants] = useState<LiveKitParticipantTrackState[]>([]);
  const [lkCaptions, setLkCaptions] = useState<LiveKitCaptionEvent[]>([]);

  // Refs for engines
  const engineRef = useRef<InterpreterAudioEngine | null>(null);
  const recorderRef = useRef<ChunkedRecordingUploader | null>(null);
  const lkSidecarRef = useRef<LiveKitInterpreterSidecar | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3400);
  }, []);

  // Load capabilities & archive on mount
  const fetchCapabilities = useCallback(async () => {
    try {
      const res = await fetch('/api/interpreter/capabilities', { credentials: 'include' });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data?.error || 'Please sign in to use ONE INTERPRETER.');
        return;
      }
      setCapabilities(data);
      setLoadError(null);
    } catch (err: any) {
      setLoadError(String(err?.message || 'Unable to connect to ONE INTERPRETER service.'));
    }
  }, []);

  const fetchArchive = useCallback(async (search = archiveSearch, modeFilter = archiveModeFilter) => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (modeFilter !== 'all') qs.set('mode', modeFilter);
      const res = await fetch(`/api/interpreter/sessions?${qs.toString()}`, { credentials: 'include' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.sessions)) {
        setArchiveSessions(data.sessions);
      }
    } catch {}
  }, [archiveSearch, archiveModeFilter]);

  useEffect(() => {
    void fetchCapabilities();
    void fetchArchive('', 'all');
  }, [fetchCapabilities, fetchArchive]);

  // Enumerate audio output devices when mixer opens
  useEffect(() => {
    if (!showAudioMixer || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setOutputDevices(list.filter((d) => d.kind === 'audiooutput')))
      .catch(() => {});
  }, [showAudioMixer]);

  // Elapsed timer while live
  useEffect(() => {
    if (engineStatus !== 'live' && engineStatus !== 'reconnecting') return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [engineStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      lkSidecarRef.current?.disconnect();
    };
  }, []);

  // Propagate audio controls to active engine & LiveKit sidecar
  useEffect(() => {
    engineRef.current?.updateAudioControls(audioControls);
    lkSidecarRef.current?.setOriginalVolume(
      audioControls.playbackMode === 'translated_only' ? 0 : audioControls.originalVolume,
    );
  }, [audioControls]);

  const langByCode = useMemo(() => {
    const map = new Map<string, InterpreterLanguageSpec>();
    for (const l of capabilities?.languages || []) map.set(l.code, l);
    return map;
  }, [capabilities]);

  const myLangSpec = langByCode.get(myLanguage);
  const otherLangSpec = langByCode.get(otherLanguage);

  const isMobileSafari = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent;
    return /iP(hone|ad|od)/i.test(ua) && /WebKit/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
  }, []);

  // Ensure or create active session
  const ensureSession = useCallback(async (): Promise<InterpreterSession | null> => {
    if (activeSession && activeSession.status !== 'ended') return activeSession;
    const title = `${myLangSpec?.nameEn || myLanguage.toUpperCase()} ↔ ${otherLangSpec?.nameEn || otherLanguage.toUpperCase()} · ${
      MODES.find((m) => m.id === mode)?.label || 'Session'
    }`;
    const res = await fetch('/api/interpreter/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        title,
        mode,
        myLanguage,
        otherLanguage,
        sourceLanguage: 'auto',
        targetLanguage: activeSpeakerDir === 'B' ? myLanguage : otherLanguage,
        bidirectional,
        preferProvider,
        recordingConsentConfirmed: consentConfirmed,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.session) {
      showToast(data?.error || 'Could not start session.');
      return null;
    }
    setActiveSession(data.session);
    if (data.route) setRouteNotice(data.route);
    setSegments([]);
    setRefinedSegments([]);
    setRefinementBundle(null);
    setRecordings([]);
    setDocuments([]);
    setLatestPdfUrl(null);
    setActiveAudioUrl(null);
    setElapsedSec(0);
    void fetchArchive();
    return data.session as InterpreterSession;
  }, [
    activeSession,
    myLangSpec,
    otherLangSpec,
    myLanguage,
    otherLanguage,
    mode,
    activeSpeakerDir,
    bidirectional,
    preferProvider,
    consentConfirmed,
    showToast,
    fetchArchive,
  ]);

  const handleStartInterpreter = async () => {
    if (recordEnabled && !consentConfirmed) {
      setShowConsentPrompt(true);
      return;
    }

    // Unlock Web Audio playback synchronously INSIDE click gesture (before any await!)
    // so translated speech plays aloud immediately on Chrome, Safari & mobile browsers.
    const engine = new InterpreterAudioEngine(
      {
        onStatusChange: (status, detail) => {
          setEngineStatus(status);
          setStatusDetail(detail || '');
        },
        onRouteResolved: (route) => {
          setRouteNotice(route);
        },
        onPartial: (partial) => {
          setLivePartials((prev) => {
            const existing = prev[partial.segmentId];
            return {
              ...prev,
              [partial.segmentId]: {
                ...partial,
                sourceText: partial.sourceText || existing?.sourceText || '',
                translatedText: partial.translatedText || existing?.translatedText || '',
              },
            };
          });
        },
        onSegmentFinalized: (seg) => {
          setLivePartials((prev) => {
            const copy = { ...prev };
            delete copy[seg.id];
            return copy;
          });
          setSegments((prev) => {
            const idx = prev.findIndex((x) => x.id === seg.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = seg;
              return copy;
            }
            return [...prev, seg];
          });
          setTimeout(() => streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 60);
        },
        onAudioLevel: (lvl) => setAudioLevel(lvl),
        onLatencyMetric: (_metric, ms) => setLastLatencyMs(Math.round(ms)),
        onError: (msg) => showToast(msg),
        onTranslatedSpeechActive: (active) => {
          if (audioControls.playbackMode === 'ducking') {
            lkSidecarRef.current?.setDuckingActive(active);
          }
        },
      },
      audioControls,
    );
    engine.unlockAudio();

    const session = await ensureSession();
    if (!session) return;

    engineRef.current = engine;
    engine.setActiveChannel(bidirectional ? activeSpeakerDir : 'A');

    const started = await engine.start({
      sessionId: session.id,
      channelA: {
        sourceLanguage: myLanguage,
        targetLanguage: otherLanguage,
        speakerId: 'spk_a',
        speakerLabel: singleMicMode ? `Me (${myLanguage.toUpperCase()}→${otherLanguage.toUpperCase()})` : 'Me',
      },
      channelB: {
        sourceLanguage: otherLanguage,
        targetLanguage: myLanguage,
        speakerId: 'spk_b',
        speakerLabel: singleMicMode ? `Other (${otherLanguage.toUpperCase()}→${myLanguage.toUpperCase()})` : 'Participant B',
      },
      bidirectional,
      preferProvider,
    });

    if (started.ok && recordEnabled) {
      const mic = engine.getMicStream();
      if (mic) {
        const uploader = new ChunkedRecordingUploader(session.id, (info) => {
          setRecState(info.state);
          if (info.recording) {
            setRecordings((prev) => {
              const filtered = prev.filter((r) => r.id !== info.recording!.id);
              return [info.recording!, ...filtered];
            });
          }
          if (info.error) showToast(info.error);
        });
        recorderRef.current = uploader;
        uploader.start(mic);
      }
    }
  };

  const handleStopInterpreter = async () => {
    engineRef.current?.stop();
    engineRef.current = null;
    setLivePartials({});

    if (recorderRef.current) {
      const rec = await recorderRef.current.stopAndFinalize();
      recorderRef.current = null;
      if (rec) {
        setRecordings((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)]);
        const urlRes = await fetch(`/api/interpreter/recordings/${encodeURIComponent(rec.id)}/signed-url`, {
          method: 'POST',
          credentials: 'include',
        });
        const urlData = await urlRes.json().catch(() => null);
        if (urlData?.streamUrl) setActiveAudioUrl(urlData.streamUrl);
        showToast('Recording saved and verified.');
      }
    }

    if (activeSession) {
      await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'ended', durationSec: elapsedSec }),
      }).catch(() => {});
      void fetchArchive();
      void fetchCapabilities();
    }
  };

  const handleSwitchDirection = (dir: 'AUTO' | 'A' | 'B') => {
    setActiveSpeakerDir(dir);
    engineRef.current?.setActiveChannel(dir);
  };

  const handleSwapLanguages = () => {
    const nextMy = otherLanguage;
    const nextOther = myLanguage;
    setMyLanguage(nextMy);
    setOtherLanguage(nextOther);
    if (engineRef.current) {
      engineRef.current.updateChannelConfig('A', {
        sourceLanguage: nextMy,
        targetLanguage: nextOther,
        speakerId: 'spk_a',
        speakerLabel: 'Me',
      });
      engineRef.current.updateChannelConfig('B', {
        sourceLanguage: nextOther,
        targetLanguage: nextMy,
        speakerId: 'spk_b',
        speakerLabel: 'Participant B',
      });
    }
  };

  const handleSendQuickText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickText.trim();
    if (!text) return;

    const session = await ensureSession();
    if (!session) return;

    setQuickText('');
    setSendingQuickText(true);
    try {
      const effectiveDir: 'A' | 'B' = activeSpeakerDir === 'B' ? 'B' : 'A';
      const targetLang = effectiveDir === 'A' ? otherLanguage : myLanguage;
      const sourceLang = effectiveDir === 'A' ? myLanguage : otherLanguage;
      const res = await fetch('/api/interpreter/translate-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: session.id,
          direction: effectiveDir,
          speakerId: effectiveDir === 'A' ? 'spk_a' : 'spk_b',
          speakerLabel: effectiveDir === 'A' ? 'Me' : 'Participant B',
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          text,
          startMs: elapsedSec * 1000,
          endMs: elapsedSec * 1000 + 2000,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || 'Translation failed.');
        return;
      }
      if (data.segment) {
        setSegments((prev) => [...prev, data.segment]);
        if (typeof data.latencyMs === 'number') setLastLatencyMs(data.latencyMs);
        if (audioControls.autoPlay && !audioControls.muted) {
          void handleReplaySegment(data.segment);
        }
      }
    } catch (err: any) {
      showToast(String(err?.message || 'Network error'));
    } finally {
      setSendingQuickText(false);
    }
  };

  const handleReplaySegment = async (seg: InterpreterSegment) => {
    setReplayingSegId(seg.id);
    try {
      const res = await fetch('/api/interpreter/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          text: seg.translatedText,
          targetLanguage: seg.targetLanguage,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.base64Audio) {
        const bin = atob(data.base64Audio);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = audioControls.muted ? 0 : audioControls.translatedVolume;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          setReplayingSegId(null);
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          setReplayingSegId(null);
        };
        await audio.play();
        return;
      }
      // Browser SpeechSynthesis fallback when server TTS is unavailable
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(seg.translatedText);
        u.lang = seg.targetLanguage;
        u.onend = () => setReplayingSegId(null);
        window.speechSynthesis.speak(u);
        return;
      }
    } catch {}
    setReplayingSegId(null);
  };

  const handleCorrectSpeaker = async (segId: string) => {
    if (!activeSession || !editingSpeakerName.trim()) return;
    const res = await fetch(
      `/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/segments/${encodeURIComponent(segId)}/speaker`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          speakerId: `spk_${editingSpeakerName.trim().toLowerCase().replace(/\W+/g, '_')}`,
          speakerLabel: editingSpeakerName.trim(),
        }),
      },
    );
    const data = await res.json();
    if (res.ok && data.segment) {
      setSegments((prev) => prev.map((s) => (s.id === segId ? data.segment : s)));
      setEditingSpeakerSegId(null);
      showToast('Speaker attribution updated (raw text untouched).');
    }
  };

  const handleOptimizeTranscript = async () => {
    if (!activeSession || segments.length === 0) return;
    setRefining(true);
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || 'AI refinement unavailable.');
        return;
      }
      setRefinedSegments(data.refinement?.segments || []);
      setRefinementBundle(data.refinement?.bundle || null);
      setPdfUseRefined(true);
      setActiveTab('refined');
      showToast('AI-refined transcript, summary & glossary ready (raw transcript preserved).');
    } catch (err: any) {
      showToast(String(err?.message || 'Refinement failed'));
    } finally {
      setRefining(false);
    }
  };

  const handleGeneratePdf = async () => {
    if (!activeSession || segments.length === 0) return;
    setGeneratingPdf(true);
    try {
      const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          layout: pdfLayout,
          includeRefined: pdfUseRefined && refinedSegments.length > 0,
          includeAiSummary: pdfIncludeSummary,
          includeVocabulary: pdfIncludeVocab,
          includeGlossary: pdfIncludeGlossary,
          includeLearningNotes: pdfIncludeNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data?.error || 'PDF generation failed.');
        return;
      }
      if (data.document) {
        setDocuments((prev) => [data.document, ...prev]);
      }
      if (data.downloadUrl) {
        setLatestPdfUrl(data.downloadUrl);
      }
      showToast(`Bilingual PDF generated (${data.document?.pageCount || 1} page${(data.document?.pageCount || 1) > 1 ? 's' : ''}).`);
    } catch (err: any) {
      showToast(String(err?.message || 'PDF generation failed.'));
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleSaveToLanguageCenter = async (term: string, translation: string, language: string, context?: string) => {
    try {
      const res = await fetch('/api/interpreter/save-vocab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ term, translation, language, context }),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        showToast(`Saved “${term.slice(0, 28)}” to ONE Language Center.`);
      } else {
        showToast(data?.error || 'Could not save to Language Center.');
      }
    } catch {
      showToast('Could not save vocabulary item.');
    }
  };

  const handleOpenArchiveSession = async (sessionId: string) => {
    if (engineStatus === 'live') {
      await handleStopInterpreter();
    }
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      credentials: 'include',
    });
    const data = await res.json();
    if (!res.ok || !data.session) return;
    setActiveSession(data.session);
    setMode(data.session.mode);
    setMyLanguage(data.session.myLanguage);
    setOtherLanguage(data.session.otherLanguage);
    setBidirectional(data.session.bidirectional);
    setSegments(data.segments || []);
    setRefinedSegments(data.refinement?.segments || []);
    setRefinementBundle(data.refinement?.bundle || null);
    setRecordings(data.recordings || []);
    setDocuments(data.documents || []);
    setElapsedSec(Math.round(data.session.durationSec || 0));
    setRouteNotice(data.route || null);
    setLatestPdfUrl(null);
    setShowArchive(false);

    if (data.recordings?.[0]) {
      const urlRes = await fetch(`/api/interpreter/recordings/${encodeURIComponent(data.recordings[0].id)}/signed-url`, {
        method: 'POST',
        credentials: 'include',
      });
      const urlData = await urlRes.json().catch(() => null);
      setActiveAudioUrl(urlData?.streamUrl || null);
    } else {
      setActiveAudioUrl(null);
    }
  };

  const handleRenameSession = async (sessionId: string) => {
    if (!renameDraft.trim()) return;
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ title: renameDraft.trim() }),
    });
    const data = await res.json();
    if (res.ok && data.session) {
      setArchiveSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, title: data.session.title } : s)));
      if (activeSession?.id === sessionId) setActiveSession(data.session);
      setRenamingSessionId(null);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const res = await fetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (res.ok) {
      setArchiveSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setSegments([]);
        setRefinedSegments([]);
        setRefinementBundle(null);
        setRecordings([]);
        setDocuments([]);
        setActiveAudioUrl(null);
      }
      showToast('Session, recordings, and PDFs deleted.');
    }
  };

  const handleSeekRecording = (startMs: number) => {
    if (!audioPlayerRef.current) return;
    audioPlayerRef.current.currentTime = Math.max(0, startMs / 1000);
    void audioPlayerRef.current.play().catch(() => {});
  };

  const handleConnectLiveKit = async () => {
    if (!lkUrl.trim() || !lkToken.trim()) {
      showToast('Enter a LiveKit room WebSocket URL and access token.');
      return;
    }
    const session = await ensureSession();
    if (!session) return;
    if (!lkSidecarRef.current) {
      lkSidecarRef.current = new LiveKitInterpreterSidecar({
        onParticipantsChange: setLkParticipants,
        onCaption: (cap) => setLkCaptions((prev) => [...prev.slice(-80), cap]),
        onStatus: (st, detail) => {
          setLkStatus(st);
          setLkDetail(detail || '');
        },
        onTranslatedAudioPcm: (b64, sr) => engineRef.current?.playPcm16Base64(b64, sr),
      });
    }
    await lkSidecarRef.current.connectRoom({
      url: lkUrl.trim(),
      token: lkToken.trim(),
      sessionId: session.id,
      targetLanguage: lkTargetLang,
    });
  };

  const keyVocabulary = useMemo(
    () => safeParseJson<Array<{ term: string; translation: string; note?: string }>>(refinementBundle?.keyVocabularyJson, []),
    [refinementBundle],
  );
  const glossary = useMemo(
    () => safeParseJson<Array<{ term: string; definition: string }>>(refinementBundle?.glossaryJson, []),
    [refinementBundle],
  );
  const refinedByRawId = useMemo(() => {
    const m = new Map<string, InterpreterRefinedSegment>();
    for (const r of refinedSegments) m.set(r.rawSegmentId, r);
    return m;
  }, [refinedSegments]);

  const partialList = Object.values(livePartials);

  if (loadError) {
    return (
      <div className="flex h-full min-h-[70vh] items-center justify-center bg-[var(--i2-bg)] p-6 text-[var(--i2-text)]">
        <div className="max-w-md rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center">
          <Languages className="mx-auto mb-3 h-8 w-8 text-[var(--i2-text-secondary)]" />
          <h2 className="text-lg font-semibold">ONE INTERPRETER</h2>
          <p className="mt-2 text-sm text-[var(--i2-text-secondary)]">{loadError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-screen flex-col bg-[var(--i2-bg)] text-[var(--i2-text)]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--i2-border)] bg-[var(--i2-bg)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)]">
              <Languages className="h-4 w-4 text-[var(--i2-text)]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight sm:text-base">ONE INTERPRETER</h1>
                {engineStatus === 'live' && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                    Live
                  </span>
                )}
                {engineStatus === 'reconnecting' && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    Reconnecting
                  </span>
                )}
                {recState === 'recording' && (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-semibold tracking-wider text-white">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                    REC
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--i2-text-secondary)]">
                {routeNotice
                  ? `${routeNotice.providerLabel}${routeNotice.isFallback ? ' · Explicit Fallback' : ''}`
                  : capabilities?.availability.openaiConfigured
                    ? 'OpenAI Realtime Translate (WebRTC) + Gemini 4 Live Translate'
                    : 'Gemini 4 Live Translate (65+ Real-Time Speech Languages)'}
              </p>
            </div>
          </div>

          {/* 5 Modes Switcher */}
          <nav className="flex items-center gap-1 overflow-x-auto" aria-label="Interpreter modes">
            {MODES.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMode(m.id);
                    if (m.id === 'live_call') setActiveTab('livekit');
                    else if (activeTab === 'livekit') setActiveTab('stream');
                  }}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-[var(--i2-text)] text-[var(--i2-bg)]'
                      : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Utility Actions */}
          <div className="flex items-center gap-2">
            {capabilities?.quota && (
              <span className="hidden text-[11px] text-[var(--i2-text-secondary)] tabular-nums lg:inline">
                {capabilities.quota.todayMinutes}/{capabilities.quota.dailyLimitMinutes} min today
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowAudioMixer((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showAudioMixer
                  ? 'border-[var(--i2-text)] bg-[var(--i2-surface-elevated)]'
                  : 'border-[var(--i2-border)] bg-[var(--i2-surface)] hover:border-[var(--i2-text-secondary)]'
              }`}
              title="Audio playback & ducking controls"
            >
              {audioControls.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Audio</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowArchive(true);
                void fetchArchive();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--i2-text-secondary)]"
            >
              <History className="h-3.5 w-3.5" />
              <span>Archive</span>
              {archiveSessions.length > 0 && (
                <span className="text-[var(--i2-text-secondary)] tabular-nums">{archiveSessions.length}</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-5 sm:px-6">
        {/* Transparent Fallback Notice (Part 2.4 — never silently hidden) */}
        {routeNotice?.fallbackReason && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2.5 text-xs text-[var(--i2-text-secondary)]">
            <div className="flex items-start gap-2">
              <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--i2-text)]" />
              <span>{routeNotice.fallbackReason}</span>
            </div>
            {lastLatencyMs !== null && (
              <span className="shrink-0 font-mono text-[11px] tabular-nums">{lastLatencyMs} ms</span>
            )}
          </div>
        )}

        {/* Mobile Safari Guidance (Part 16) */}
        {isMobileSafari && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2 text-xs text-[var(--i2-text-secondary)]">
            <Headphones className="h-3.5 w-3.5 shrink-0" />
            <span>
              iOS Safari: Keep screen awake during live interpretation and use earbuds for clearest bidirectional audio. Output device switching is controlled via iOS Control Center.
            </span>
          </div>
        )}

        {/* Collapsible Audio Mixer & Ducking Panel (Part 5) */}
        {showAudioMixer && (
          <section className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Real-Time Audio Controls
              </div>
              <div className="flex items-center gap-3 text-xs">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={audioControls.autoPlay}
                    onChange={(e) => setAudioControls((c) => ({ ...c, autoPlay: e.target.checked }))}
                  />
                  Auto-play translated speech
                </label>
                <button
                  type="button"
                  onClick={() => setAudioControls((c) => ({ ...c, muted: !c.muted }))}
                  className="rounded-lg border border-[var(--i2-border)] px-2.5 py-1 text-xs font-medium"
                >
                  {audioControls.muted ? 'Unmute' : 'Mute'}
                </button>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <div className="mb-1.5 text-xs font-medium">Audio Mode</div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'translated_only' }))}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                      audioControls.playbackMode === 'translated_only'
                        ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-bg)]'
                    }`}
                  >
                    Translated Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudioControls((c) => ({ ...c, playbackMode: 'ducking' }))}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                      audioControls.playbackMode === 'ducking'
                        ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-bg)]'
                    }`}
                  >
                    Original + Ducking
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span>Translated Volume</span>
                  <span className="tabular-nums text-[var(--i2-text-secondary)]">
                    {Math.round(audioControls.translatedVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.translatedVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, translatedVolume: Number(e.target.value) }))}
                  className="w-full"
                />
                <div className="mt-2 mb-1 flex justify-between text-xs">
                  <span>Original Audio Volume</span>
                  <span className="tabular-nums text-[var(--i2-text-secondary)]">
                    {Math.round(audioControls.originalVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={audioControls.originalVolume}
                  onChange={(e) => setAudioControls((c) => ({ ...c, originalVolume: Number(e.target.value) }))}
                  className="w-full"
                />
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium">Audio Output Device & Engine</div>
                {outputDevices.length > 0 ? (
                  <select
                    value={audioControls.outputDeviceId}
                    onChange={(e) => setAudioControls((c) => ({ ...c, outputDeviceId: e.target.value }))}
                    className="mb-2 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="">System Default Output</option>
                    {outputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Speaker (${d.deviceId.slice(0, 6)})`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="mb-2 text-[11px] text-[var(--i2-text-secondary)]">
                    System default output (browser manages audio routing)
                  </div>
                )}
                <select
                  value={preferProvider}
                  onChange={(e) => setPreferProvider(e.target.value as any)}
                  className="w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 text-xs"
                >
                  <option value="auto">Engine: Auto (Best Available)</option>
                  <option value="openai">Prefer OpenAI Realtime WebRTC (13 langs)</option>
                  <option value="gemini">Prefer Gemini 4 Live Translate (65+ langs)</option>
                  <option value="fallback">Force Universal Fallback Pipeline (ASR→MT→TTS)</option>
                </select>
              </div>
            </div>
          </section>
        )}

        {/* Primary Focal Control Deck */}
        <section className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
          {/* Language Pair Row */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <button
              type="button"
              onClick={() => setLangModalTarget('my')}
              className="flex flex-col items-start rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-3 text-left transition hover:border-[var(--i2-text-secondary)]"
            >
              <span className="text-[11px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                My Language
              </span>
              <div className="mt-0.5 flex w-full items-center justify-between gap-2">
                <span className="truncate text-base font-semibold">
                  {myLangSpec?.nameNative || myLanguage.toUpperCase()}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
              </div>
              <span className="text-xs text-[var(--i2-text-secondary)]">
                {myLangSpec ? `${myLangSpec.nameEn} · ${myLangSpec.code.toUpperCase()}` : myLanguage}
              </span>
            </button>

            <button
              type="button"
              onClick={handleSwapLanguages}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)] transition hover:bg-[var(--i2-surface-elevated)]"
              title="Swap languages"
              aria-label="Swap languages"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setLangModalTarget('other')}
              className="flex flex-col items-start rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-3 text-left transition hover:border-[var(--i2-text-secondary)]"
            >
              <span className="text-[11px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                Other Language
              </span>
              <div className="mt-0.5 flex w-full items-center justify-between gap-2">
                <span className="truncate text-base font-semibold">
                  {otherLangSpec?.nameNative || otherLanguage.toUpperCase()}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--i2-text-secondary)]" />
              </div>
              <span className="text-xs text-[var(--i2-text-secondary)]">
                {otherLangSpec ? `${otherLangSpec.nameEn} · ${otherLangSpec.code.toUpperCase()}` : otherLanguage}
              </span>
            </button>
          </div>

          {/* Dominant START / STOP Control + Bidirectional Direction Switch + Recording */}
          <div className="mt-5 flex flex-col items-center justify-between gap-4 border-t border-[var(--i2-border)]/70 pt-5 md:flex-row">
            {/* Active Direction Switcher (True Hands-Free Auto Bidirectional + Optional Manual Lock) */}
            <div className="flex flex-wrap items-center gap-2">
              {bidirectional && (
                <button
                  type="button"
                  onClick={() => handleSwitchDirection('AUTO')}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    activeSpeakerDir === 'AUTO'
                      ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)]'
                  }`}
                >
                  Auto ↔ 自动互译
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSwitchDirection('A')}
                className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  activeSpeakerDir === 'A' || !bidirectional
                    ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                    : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)]'
                }`}
              >
                {(myLangSpec?.code || myLanguage).toUpperCase()} → {(otherLangSpec?.code || otherLanguage).toUpperCase()}
              </button>
              {bidirectional && (
                <button
                  type="button"
                  onClick={() => handleSwitchDirection('B')}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    activeSpeakerDir === 'B'
                      ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)]'
                  }`}
                >
                  {(otherLangSpec?.code || otherLanguage).toUpperCase()} → {(myLangSpec?.code || myLanguage).toUpperCase()}
                </button>
              )}
              <label className="ml-1 flex cursor-pointer items-center gap-1.5 text-xs text-[var(--i2-text-secondary)]">
                <input
                  type="checkbox"
                  checked={bidirectional}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setBidirectional(next);
                    if (next) setActiveSpeakerDir('AUTO');
                    else setActiveSpeakerDir('A');
                  }}
                />
                Bidirectional
              </label>
            </div>

            {/* Single Dominant Primary Action */}
            <div className="flex items-center gap-3">
              {engineStatus === 'idle' || engineStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => void handleStartInterpreter()}
                  className="inline-flex items-center gap-2.5 rounded-full bg-[var(--i2-text)] px-7 py-3 text-sm font-semibold text-[var(--i2-bg)] shadow-sm transition hover:opacity-90"
                >
                  <Mic className="h-4 w-4" />
                  <span>Start Interpreter</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStopInterpreter()}
                  className="inline-flex items-center gap-2.5 rounded-full bg-red-600 px-7 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700"
                >
                  {engineStatus === 'connecting' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Square className="h-4 w-4 fill-current" />
                  )}
                  <span>{engineStatus === 'connecting' ? 'Connecting...' : 'Stop Interpreter'}</span>
                  <span className="ml-1 font-mono text-xs tabular-nums opacity-90">{formatTimer(elapsedSec)}</span>
                </button>
              )}
            </div>

            {/* Recording Toggle & Controls (Part 6) */}
            <div className="flex items-center gap-2">
              {recState === 'recording' || recState === 'paused' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (recState === 'recording') recorderRef.current?.pause();
                      else recorderRef.current?.resume();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs font-medium"
                  >
                    {recState === 'recording' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{recState === 'recording' ? 'Pause Rec' : 'Resume Rec'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!recordEnabled && !consentConfirmed) {
                      setShowConsentPrompt(true);
                    } else {
                      setRecordEnabled((v) => !v);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                    recordEnabled
                      ? 'border-red-500/60 bg-red-500/10 text-red-600 dark:text-red-400'
                      : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${recordEnabled ? 'bg-red-500' : 'bg-[var(--i2-text-secondary)]/50'}`} />
                  <span>{recordEnabled ? 'Recording Armed' : 'Record Session'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Simultaneous Subtitle Stage — Real-Time Word-by-Word Output */}
          {(engineStatus === 'live' || engineStatus === 'reconnecting' || engineStatus === 'connecting') && (
            <div className="mt-4 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-4">
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                  <span>
                    {engineStatus === 'connecting'
                      ? '正在连接实时同传引擎…'
                      : activeSpeakerDir === 'AUTO' && bidirectional
                        ? '实时双向同传中 · 直接开口说话，无需切换按钮'
                        : '实时同传中 · 正在同步翻译并播报'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {lastLatencyMs !== null && (
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {lastLatencyMs} ms
                    </span>
                  )}
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--i2-surface-elevated)]">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-75"
                      style={{ width: `${Math.max(6, Math.round(audioLevel * 100))}%` }}
                    />
                  </div>
                </div>
              </div>

              {partialList.length > 0 ? (
                <div className="space-y-3">
                  {partialList.map((p) => {
                    const tgtRtl = langByCode.get(p.targetLanguage)?.rtl || /[\u0600-\u06FF\u0590-\u05FF]/.test(p.translatedText);
                    const srcRtl = /[\u0600-\u06FF\u0590-\u05FF]/.test(p.sourceText);
                    return (
                      <div key={`stage_${p.segmentId}`}>
                        {p.sourceText && (
                          <div
                            dir={srcRtl ? 'rtl' : 'ltr'}
                            className="text-sm text-[var(--i2-text-secondary)]"
                          >
                            {p.sourceText}
                          </div>
                        )}
                        <div
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className="mt-1 text-xl font-semibold leading-snug tracking-tight text-[var(--i2-text)] sm:text-2xl"
                        >
                          {p.translatedText || '…'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : segments.length > 0 ? (
                <div>
                  <div className="text-xs text-[var(--i2-text-secondary)]">
                    {segments[segments.length - 1].sourceText}
                  </div>
                  <div className="mt-1 text-lg font-semibold leading-snug text-[var(--i2-text)] sm:text-xl">
                    {segments[segments.length - 1].translatedText}
                  </div>
                </div>
              ) : (
                <div className="py-2 text-sm text-[var(--i2-text-secondary)]">
                  {statusDetail || '请直接说话，文字和语音将在约 0.5 秒内同步译出…'}
                </div>
              )}
            </div>
          )}

          {/* Explicit Recording Consent Banner (Part 6.1) */}
          {showConsentPrompt && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Recording Consent: Please confirm that all participants in this conversation have been informed and consent to audio recording and bilingual transcript storage.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowConsentPrompt(false)}
                  className="rounded-lg border border-[var(--i2-border)] px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConsentConfirmed(true);
                    setRecordEnabled(true);
                    setShowConsentPrompt(false);
                    showToast('Recording consent confirmed.');
                  }}
                  className="rounded-lg bg-[var(--i2-text)] px-3 py-1.5 text-xs font-medium text-[var(--i2-bg)]"
                >
                  Confirm & Arm Recording
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Audio-Linked Recording Player (when session has a saved recording) */}
        {activeAudioUrl && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-medium">
              <Headphones className="h-4 w-4 text-[var(--i2-text-secondary)]" />
              <span>Session Audio Recording</span>
              <span className="text-[var(--i2-text-secondary)]">· Click any timestamp below to jump</span>
            </div>
            <div className="flex flex-1 items-center justify-end gap-3">
              <audio ref={audioPlayerRef} controls src={activeAudioUrl} className="h-8 max-w-md flex-1" />
              <a
                href={`${activeAudioUrl}&download=1`}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--i2-border)] px-2.5 py-1.5 text-xs hover:bg-[var(--i2-surface-elevated)]"
              >
                <Download className="h-3.5 w-3.5" />
                Audio
              </a>
            </div>
          </section>
        )}

        {/* Workspace Section Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--i2-border)] pb-2">
          <div className="flex items-center gap-5 text-sm">
            <button
              type="button"
              onClick={() => setActiveTab('stream')}
              className={`border-b-2 pb-2 font-medium transition ${
                activeTab === 'stream'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              Raw Transcript ({segments.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('refined')}
              className={`border-b-2 pb-2 font-medium transition ${
                activeTab === 'refined'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              AI-Refined & Summary {refinedSegments.length > 0 ? '· Ready' : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pdf')}
              className={`border-b-2 pb-2 font-medium transition ${
                activeTab === 'pdf'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              Bilingual PDF & Export ({documents.length})
            </button>
            {mode === 'live_call' && (
              <button
                type="button"
                onClick={() => setActiveTab('livekit')}
                className={`border-b-2 pb-2 font-medium transition ${
                  activeTab === 'livekit'
                    ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                    : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                LiveKit Sidecar ({lkParticipants.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {segments.length > 0 && (
              <button
                type="button"
                disabled={refining}
                onClick={() => void handleOptimizeTranscript()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-xs font-medium transition hover:border-[var(--i2-text-secondary)] disabled:opacity-50"
              >
                {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                <span>{refining ? 'Optimizing...' : 'Optimize Transcript (AI)'}</span>
              </button>
            )}
            {activeSession && segments.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('pdf')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--i2-text)] px-3 py-1.5 text-xs font-medium text-[var(--i2-bg)] transition hover:opacity-90"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Generate PDF</span>
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: Live Bilingual Conversation Stream / Immutable Raw Transcript */}
        {activeTab === 'stream' && (
          <section className="flex flex-1 flex-col gap-3">
            {/* Quick Utterance Bar (works even without mic — real live translation + optional TTS) */}
            <form onSubmit={(e) => void handleSendQuickText(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder={`Type or paste speech in ${
                  activeSpeakerDir === 'A'
                    ? myLangSpec?.nameEn || myLanguage
                    : otherLangSpec?.nameEn || otherLanguage
                } to interpret instantly into ${
                  activeSpeakerDir === 'A'
                    ? otherLangSpec?.nameEn || otherLanguage
                    : myLangSpec?.nameEn || myLanguage
                }...`}
                className="flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2.5 text-sm outline-none placeholder:text-[var(--i2-text-secondary)] focus:border-[var(--i2-text-secondary)]"
              />
              <button
                type="submit"
                disabled={sendingQuickText || !quickText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2.5 text-xs font-medium transition hover:bg-[var(--i2-surface-elevated)] disabled:opacity-40"
              >
                {sendingQuickText ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                <span>Interpret</span>
              </button>
            </form>

            {/* Conversation Stream */}
            <div className="space-y-3">
              {segments.length === 0 && partialList.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[var(--i2-border)] px-6 py-14 text-center">
                  <Mic className="mx-auto mb-3 h-7 w-7 text-[var(--i2-text-secondary)]" />
                  <h3 className="text-sm font-semibold">Ready for Real-Time Interpretation</h3>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--i2-text-secondary)]">
                    Press Start Interpreter to speak naturally across 74 recognized languages, or type a sentence above to test instant bilingual interpretation and PDF export.
                  </p>
                </div>
              )}

              {segments.map((seg) => {
                const srcRtl = langByCode.get(seg.sourceLanguage)?.rtl || /[\u0600-\u06FF\u0590-\u05FF]/.test(seg.sourceText);
                const tgtRtl = langByCode.get(seg.targetLanguage)?.rtl || /[\u0600-\u06FF\u0590-\u05FF]/.test(seg.translatedText);
                const isEditingSpk = editingSpeakerSegId === seg.id;

                return (
                  <article
                    key={seg.id}
                    className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3.5 transition hover:border-[var(--i2-text-secondary)]/40"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--i2-text-secondary)]">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleSeekRecording(seg.startMs)}
                          disabled={!activeAudioUrl}
                          className="font-mono text-[11px] tabular-nums hover:text-[var(--i2-text)] disabled:cursor-default"
                          title={activeAudioUrl ? 'Jump to this timestamp in audio recording' : 'Timestamp'}
                        >
                          {formatMs(seg.startMs)}
                        </button>
                        {isEditingSpk ? (
                          <span className="inline-flex items-center gap-1">
                            <input
                              type="text"
                              value={editingSpeakerName}
                              onChange={(e) => setEditingSpeakerName(e.target.value)}
                              className="w-32 rounded border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 py-0.5 text-xs text-[var(--i2-text)]"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => void handleCorrectSpeaker(seg.id)}
                              className="rounded bg-[var(--i2-text)] px-2 py-0.5 text-[11px] text-[var(--i2-bg)]"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSpeakerSegId(null)}
                              className="text-[11px]"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSpeakerSegId(seg.id);
                              setEditingSpeakerName(seg.speakerLabel);
                            }}
                            className="inline-flex items-center gap-1 font-medium text-[var(--i2-text)] hover:underline"
                            title="Correct speaker attribution (raw text remains immutable)"
                          >
                            <UserCheck className="h-3 w-3 text-[var(--i2-text-secondary)]" />
                            <span>{seg.speakerLabel}</span>
                            {seg.speakerUncertain && (
                              <span className="text-[10px] text-amber-600 dark:text-amber-400">(uncertain)</span>
                            )}
                          </button>
                        )}
                        <span className="font-mono text-[10px] uppercase">
                          {seg.sourceLanguage} → {seg.targetLanguage}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleReplaySegment(seg)}
                          disabled={replayingSegId === seg.id}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] hover:bg-[var(--i2-surface-elevated)] hover:text-[var(--i2-text)]"
                          title="Replay translated audio"
                        >
                          {replayingSegId === seg.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                          <span>Replay</span>
                        </button>
                        {mode === 'language_learning' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleSaveToLanguageCenter(
                                seg.sourceText.slice(0, 80),
                                seg.translatedText.slice(0, 140),
                                seg.sourceLanguage,
                                seg.sourceText,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] hover:bg-[var(--i2-surface-elevated)] hover:text-[var(--i2-text)]"
                          >
                            <BookOpen className="h-3 w-3" />
                            <span>Save Phrase</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className="text-sm leading-relaxed text-[var(--i2-text-secondary)]"
                    >
                      {seg.sourceText}
                    </div>
                    <div
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className="mt-1.5 text-[15px] font-medium leading-relaxed text-[var(--i2-text)]"
                    >
                      {seg.translatedText}
                    </div>
                  </article>
                );
              })}

              {/* Live Streaming Partial Utterances (visually distinct from finalized) */}
              {partialList.map((p) => (
                <article
                  key={`partial_${p.segmentId}`}
                  className="rounded-2xl border border-dashed border-[var(--i2-text-secondary)]/50 bg-[var(--i2-surface)]/70 px-4 py-3.5"
                >
                  <div className="mb-1.5 flex items-center gap-2 text-xs text-[var(--i2-text-secondary)]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                    <span className="font-medium text-[var(--i2-text)]">{p.speakerLabel}</span>
                    <span>Live partial…</span>
                  </div>
                  {p.sourceText && (
                    <div className="text-sm italic text-[var(--i2-text-secondary)]">{p.sourceText}</div>
                  )}
                  {p.translatedText && (
                    <div className="mt-1 text-[15px] font-medium text-[var(--i2-text)]">{p.translatedText}</div>
                  )}
                </article>
              ))}
              <div ref={streamEndRef} />
            </div>
          </section>
        )}

        {/* TAB 2: AI-Refined Transcript & Study Artifacts (Part 7 — strictly separate from Raw) */}
        {activeTab === 'refined' && (
          <section className="space-y-4">
            {!refinementBundle && refinedSegments.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--i2-border)] px-6 py-12 text-center">
                <Sparkles className="mx-auto mb-3 h-7 w-7 text-[var(--i2-text-secondary)]" />
                <h3 className="text-sm font-semibold">Post-Session AI Transcript Optimization</h3>
                <p className="mx-auto mt-1.5 max-w-md text-xs text-[var(--i2-text-secondary)]">
                  Restores natural punctuation, checks terminology, flags uncertain proper names, and creates an Executive Summary, Key Vocabulary, and Glossary — while keeping your Raw Transcript 100% immutable.
                </p>
                <button
                  type="button"
                  disabled={refining || segments.length === 0}
                  onClick={() => void handleOptimizeTranscript()}
                  className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--i2-text)] px-5 py-2.5 text-xs font-semibold text-[var(--i2-bg)] disabled:opacity-40"
                >
                  {refining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  <span>{refining ? 'Refining...' : 'Run AI Transcript Optimization'}</span>
                </button>
              </div>
            ) : (
              <>
                {refinementBundle?.executiveSummary && (
                  <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="mb-1.5 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        Executive Summary
                      </h3>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        AI-Generated · {refinementBundle.provider}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed">{refinementBundle.executiveSummary}</p>
                  </div>
                )}

                {keyVocabulary.length > 0 && (
                  <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        Key Vocabulary & Expressions
                      </h3>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        AI-Generated
                      </span>
                    </div>
                    <div className="divide-y divide-[var(--i2-border)]/60">
                      {keyVocabulary.map((v, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <div>
                            <span className="font-medium">{v.term}</span>
                            <span className="mx-2 text-[var(--i2-text-secondary)]">—</span>
                            <span>{v.translation}</span>
                            {v.note && <span className="ml-2 text-xs text-[var(--i2-text-secondary)]">({v.note})</span>}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleSaveToLanguageCenter(v.term, v.translation, otherLanguage, v.note)}
                            className="shrink-0 rounded-lg border border-[var(--i2-border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--i2-surface-elevated)]"
                          >
                            + Language Center
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {glossary.length > 0 && (
                  <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        Terminology Glossary
                      </h3>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        AI-Generated
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-sm">
                      {glossary.map((g, i) => (
                        <li key={i}>
                          <span className="font-medium">{g.term}:</span>{' '}
                          <span className="text-[var(--i2-text-secondary)]">{g.definition}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {refinementBundle?.learningNotes && (
                  <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="mb-1.5 flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        Learning Notes
                      </h3>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--i2-text-secondary)]">
                        AI-Generated
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-[var(--i2-text-secondary)]">
                      {refinementBundle.learningNotes}
                    </p>
                  </div>
                )}

                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                    Refined Bilingual Segments (Raw Preserved Separately)
                  </h3>
                  {segments.map((seg) => {
                    const ref = refinedByRawId.get(seg.id);
                    const flags = safeParseJson<string[]>(ref?.uncertainFlagsJson, []);
                    return (
                      <div key={seg.id} className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                        <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--i2-text-secondary)]">
                          <span>
                            {formatMs(seg.startMs)} · {seg.speakerLabel}
                          </span>
                          {flags.length > 0 && (
                            <span className="text-amber-600 dark:text-amber-400">
                              Uncertain: {flags.join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-[var(--i2-text-secondary)]">
                          {ref?.refinedSourceText || seg.sourceText}
                        </div>
                        <div className="mt-1 text-[15px] font-medium">
                          {ref?.refinedTranslatedText || seg.translatedText}
                        </div>
                        {ref?.terminologyNotes && (
                          <div className="mt-1.5 text-xs text-[var(--i2-text-secondary)]">
                            Note: {ref.terminologyNotes}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        )}

        {/* TAB 3: Bilingual PDF Generator & Audio-Linked Document Preview (Part 8) */}
        {activeTab === 'pdf' && (
          <section className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
              <h3 className="text-sm font-semibold">Generate Professional Bilingual PDF</h3>
              <p className="mt-1 text-xs text-[var(--i2-text-secondary)]">
                Supports Arabic RTL shaping, Chinese CJK, English, Devanagari, Hebrew, headers, page numbers, and optional AI sections.
              </p>

              <div className="mt-4 space-y-2">
                {PDF_LAYOUTS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setPdfLayout(l.id)}
                    className={`flex w-full items-start justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                      pdfLayout === l.id
                        ? 'border-[var(--i2-text)] bg-[var(--i2-surface-elevated)]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-bg)] hover:border-[var(--i2-text-secondary)]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">{l.title}</div>
                      <div className="mt-0.5 text-[11px] text-[var(--i2-text-secondary)]">{l.desc}</div>
                    </div>
                    {pdfLayout === l.id && <Check className="mt-0.5 h-4 w-4 shrink-0" />}
                  </button>
                ))}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfUseRefined}
                    disabled={refinedSegments.length === 0}
                    onChange={(e) => setPdfUseRefined(e.target.checked)}
                  />
                  <span>Use AI-Refined Text</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeSummary}
                    onChange={(e) => setPdfIncludeSummary(e.target.checked)}
                  />
                  <span>Executive Summary</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeVocab}
                    onChange={(e) => setPdfIncludeVocab(e.target.checked)}
                  />
                  <span>Key Vocabulary</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeGlossary}
                    onChange={(e) => setPdfIncludeGlossary(e.target.checked)}
                  />
                  <span>Terminology Glossary</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pdfIncludeNotes}
                    onChange={(e) => setPdfIncludeNotes(e.target.checked)}
                  />
                  <span>Learning Notes</span>
                </label>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={generatingPdf || !activeSession || segments.length === 0}
                  onClick={() => void handleGeneratePdf()}
                  className="inline-flex items-center gap-2 rounded-full bg-[var(--i2-text)] px-5 py-2.5 text-xs font-semibold text-[var(--i2-bg)] transition hover:opacity-90 disabled:opacity-40"
                >
                  {generatingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                  <span>{generatingPdf ? 'Rendering PDF...' : 'Generate Bilingual PDF'}</span>
                </button>

                {latestPdfUrl && (
                  <a
                    href={latestPdfUrl}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] px-4 py-2.5 text-xs font-medium hover:bg-[var(--i2-surface-elevated)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Latest PDF</span>
                  </a>
                )}

                {activeSession && segments.length > 0 && (
                  <a
                    href={`/api/interpreter/sessions/${encodeURIComponent(activeSession.id)}/preview-html?layout=${pdfLayout}&refined=${pdfUseRefined ? '1' : '0'}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] px-4 py-2.5 text-xs font-medium hover:bg-[var(--i2-surface-elevated)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Audio-Linked HTML View</span>
                  </a>
                )}
              </div>
            </div>

            {/* Generated PDFs List */}
            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
              <h3 className="text-sm font-semibold">Saved PDF Documents</h3>
              {documents.length === 0 ? (
                <p className="mt-4 text-xs text-[var(--i2-text-secondary)]">
                  No PDFs generated for this session yet.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--i2-border)]/70">
                  {documents.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{d.title}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--i2-text-secondary)] tabular-nums">
                          {d.layout} · {d.pageCount}p · {(d.byteSize / 1024).toFixed(1)} KB · {d.engine}
                        </div>
                      </div>
                      <a
                        href={`/api/interpreter/documents/${encodeURIComponent(d.id)}/download`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--i2-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--i2-surface-elevated)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>PDF</span>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 4: LiveKit Translation Sidecar (Part 10) */}
        {activeTab === 'livekit' && (
          <section className="grid gap-5 lg:grid-cols-[1fr_1.3fr]">
            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">LiveKit Real-Time Translation Sidecar</h3>
                <span className="text-xs text-[var(--i2-text-secondary)]">{lkStatus}</span>
              </div>
              <p className="mt-1 text-xs text-[var(--i2-text-secondary)]">
                Subscribes independently to each remote speaker&apos;s audio track (never mixes speakers), deduplicates translations per (speaker, target language), and broadcasts captions over LiveKit data channel.
              </p>

              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="mb-1 block text-[var(--i2-text-secondary)]">LiveKit Server URL (wss://...)</label>
                  <input
                    type="text"
                    value={lkUrl}
                    onChange={(e) => setLkUrl(e.target.value)}
                    placeholder="wss://livekit.yourdomain.com"
                    className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[var(--i2-text-secondary)]">Room Access Token</label>
                  <input
                    type="password"
                    value={lkToken}
                    onChange={(e) => setLkToken(e.target.value)}
                    placeholder="Short-lived LiveKit JWT room token"
                    className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--i2-text-secondary)]">My Listening Language:</span>
                  <button
                    type="button"
                    onClick={() => setLangModalTarget('livekit')}
                    className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-1.5 font-medium"
                  >
                    {langByCode.get(lkTargetLang)?.nameNative || lkTargetLang.toUpperCase()} ({lkTargetLang.toUpperCase()})
                  </button>
                </div>

                <div className="flex gap-2 pt-2">
                  {lkStatus !== 'connected' ? (
                    <button
                      type="button"
                      onClick={() => void handleConnectLiveKit()}
                      className="flex-1 rounded-full bg-[var(--i2-text)] py-2 text-xs font-semibold text-[var(--i2-bg)]"
                    >
                      Connect Translation Sidecar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => lkSidecarRef.current?.disconnect()}
                      className="flex-1 rounded-full bg-red-600 py-2 text-xs font-semibold text-white"
                    >
                      Disconnect Sidecar
                    </button>
                  )}
                </div>
                {lkDetail && <div className="text-[11px] text-[var(--i2-text-secondary)]">{lkDetail}</div>}
              </div>

              {lkParticipants.length > 0 && (
                <div className="mt-4 border-t border-[var(--i2-border)] pt-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-secondary)]">
                    Subscribed Remote Audio Tracks
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {lkParticipants.map((p) => (
                      <li key={p.identity} className="flex items-center justify-between">
                        <span>{p.name}</span>
                        <span className="text-[11px] text-[var(--i2-text-secondary)]">
                          {p.deduplicated ? 'Shared stream (deduped)' : 'Dedicated stream'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
              <h3 className="text-sm font-semibold">Live Call Data-Channel Captions</h3>
              <div className="mt-3 max-h-80 space-y-2.5 overflow-y-auto">
                {lkCaptions.length === 0 ? (
                  <p className="text-xs text-[var(--i2-text-secondary)]">
                    Translated call captions from subscribed speakers will appear here in real time.
                  </p>
                ) : (
                  lkCaptions.map((c, idx) => (
                    <div key={idx} className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-3">
                      <div className="text-[11px] text-[var(--i2-text-secondary)]">
                        {c.participantName} · {c.sourceLanguage.toUpperCase()} → {c.targetLanguage.toUpperCase()}
                      </div>
                      <div className="mt-1 text-xs text-[var(--i2-text-secondary)]">{c.sourceText}</div>
                      <div className="mt-0.5 text-sm font-medium">{c.translatedText}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Slide-Over Archive Drawer (Part 9.5) */}
      {showArchive && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
          onClick={() => setShowArchive(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-[var(--i2-border)] bg-[var(--i2-surface)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--i2-border)] px-5 py-4">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[var(--i2-text-secondary)]" />
                <h2 className="text-sm font-semibold">Session Archive</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowArchive(false)}
                className="rounded-lg p-1 text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 border-b border-[var(--i2-border)] p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-secondary)]" />
                <input
                  type="text"
                  value={archiveSearch}
                  onChange={(e) => {
                    setArchiveSearch(e.target.value);
                    void fetchArchive(e.target.value, archiveModeFilter);
                  }}
                  placeholder="Search session titles or transcripts..."
                  className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] py-2 pl-9 pr-3 text-xs outline-none"
                />
              </div>
              <select
                value={archiveModeFilter}
                onChange={(e) => {
                  setArchiveModeFilter(e.target.value);
                  void fetchArchive(archiveSearch, e.target.value);
                }}
                className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 py-1.5 text-xs"
              >
                <option value="all">All Modes</option>
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.labelZh})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 divide-y divide-[var(--i2-border)]/70 overflow-y-auto px-4">
              {archiveSessions.length === 0 && (
                <div className="py-12 text-center text-xs text-[var(--i2-text-secondary)]">
                  No archived interpreter sessions yet.
                </div>
              )}
              {archiveSessions.map((s) => (
                <div key={s.id} className="py-3.5">
                  {renamingSessionId === s.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        className="flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1 text-xs"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSession(s.id)}
                        className="rounded-lg bg-[var(--i2-text)] px-2.5 py-1 text-xs text-[var(--i2-bg)]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingSessionId(null)}
                        className="text-xs text-[var(--i2-text-secondary)]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleOpenArchiveSession(s.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5 truncate text-xs font-semibold">
                          <span className="truncate">{s.title}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-secondary)]" />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--i2-text-secondary)] tabular-nums">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {s.startedAt.slice(0, 16).replace('T', ' ')}
                          </span>
                          <span>·</span>
                          <span>
                            {s.myLanguage.toUpperCase()} ↔ {s.otherLanguage.toUpperCase()}
                          </span>
                          <span>·</span>
                          <span>{s.segmentCount || 0} segs</span>
                          {s.hasRecording && <span>· Audio</span>}
                          {s.hasRefined && <span>· AI-Refined</span>}
                        </div>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingSessionId(s.id);
                            setRenameDraft(s.title);
                          }}
                          className="rounded px-1.5 py-1 text-[11px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface-elevated)] hover:text-[var(--i2-text)]"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSession(s.id)}
                          className="rounded p-1 text-[var(--i2-text-secondary)] hover:text-red-500"
                          title="Delete session"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* Searchable 74-Language Selector Modal */}
      <LanguageSelectorModal
        open={langModalTarget !== null}
        title={
          langModalTarget === 'my'
            ? 'Select My Language'
            : langModalTarget === 'other'
              ? 'Select Other Language'
              : 'Select Listening Language (LiveKit)'
        }
        languages={capabilities?.languages || []}
        selectedCode={
          langModalTarget === 'my'
            ? myLanguage
            : langModalTarget === 'other'
              ? otherLanguage
              : lkTargetLang
        }
        availability={capabilities?.availability}
        onSelect={(code) => {
          if (langModalTarget === 'my') setMyLanguage(code);
          else if (langModalTarget === 'other') setOtherLanguage(code);
          else if (langModalTarget === 'livekit') setLkTargetLang(code);
        }}
        onClose={() => setLangModalTarget(null)}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--i2-border)] bg-[var(--i2-text)] px-4 py-2 text-xs font-medium text-[var(--i2-bg)] shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
};

export default OneInterpreter;

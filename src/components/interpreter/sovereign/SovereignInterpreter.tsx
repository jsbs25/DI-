/**
 * ONE 独一智声 · Sovereign 3-Mode Simultaneous Interpreter Workspace
 *
 * Strictly focused on the 3 core user modes:
 *  1. 实时翻译 (Real-Time Simultaneous Translation): Global multilingual auto-detection,
 *     centered high-contrast large bilingual captions with LocalAgreement-2 anti-flicker lock,
 *     and Dual-Speed Fusion (millisecond streaming captions + semantic clause voice).
 *  2. 课堂开会 (Classroom & Meeting Studio): Teacher/Host vs. Student/Participant roles,
 *     live self-evolving knowledge outline, dynamic glossary memory, "Ask This Class" copilot,
 *     and one-click Publication-Grade PDF Knowledge Dossier synthesis.
 *  3. 通话 (Two-Way Call Interpretation): Split near/far tracks, remote QR companion room,
 *     system/tab call audio capture, and call brief PDF export.
 *
 * Visual Language: EARTH ONE Ceramic Light (#F6F5F1) × Obsidian Dark (#0E0F12) × Cinnabar Seal (#D94221).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BookmarkPlus,
  FileText,
  GraduationCap,
  Headphones,
  History,
  Keyboard,
  Languages,
  Loader2,
  Mic,
  Moon,
  Pause,
  PhoneCall,
  Play,
  Send,
  SlidersHorizontal,
  Square,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import type { AudioControlState, InterpreterSegment, LivePartialState } from '../../../services/interpreter/types.ts';
import {
  InterpreterAudioEngine,
  supportsSystemAudioCapture,
} from '../../../services/interpreter/audioEngine.ts';
import { advanceLocalAgreement } from '../../../services/interpreter/localAgreement.ts';
import { oneToast } from '../../ui/interactions.tsx';
import { createKnowledgeLink, oneCoreBus, recordPerfMetric } from '../../../core/unifiedCore.ts';
import {
  GLOBAL_LANGUAGES,
  TARGET_LANGUAGES,
  findLangLabel,
  formatMmSs,
  isRtlCode,
  sovereignInterpreterFetch,
  type ClassroomSubMode,
  type LiveOutlinePoint,
  type SovereignCaptionItem,
  type SovereignCoreMode,
  type SovereignEngineInfo,
  type SpeakerRoleKey,
  type UserGlossaryItem,
} from './types.ts';
import { SovereignClassroomStage } from './SovereignClassroomStage.tsx';
import { SovereignCallStage } from './SovereignCallStage.tsx';
import { SovereignDossierModal } from './SovereignDossierModal.tsx';

export interface SovereignInterpreterProps {
  lang?: Language;
  pinkTheme?: boolean;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  onNavigateHome?: () => void;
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
  { id: 'classroom', label: '课堂开会', icon: GraduationCap },
  { id: 'call', label: '通话', icon: PhoneCall },
];

function toBcp47Lang(code: string, arabicDialect: 'msa' | 'jordanian' | 'levantine'): string {
  switch (code) {
    case 'zh':
      return 'zh-CN';
    case 'en':
      return 'en-US';
    case 'ar':
      return arabicDialect === 'jordanian' ? 'ar-JO' : arabicDialect === 'levantine' ? 'ar-LB' : 'ar-SA';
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
  theme = 'light',
  onToggleTheme,
  onNavigateHome,
}) => {
  const isDark = theme === 'dark';

  // Core 3 Modes
  const [coreMode, setCoreMode] = useState<SovereignCoreMode>('realtime');
  const [classroomSubMode, setClassroomSubMode] = useState<ClassroomSubMode>('classroom');

  // Language State (Global Auto-Detection default)
  const [sourceLang, setSourceLang] = useState<string>('auto');
  const [targetLang, setTargetLang] = useState<string>('zh');
  const [callCounterpartLang, setCallCounterpartLang] = useState<string>('en');

  // Dual-Speed Fusion & Audio Settings
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [earbudMode, setEarbudMode] = useState<boolean>(false);
  const [arabicDialect, setArabicDialect] = useState<'msa' | 'jordanian' | 'levantine'>('jordanian');
  const [firstPartialMs, setFirstPartialMs] = useState<number | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1.08);
  const [tone, setTone] = useState<'natural' | 'formal' | 'casual'>('natural');
  const [noisyRoomMode, setNoisyRoomMode] = useState<boolean>(true);
  const [audioSource, setAudioSource] = useState<'mic' | 'system'>('mic');
  const canSystemAudio = useMemo(() => supportsSystemAudioCapture(), []);

  // Session & Streaming State
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'text-only'>('idle');
  const [isPaused, setIsPaused] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Captions & LocalAgreement-2 Anti-Flicker Tracking
  const [segments, setSegments] = useState<SovereignCaptionItem[]>([]);
  const [livePartial, setLivePartial] = useState<SovereignCaptionItem | null>(null);
  const laTrackerRef = useRef<{ segId: string; prevText: string; prevStable: string }>({
    segId: '',
    prevText: '',
    prevStable: '',
  });

  // Classroom / Meeting Speaker Role & Self-Learning Context State
  const [activeSpeakerRole, setActiveSpeakerRole] = useState<SpeakerRoleKey>('teacher');
  const [topicHint, setTopicHint] = useState<string>('');
  const [outlinePoints, setOutlinePoints] = useState<LiveOutlinePoint[]>([]);
  const [rollingSummary, setRollingSummary] = useState<string>('');
  const [evolvingOutline, setEvolvingOutline] = useState<boolean>(false);
  const [glossary, setGlossary] = useState<UserGlossaryItem[]>([]);
  const [engineInfo, setEngineInfo] = useState<SovereignEngineInfo | null>(null);

  // Quick Text Input & Drawers / Modals
  const [textOpen, setTextOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [textBusy, setTextBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<ArchivedSessionSummary[]>([]);
  const [dossierOpen, setDossierOpen] = useState(false);

  const engineRef = useRef<InterpreterAudioEngine | null>(null);
  const realtimeScrollRef = useRef<HTMLDivElement | null>(null);
  const lastEvolvedCountRef = useRef<number>(0);
  const speechFallbackRef = useRef<any>(null);
  const speechFallbackActiveRef = useRef<boolean>(false);
  const isPausedRef = useRef<boolean>(false);
  const elapsedSecRef = useRef<number>(0);
  const latestParamsRef = useRef({
    sourceLang,
    targetLang,
    arabicDialect,
    coreMode,
    classroomSubMode,
    activeSpeakerRole,
    tone,
    topicHint,
    rollingSummary,
    glossary,
    autoSpeak,
    playbackRate,
  });

  latestParamsRef.current = {
    sourceLang,
    targetLang,
    arabicDialect,
    coreMode,
    classroomSubMode,
    activeSpeakerRole,
    tone,
    topicHint,
    rollingSummary,
    glossary,
    autoSpeak,
    playbackRate,
  };
  isPausedRef.current = isPaused;
  elapsedSecRef.current = elapsedSec;

  const isRecording = engineStatus === 'live' || engineStatus === 'connecting' || engineStatus === 'reconnecting';

  // Sync default speaker role when toggling 大学课堂 / 商务会议
  useEffect(() => {
    if (coreMode === 'classroom') {
      setActiveSpeakerRole(classroomSubMode === 'classroom' ? 'teacher' : 'host');
    } else if (coreMode === 'call') {
      setActiveSpeakerRole('self');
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

  // Auto-scroll centered captions in Real-Time Translation mode
  useEffect(() => {
    if (coreMode !== 'realtime') return;
    const el = realtimeScrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [coreMode, segments.length, livePartial?.translatedText]);

  // Cleanup audio engine and Tier-3 speech fallback on unmount
  useEffect(() => {
    return () => {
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
    };
  }, []);

  const buildAudioControls = useCallback((): AudioControlState => ({
    playbackMode: 'translated_only',
    translatedVolume: autoSpeak ? 1 : 0,
    originalVolume: 0,
    autoPlay: autoSpeak,
    muted: !autoSpeak,
    outputDeviceId: '',
    inputDeviceId: '',
    playbackRate,
    noisyRoomMode,
    bargeInEnabled: true,
  }), [autoSpeak, playbackRate, noisyRoomMode]);

  // Push live audio control updates into running engine
  useEffect(() => {
    engineRef.current?.updateAudioControls(buildAudioControls());
  }, [buildAudioControls]);

  useEffect(() => {
    engineRef.current?.updateTranslationPreferences({
      tone,
      glossary: glossary.slice(0, 24).map((g) => ({ source: g.source, target: g.target })),
      contextSummary: [topicHint, rollingSummary].filter(Boolean).join(' | ').slice(0, 800),
    });
  }, [tone, glossary, topicHint, rollingSummary]);

  const roleToLabel = useCallback(
    (role: SpeakerRoleKey): string => {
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
          return '我方';
      }
    },
    [],
  );

  // Trigger Self-Learning Live Context & Outline Evolution
  const runContextEvolution = useCallback(
    async (currentSegments: SovereignCaptionItem[]) => {
      if (currentSegments.length === 0 || evolvingOutline) return;
      setEvolvingOutline(true);
      try {
        const res = await sovereignInterpreterFetch<{
          ok: boolean;
          evolved: {
            topicTitle: string;
            rollingSummary: string;
            outlinePoints: LiveOutlinePoint[];
            discoveredTerms: Array<{ source: string; target: string; note?: string }>;
          };
        }>('/api/interpreter/sovereign/evolve-context', {
          method: 'POST',
          body: JSON.stringify({
            mode: coreMode === 'classroom' ? classroomSubMode : coreMode,
            topicHint,
            targetLanguage: targetLang,
            glossary: glossary.slice(0, 24),
            segments: currentSegments.slice(-45).map((s) => ({
              speakerLabel: s.speakerLabel,
              sourceText: s.sourceText,
              translatedText: s.translatedText,
              startMs: s.startMs,
              sourceLanguage: s.sourceLanguage,
            })),
          }),
        });
        if (res?.evolved) {
          if (res.evolved.rollingSummary) setRollingSummary(res.evolved.rollingSummary);
          if (res.evolved.outlinePoints?.length) setOutlinePoints(res.evolved.outlinePoints);
          if (res.evolved.discoveredTerms?.length) {
            setGlossary((prev) => {
              const seen = new Set(prev.map((x) => x.source.toLowerCase()));
              const merged = [...prev];
              for (const t of res.evolved.discoveredTerms) {
                if (!seen.has(t.source.toLowerCase())) {
                  seen.add(t.source.toLowerCase());
                  merged.unshift({ source: t.source, target: t.target, note: t.note });
                }
              }
              return merged.slice(0, 60);
            });
          }
        }
      } catch {
        // non-blocking background evolution
      } finally {
        setEvolvingOutline(false);
      }
    },
    [coreMode, classroomSubMode, topicHint, targetLang, glossary, evolvingOutline],
  );

  // Auto-evolve classroom/meeting outline every 6 finalized segments
  useEffect(() => {
    if (coreMode !== 'classroom') return;
    if (segments.length >= 4 && segments.length - lastEvolvedCountRef.current >= 5) {
      lastEvolvedCountRef.current = segments.length;
      void runContextEvolution(segments);
    }
  }, [coreMode, segments, runContextEvolution]);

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

  const handleSpeakSegment = useCallback(
    async (seg: SovereignCaptionItem) => {
      const text = (seg.translatedText || seg.sourceText).trim();
      if (!text) return;
      try {
        const res = await sovereignInterpreterFetch<{ ok: boolean; audioBase64?: string; mimeType?: string }>(
          '/api/interpreter/tts',
          {
            method: 'POST',
            body: JSON.stringify({ text, targetLanguage: seg.targetLanguage || targetLang }),
          },
        );
        if (res?.ok && res.audioBase64 && engineRef.current) {
          await engineRef.current.playEncodedAudioBase64(res.audioBase64, res.mimeType || 'audio/wav');
          return;
        }
        if (res?.ok && res.audioBase64) {
          const audio = new Audio(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`);
          audio.playbackRate = playbackRate;
          await audio.play();
          return;
        }
      } catch {}
      speakBrowserFallback(text, seg.targetLanguage || targetLang);
    },
    [targetLang, playbackRate, speakBrowserFallback],
  );

  // Map UI 3 core modes to backend session mode
  const resolveBackendSessionMode = useCallback(() => {
    if (coreMode === 'classroom') return classroomSubMode;
    if (coreMode === 'call') return 'live_call';
    return 'face_to_face';
  }, [coreMode, classroomSubMode]);

  const ensureSessionCreated = useCallback(async (): Promise<string> => {
    if (sessionId) return sessionId;
    const backendMode = resolveBackendSessionMode();
    const defaultTitle =
      topicHint.trim() ||
      (coreMode === 'classroom'
        ? classroomSubMode === 'classroom'
          ? `课堂笔记 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
          : `会议纪要 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
        : coreMode === 'call'
          ? `跨语种通话 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
          : `实时同传 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);

    const res = await sovereignInterpreterFetch<{ session: { id: string } }>('/api/interpreter/sessions', {
      method: 'POST',
      body: JSON.stringify({
        title: defaultTitle,
        mode: backendMode,
        myLanguage: targetLang,
        otherLanguage: coreMode === 'call' ? callCounterpartLang : sourceLang === 'auto' ? 'en' : sourceLang,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        bidirectional: coreMode === 'call' || (coreMode === 'realtime' && sourceLang !== 'auto'),
        recordingConsentConfirmed: true,
      }),
    });
    const newId = res.session.id;
    setSessionId(newId);
    return newId;
  }, [sessionId, resolveBackendSessionMode, topicHint, coreMode, classroomSubMode, targetLang, callCounterpartLang, sourceLang]);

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
      const role: SpeakerRoleKey = p.coreMode === 'classroom' ? p.activeSpeakerRole : 'self';
      const nowMs = elapsedSecRef.current * 1000;

      setLivePartial({
        id: segId,
        direction: 'A',
        speakerId: 'spk_a',
        speakerLabel: roleToLabel(role),
        speakerRole: role,
        sourceLanguage: p.sourceLang,
        targetLanguage: p.targetLang,
        sourceText: cleaned,
        translatedText: '正在同步语义译出…',
        startMs: nowMs,
        endMs: nowMs + 1500,
        status: 'partial',
      });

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
            sourceLanguage: p.sourceLang,
            targetLanguage: p.targetLang,
            lane: 'semantic_speech',
            mode: p.coreMode === 'classroom' ? p.classroomSubMode : p.coreMode,
            tone: p.tone,
            contextSummary: [p.topicHint, p.rollingSummary].filter(Boolean).join(' | '),
            glossary: p.glossary.slice(0, 24),
            speakAudio: p.autoSpeak,
          }),
        });

        setLivePartial((cur) => (cur?.id === segId ? null : cur));

        if (res?.ok && res.translatedText) {
          const latencyMs = Math.max(80, Date.now() - startedAt);
          setFirstPartialMs(latencyMs);
          recordPerfMetric('interpreter.first_partial', latencyMs, true, { dialect: p.arabicDialect });

          const newSeg: SovereignCaptionItem = {
            id: segId,
            direction: 'A',
            speakerId: 'spk_a',
            speakerLabel: roleToLabel(role),
            speakerRole: role,
            sourceLanguage: res.detectedSourceLanguage || p.sourceLang,
            targetLanguage: p.targetLang,
            sourceText: res.cleanedSource || cleaned,
            translatedText: res.translatedText,
            startMs: nowMs,
            endMs: nowMs + 2500,
            status: 'finalized',
            provider: res.provider || 'Sovereign Voice Fallback',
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

          sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sid)}/segments`, {
            method: 'POST',
            body: JSON.stringify({
              id: segId,
              direction: 'A',
              speakerId: 'spk_a',
              speakerLabel: newSeg.speakerLabel,
              sourceLanguage: newSeg.sourceLanguage,
              targetLanguage: newSeg.targetLanguage,
              sourceText: newSeg.sourceText,
              translatedText: newSeg.translatedText,
              startMs: newSeg.startMs,
              endMs: newSeg.endMs,
              provider: newSeg.provider,
            }),
          }).catch(() => {});

          if (p.autoSpeak) {
            if (res.audioBase64) {
              const audio = new Audio(`data:${res.audioMimeType || 'audio/wav'};base64,${res.audioBase64}`);
              audio.playbackRate = p.playbackRate;
              audio.play().catch(() => speakBrowserFallback(res.translatedText, p.targetLang));
            } else {
              speakBrowserFallback(res.translatedText, p.targetLang);
            }
          }
        }
      } catch (err: any) {
        setLivePartial((cur) => (cur?.id === segId ? null : cur));
        setStatusMessage(String(err?.message || '翻译暂缓，请继续说话或使用下方文字速译'));
      }
    },
    [roleToLabel, speakBrowserFallback],
  );

  const startSpeechFallback = useCallback(
    (sid: string): boolean => {
      // Stop any active WS engine first so audio capture doesn't conflict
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

        rec.onresult = (event: any) => {
          if (!speechFallbackActiveRef.current || isPausedRef.current) return;
          let interim = '';
          let finalText = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const transcript = String(res?.[0]?.transcript || '');
            if (res.isFinal) {
              finalText += transcript;
            } else {
              interim += transcript;
            }
          }
          if (interim.trim()) {
            const cur = latestParamsRef.current;
            const role: SpeakerRoleKey = cur.coreMode === 'classroom' ? cur.activeSpeakerRole : 'self';
            setAudioLevel(0.45);
            setLivePartial({
              id: 'speech_interim',
              direction: 'A',
              speakerId: 'spk_a',
              speakerLabel: roleToLabel(role),
              speakerRole: role,
              sourceLanguage: cur.sourceLang,
              targetLanguage: cur.targetLang,
              sourceText: interim.trim(),
              translatedText: '正在聆听并实时语义译出…',
              startMs: elapsedSecRef.current * 1000,
              endMs: Date.now(),
              status: 'partial',
            });
          }
          if (finalText.trim()) {
            setAudioLevel(0.15);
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
              // Brief retry if browser requires cooldown between restarts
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
        setStatusMessage('智能语音同传已就绪 · 开口说话即可实时翻译（也支持下方文字输入）');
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

  const handleStartSession = async () => {
    if (isRecording) {
      await handleStopSession();
      return;
    }

    stopSpeechFallback();
    setStatusMessage('正在唤醒独一智声引擎…');
    setEngineStatus('connecting');
    try {
      const sid = await ensureSessionCreated();
      const roleForStart: SpeakerRoleKey =
        coreMode === 'classroom'
          ? activeSpeakerRole
          : coreMode === 'call'
            ? 'self'
            : 'self';

      const engine = new InterpreterAudioEngine(
        {
          onStatusChange: (status, detail) => {
            if (speechFallbackActiveRef.current) return;
            setEngineStatus(status);
            if (detail) setStatusMessage(detail);
            else if (status === 'live') setStatusMessage('双速同传已就绪');
            else if (status === 'idle') setStatusMessage('');
          },
          onRouteResolved: (route) => {
            if (speechFallbackActiveRef.current) return;
            if (route.providerLabel) {
              setStatusMessage(`已连接 · ${route.providerLabel}`);
            }
          },
          onPartial: (partial: LivePartialState) => {
            const tracker = laTrackerRef.current;
            const prevText = tracker.segId === partial.segmentId ? tracker.prevText : '';
            const prevStable = tracker.segId === partial.segmentId ? tracker.prevStable : '';
            const nextTr = partial.translatedText || '';
            const la = advanceLocalAgreement(prevText, prevStable, nextTr, false);
            laTrackerRef.current = {
              segId: partial.segmentId,
              prevText: nextTr,
              prevStable: la.stable,
            };

            const inferredRole: SpeakerRoleKey =
              coreMode === 'classroom'
                ? partial.channel === 'B'
                  ? classroomSubMode === 'classroom'
                    ? 'student'
                    : 'participant'
                  : activeSpeakerRole
                : coreMode === 'call'
                  ? partial.channel === 'B'
                    ? 'remote'
                    : 'self'
                  : partial.channel === 'B'
                    ? 'remote'
                    : 'self';

            setLivePartial({
              id: partial.segmentId,
              direction: partial.channel,
              speakerId: partial.speakerId || (partial.channel === 'B' ? 'spk_b' : 'spk_a'),
              speakerLabel: roleToLabel(inferredRole),
              speakerRole: inferredRole,
              sourceLanguage: partial.sourceLanguage || sourceLang,
              targetLanguage: partial.targetLanguage || targetLang,
              sourceText: partial.sourceText || '',
              translatedText: la.full,
              stablePrefix: la.stable,
              draftSuffix: la.draft,
              startMs: partial.startMs || elapsedSec * 1000,
              endMs: Date.now(),
              status: 'partial',
            });
          },
          onSegmentFinalized: (seg: InterpreterSegment) => {
            laTrackerRef.current = { segId: '', prevText: '', prevStable: '' };
            setLivePartial((cur) => (cur?.id === seg.id ? null : cur));
            const inferredRole: SpeakerRoleKey =
              coreMode === 'classroom'
                ? seg.direction === 'B'
                  ? classroomSubMode === 'classroom'
                    ? 'student'
                    : 'participant'
                  : activeSpeakerRole
                : coreMode === 'call'
                  ? seg.direction === 'B'
                    ? 'remote'
                    : 'self'
                  : seg.direction === 'B'
                    ? 'remote'
                    : 'self';

            const item: SovereignCaptionItem = {
              id: seg.id,
              direction: seg.direction,
              speakerId: seg.speakerId || 'spk_a',
              speakerLabel: roleToLabel(inferredRole),
              speakerRole: inferredRole,
              sourceLanguage: seg.sourceLanguage || sourceLang,
              targetLanguage: seg.targetLanguage || targetLang,
              sourceText: seg.sourceText,
              translatedText: seg.translatedText,
              startMs: seg.startMs,
              endMs: seg.endMs,
              status: 'finalized',
              provider: seg.provider,
            };

            setSegments((prev) => {
              const idx = prev.findIndex((x) => x.id === item.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = { ...next[idx], ...item, bookmarkKind: next[idx].bookmarkKind };
                return next;
              }
              return [...prev, item];
            });
            oneCoreBus.emit('one:translation:segment', {
              sourceText: item.sourceText,
              translatedText: item.translatedText,
              sourceLang: item.sourceLanguage,
              targetLang: item.targetLanguage,
              dialect: arabicDialect,
              firstPartialMs: firstPartialMs ?? undefined,
            });
          },
          onAudioLevel: (lvl) => setAudioLevel(lvl),
          onLatencyMetric: (metric: any) => {
            const ms = Number(metric?.firstPartialMs ?? metric?.latencyMs ?? metric?.ms ?? 0);
            if (ms > 0 && Number.isFinite(ms)) {
              setFirstPartialMs(Math.round(ms));
              recordPerfMetric('interpreter.first_partial', ms, false, { dialect: arabicDialect });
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

      const dialectInstruction =
        arabicDialect === 'jordanian'
          ? 'Arabic accent profile: Jordanian / Ammani colloquial & MSA mixed (preserve Jordanian idioms like هسّا / شو / بدي / يعطيك العافية).'
          : arabicDialect === 'levantine'
            ? 'Arabic accent profile: Levantine colloquial & MSA mixed (Syria/Lebanon/Jordan/Palestine natural speech).'
            : 'Arabic accent profile: Modern Standard Arabic (MSA / الفصحى).';
      engine.updateTranslationPreferences({
        tone,
        glossary: glossary.slice(0, 24).map((g) => ({ source: g.source, target: g.target })),
        contextSummary: [dialectInstruction, topicHint, rollingSummary].filter(Boolean).join(' | ').slice(0, 900),
      });
      engine.unlockAudio();
      engineRef.current = engine;

      const isBidirectional = coreMode === 'call' || (coreMode === 'realtime' && sourceLang !== 'auto');
      const channelASrc = coreMode === 'call' ? targetLang : sourceLang;
      const channelATgt = coreMode === 'call' ? callCounterpartLang : targetLang;

      const started = await engine.start({
        sessionId: sid,
        channelA: {
          sourceLanguage: channelASrc,
          targetLanguage: channelATgt,
          speakerId: 'spk_a',
          speakerLabel: roleToLabel(roleForStart),
        },
        channelB: isBidirectional
          ? {
              sourceLanguage: coreMode === 'call' ? callCounterpartLang : targetLang,
              targetLanguage: coreMode === 'call' ? targetLang : sourceLang === 'auto' ? 'en' : sourceLang,
              speakerId: 'spk_b',
              speakerLabel: coreMode === 'call' ? '对方' : '对方',
            }
          : undefined,
        bidirectional: isBidirectional,
        preferProvider: 'gemini',
        pipelineVersion: 'v3',
        engineMode: 'v3',
        classroomTopic: topicHint,
        audioSource: coreMode === 'call' ? audioSource : 'mic',
        onAudioSourceNotice: (notice, actual) => {
          setAudioSource(actual);
          oneToast(notice);
        },
      });

      if (!started.ok && !speechFallbackActiveRef.current) {
        const msg = started.error || '麦克风或语音通道启动失败';
        const isPermissionDenied = /permission|denied|notallowed|麦克风权限|拒绝/i.test(msg);
        if (!isPermissionDenied) {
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

  const handleStopSession = async () => {
    stopSpeechFallback();
    try {
      engineRef.current?.stop();
    } catch {}
    engineRef.current = null;
    setEngineStatus('idle');
    setIsPaused(false);
    setAudioLevel(0);
    setLivePartial(null);
    setStatusMessage('');
    if (sessionId) {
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
    if (engineRef.current) {
      engineRef.current.setPaused(next);
    }
    if (speechFallbackActiveRef.current && speechFallbackRef.current) {
      try {
        if (next) {
          speechFallbackRef.current.stop();
        } else {
          speechFallbackRef.current.start();
        }
      } catch {}
    }
  };

  // Switch between the 3 core modes cleanly
  const handleSwitchMode = async (nextMode: SovereignCoreMode) => {
    if (nextMode === coreMode) return;
    if (isRecording) {
      await handleStopSession();
    }
    setCoreMode(nextMode);
    setSessionId(null);
    setSegments([]);
    setLivePartial(null);
    setOutlinePoints([]);
    setRollingSummary('');
    setElapsedSec(0);
    lastEvolvedCountRef.current = 0;
  };

  // Dual-Speed Text Translation (works instantaneously even without mic!)
  const handleTranslateText = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = textDraft.trim();
    if (!text || textBusy) return;
    setTextBusy(true);
    try {
      const sid = await ensureSessionCreated();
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
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          lane: 'semantic_speech',
          mode: coreMode === 'classroom' ? classroomSubMode : coreMode,
          tone,
          contextSummary: [topicHint, rollingSummary].filter(Boolean).join(' | '),
          glossary: glossary.slice(0, 24),
          speakAudio: autoSpeak,
        }),
      });
      if (res?.ok && res.translatedText) {
        const nowMs = elapsedSec * 1000 || segments.length * 4000;
        const role: SpeakerRoleKey =
          coreMode === 'classroom' ? activeSpeakerRole : 'self';
        const segId = `seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const newSeg: SovereignCaptionItem = {
          id: segId,
          direction: 'A',
          speakerId: 'spk_a',
          speakerLabel: roleToLabel(role),
          speakerRole: role,
          sourceLanguage: res.detectedSourceLanguage || sourceLang,
          targetLanguage: targetLang,
          sourceText: res.cleanedSource || text,
          translatedText: res.translatedText,
          startMs: nowMs,
          endMs: nowMs + 3000,
          status: 'finalized',
          provider: res.provider,
        };
        setSegments((prev) => [...prev, newSeg]);
        setTextDraft('');

        // Persist segment to backend session so PDF Dossier always sees it!
        sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sid)}/segments`, {
          method: 'POST',
          body: JSON.stringify({
            id: segId,
            direction: 'A',
            speakerId: 'spk_a',
            speakerLabel: newSeg.speakerLabel,
            sourceLanguage: newSeg.sourceLanguage,
            targetLanguage: newSeg.targetLanguage,
            sourceText: newSeg.sourceText,
            translatedText: newSeg.translatedText,
            startMs: newSeg.startMs,
            endMs: newSeg.endMs,
            provider: res.provider,
          }),
        }).catch(() => {});

        if (autoSpeak) {
          if (res.audioBase64) {
            const audio = new Audio(`data:${res.audioMimeType || 'audio/wav'};base64,${res.audioBase64}`);
            audio.playbackRate = playbackRate;
            audio.play().catch(() => speakBrowserFallback(res.translatedText, targetLang));
          } else {
            speakBrowserFallback(res.translatedText, targetLang);
          }
        }
      }
    } catch (err: any) {
      oneToast(String(err?.message || '翻译失败，请稍后重试'));
    } finally {
      setTextBusy(false);
    }
  };

  // Toggle Teacher/Student role on an individual Classroom/Meeting segment & persist to SQLite
  const handleToggleSegmentRole = (segId: string) => {
    const primary: SpeakerRoleKey = classroomSubMode === 'classroom' ? 'teacher' : 'host';
    const secondary: SpeakerRoleKey = classroomSubMode === 'classroom' ? 'student' : 'participant';
    let nextLabel = '';
    setSegments((prev) =>
      prev.map((s) => {
        if (s.id !== segId) return s;
        const nextRole = s.speakerRole === primary ? secondary : primary;
        nextLabel = roleToLabel(nextRole);
        return { ...s, speakerRole: nextRole, speakerLabel: nextLabel };
      }),
    );
    if (sessionId && nextLabel) {
      sovereignInterpreterFetch(
        `/api/interpreter/sessions/${encodeURIComponent(sessionId)}/segments/${encodeURIComponent(segId)}/speaker`,
        {
          method: 'PATCH',
          body: JSON.stringify({ speakerLabel: nextLabel }),
        },
      ).catch(() => {});
    }
  };

  // Rapid Bookmarking (划重点 / 记问答 / 记待办)
  const handleBookmarkSegment = async (segId: string, kind: 'highlight' | 'question' | 'action') => {
    const targetSeg = segments.find((s) => s.id === segId);
    if (!targetSeg) return;
    setSegments((prev) => prev.map((s) => (s.id === segId ? { ...s, bookmarkKind: kind } : s)));
    const label = kind === 'highlight' ? '已划为老师重点' : kind === 'question' ? '已记为师生问答' : '已记为待办行动';
    oneToast(label);

    if (sessionId) {
      sovereignInterpreterFetch(`/api/interpreter/sessions/${encodeURIComponent(sessionId)}/bookmarks`, {
        method: 'POST',
        body: JSON.stringify({
          segmentId: segId,
          timestampMs: targetSeg.startMs,
          kind,
          note: (targetSeg.translatedText || targetSeg.sourceText).slice(0, 120),
        }),
      }).catch(() => {});
    }
  };

  // Add custom term into persistent self-learning glossary
  const handleAddGlossaryTerm = async (source: string, target: string) => {
    setGlossary((prev) => [{ source, target }, ...prev.filter((g) => g.source !== source)]);
    oneToast(`术语「${source} → ${target}」已生效`);
    sovereignInterpreterFetch('/api/interpreter/sovereign/glossary', {
      method: 'POST',
      body: JSON.stringify({ source, target, domainTag: coreMode }),
    }).catch(() => {});
  };

  // Load persisted session history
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
      } else if (arch.mode === 'live_call') {
        setCoreMode('call');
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
      setSegments(loaded);
      setHistoryOpen(false);
      oneToast(`已载入历史记录（${loaded.length} 段）`);
    } catch (err: any) {
      oneToast(String(err?.message || '读取历史记录失败'));
    }
  };

  const handleSwapLanguages = () => {
    if (coreMode === 'call') {
      const prevTgt = targetLang;
      setTargetLang(callCounterpartLang);
      setCallCounterpartLang(prevTgt);
      return;
    }
    if (sourceLang === 'auto') {
      setSourceLang(targetLang);
      setTargetLang(targetLang === 'zh' ? 'en' : 'zh');
    } else {
      const prevSrc = sourceLang;
      setSourceLang(targetLang);
      setTargetLang(prevSrc);
    }
  };

  const realtimeItems = livePartial ? [...segments, livePartial] : segments;
  const micScale = isRecording && !isPaused ? 1 + Math.min(0.22, audioLevel * 1.1) : 1;

  return (
    <div className="h-full w-full flex flex-col overflow-hidden select-none bg-[var(--nh-canvas)] text-[var(--nh-ink)] transition-colors duration-200">
      {/* Top Bar: Precision Cold-White Neural Relay Header */}
      <header className="h-14 px-3 sm:px-6 border-b border-[var(--nh-border)] bg-[var(--nh-surface)] flex items-center justify-between gap-3 sm:gap-6 shrink-0">
        {/* Zone 1: Back + Clean Single-Line Wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              className="min-h-[38px] min-w-[38px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <span className="text-[14px] font-semibold tracking-tight text-[var(--nh-ink)] whitespace-nowrap shrink-0">
            实时翻译 · 声学中枢
          </span>
        </div>

        {/* Zone 2: 3 Core Focused Modes */}
        <nav
          aria-label="翻译核心模式"
          className="flex items-center gap-1 p-1 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] shrink-0"
        >
          {MODE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = coreMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSwitchMode(item.id)}
                className={`min-h-[32px] px-3 sm:px-4 py-1 rounded-md text-xs sm:text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--nh-signal)] text-white font-semibold'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Compact Utility Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !earbudMode;
              setEarbudMode(next);
              if (next) setAutoSpeak(true);
              oneToast(next ? '已开启耳机同传输出模式' : '已切换为扬声器模式');
            }}
            aria-label="耳机输出模式"
            title="耳机输出模式"
            className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              earbudMode
                ? 'border-[var(--nh-signal)] bg-[var(--nh-signal)] text-white font-semibold'
                : 'border-transparent text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
            }`}
          >
            <Headphones className="w-4 h-4" />
            <span className="hidden md:inline">{earbudMode ? '耳机同传' : '耳机'}</span>
          </button>
          <button
            type="button"
            onClick={openHistoryDrawer}
            aria-label="历史归档与 PDF 讲义"
            className="min-h-[36px] px-2.5 sm:px-3 rounded-lg text-xs font-medium text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <History className="w-4 h-4" />
            <span className="hidden sm:inline">归档</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="引擎与语音偏好"
            className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Neural Acoustic Telemetry & Dialect Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-1.5 border-b border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[11px] text-[var(--nh-ink-muted)] shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-[var(--nh-ink)] mr-1">阿语口音</span>
          {(
            [
              { id: 'msa', label: '标准阿语 MSA' },
              { id: 'jordanian', label: '约旦口音' },
              { id: 'levantine', label: '黎凡特口音' },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setArabicDialect(d.id)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                arabicDialect === d.id
                  ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] border border-[var(--nh-signal-border)]'
                  : 'border border-transparent hover:text-[var(--nh-ink)]'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 nh-mono">
          {isRecording && !isPaused && (
            <span className="inline-flex items-center gap-1 text-[var(--nh-signal)] font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--nh-signal)]" />
              LIVE · {formatMmSs(elapsedSec * 1000)}
            </span>
          )}
          {isRecording && !isPaused && <span aria-hidden="true">·</span>}
          <span>VAD 流式分块</span>
          {firstPartialMs !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--nh-signal)]">首词 {firstPartialMs}ms</span>
            </>
          )}
        </div>
      </div>

      {/* Main Content Stage (Strictly Mode-Specific) */}
      {coreMode === 'classroom' ? (
        <SovereignClassroomStage
          subMode={classroomSubMode}
          onChangeSubMode={setClassroomSubMode}
          topicHint={topicHint}
          onChangeTopicHint={setTopicHint}
          segments={segments}
          livePartial={livePartial}
          activeSpeakerRole={activeSpeakerRole}
          onSelectActiveRole={setActiveSpeakerRole}
          onToggleSegmentRole={handleToggleSegmentRole}
          onBookmarkSegment={handleBookmarkSegment}
          onSpeakSegment={handleSpeakSegment}
          outlinePoints={outlinePoints}
          rollingSummary={rollingSummary}
          glossary={glossary}
          onAddGlossaryTerm={handleAddGlossaryTerm}
          onRefreshOutline={() => runContextEvolution(segments)}
          evolvingOutline={evolvingOutline}
          onOpenDossier={() => setDossierOpen(true)}
          isRecording={isRecording}
          targetLanguage={targetLang}
          isDark={isDark}
        />
      ) : coreMode === 'call' ? (
        <SovereignCallStage
          sessionId={sessionId}
          segments={segments}
          livePartial={livePartial}
          isRecording={isRecording}
          elapsedSec={elapsedSec}
          audioSource={audioSource}
          canSystemAudio={canSystemAudio}
          onChangeAudioSource={setAudioSource}
          onSpeakSegment={handleSpeakSegment}
          onOpenDossier={() => setDossierOpen(true)}
          isDark={isDark}
        />
      ) : (
        /* Mode 1: Real-Time Simultaneous Translation — Cold-White Acoustic Relay */
        <main
          ref={realtimeScrollRef}
          className={`flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 select-text ${
            realtimeItems.length === 0 ? 'nh-grid-surface' : ''
          }`}
        >
          <div className="max-w-3xl mx-auto">
            {realtimeItems.length === 0 ? (
              <div className="py-16 sm:py-24 text-center space-y-4">
                <div className="nh-mono text-xs font-medium tracking-[0.14em] uppercase text-[var(--nh-signal)]">
                  ACOUSTIC NEURAL RELAY · 实时同声传译
                </div>
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--nh-ink)] text-balance leading-tight">
                  开口即听懂，语义即同传
                </h1>
                <p className="text-sm text-[var(--nh-ink-muted)] max-w-xl mx-auto leading-relaxed">
                  自动辨识中、英、阿、日、韩、法、西、俄等多语种。毫秒级稳态防抖字幕叠加语义断句自然语音播报。
                </p>
                {statusMessage && (
                  <p className="text-xs text-[var(--nh-signal)] pt-1">{statusMessage}</p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[var(--nh-border)]">
                {realtimeItems.map((seg) => {
                  const isPartial = seg.status === 'partial';
                  return (
                    <article key={seg.id} className="py-6 first:pt-1">
                      <div className="flex items-center justify-between gap-3 mb-2 text-xs text-[var(--nh-ink-muted)]">
                        <div className="flex items-center gap-2">
                          <span>{findLangLabel(seg.sourceLanguage)}</span>
                          <span aria-hidden="true">→</span>
                          <span className="text-[var(--nh-signal)] font-medium">{findLangLabel(seg.targetLanguage)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="nh-mono">{formatMmSs(seg.startMs)}</span>
                        </div>
                        {!isPartial && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                oneCoreBus.emit('one:vocab:captured', {
                                  word: seg.sourceText.slice(0, 80),
                                  meaning: seg.translatedText.slice(0, 120),
                                  dialect: arabicDialect,
                                  sourceModule: 'interpreter',
                                  sourceId: seg.id,
                                });
                                void createKnowledgeLink({
                                  sourceType: 'translation',
                                  sourceId: seg.id,
                                  sourceLabel: seg.sourceText.slice(0, 80),
                                  targetType: 'vocab',
                                  targetId: `vocab_${seg.id}`,
                                  targetLabel: seg.translatedText.slice(0, 80),
                                  relation: 'translated_from',
                                });
                                oneToast('已同步到语言中心学习词库');
                              }}
                              className="p-1.5 rounded-md text-[var(--nh-ink-subtle)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                              aria-label="收入语言中心词库"
                              title="收入语言中心词库"
                            >
                              <BookmarkPlus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSpeakSegment(seg)}
                              className="p-1.5 rounded-md text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
                              aria-label="播报该段译文"
                            >
                              <Volume2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      <p
                        dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                        className="text-base sm:text-lg leading-relaxed text-[var(--nh-ink-muted)] mb-2"
                      >
                        {seg.sourceText}
                      </p>

                      <p
                        dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                        className="text-2xl sm:text-3xl font-semibold leading-snug tracking-tight text-[var(--nh-ink)]"
                      >
                        {isPartial && seg.stablePrefix ? (
                          <>
                            <span>{seg.stablePrefix}</span>
                            <span className="text-[var(--nh-ink-subtle)] font-normal">
                              {seg.draftSuffix}
                            </span>
                          </>
                        ) : (
                          <span className={isPartial ? 'text-[var(--nh-ink-muted)]' : ''}>
                            {seg.translatedText || '正在同步语义译出…'}
                          </span>
                        )}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      )}

      {/* Optional Inline Instant Text Translation Drawer (for silent/text input) */}
      {textOpen && (
        <form
          onSubmit={handleTranslateText}
          className="px-4 sm:px-6 py-2.5 border-t border-[var(--nh-border)] bg-[var(--nh-surface)] flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="直接输入任意语言句子，自动识别并同步语义译出与播报…"
            className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] focus:bg-[var(--nh-surface)] outline-none"
          />
          <button
            type="submit"
            disabled={textBusy || !textDraft.trim()}
            className="min-h-[38px] px-4 rounded-lg bg-[var(--nh-signal)] hover:bg-[var(--nh-signal-strong)] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0 cursor-pointer transition-colors"
          >
            {textBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            速译
          </button>
        </form>
      )}

      {/* Compact Ergonomic Bottom Control Dock */}
      <footer className="px-3 sm:px-6 py-3 border-t border-[var(--nh-border)] bg-[var(--nh-surface)] shrink-0">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Global Language Pair Selector */}
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <select
              aria-label="源语言"
              value={coreMode === 'call' ? callCounterpartLang : sourceLang}
              onChange={(e) =>
                coreMode === 'call' ? setCallCounterpartLang(e.target.value) : setSourceLang(e.target.value)
              }
              className="min-h-[38px] max-w-[126px] sm:max-w-[164px] px-2.5 py-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] text-xs font-medium outline-none focus:border-[var(--nh-signal)] truncate"
            >
              {(coreMode === 'call' ? TARGET_LANGUAGES : GLOBAL_LANGUAGES).map((l) => (
                <option key={l.code} value={l.code}>
                  {l.zh}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleSwapLanguages}
              aria-label="互换语言方向"
              className="min-h-[38px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <select
              aria-label="目标输出语言"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="min-h-[38px] max-w-[104px] sm:max-w-[138px] px-2.5 py-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] text-xs font-medium outline-none focus:border-[var(--nh-signal)] truncate"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.zh}
                </option>
              ))}
            </select>
          </div>

          {/* Center: Precision Cold-Blue Acoustic Capture Control */}
          <div className="flex items-center gap-2 shrink-0">
            {isRecording && (
              <button
                type="button"
                onClick={handleTogglePause}
                aria-label={isPaused ? '继续拾音' : '暂停拾音'}
                className="min-h-[42px] min-w-[42px] rounded-lg border border-[var(--nh-border-strong)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] hover:border-[var(--nh-signal-border)] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
            )}

            <div className="relative flex items-center justify-center">
              {isRecording && !isPaused && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-xl bg-[var(--nh-signal)]/20 transition-transform duration-150 pointer-events-none"
                  style={{ transform: `scale(${micScale})` }}
                />
              )}
              <button
                type="button"
                onClick={handleStartSession}
                aria-label={isRecording ? '停止同声传译' : '开始同声传译'}
                className={`relative min-h-[44px] px-5 sm:px-6 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors active:scale-[0.98] whitespace-nowrap cursor-pointer ${
                  isRecording
                    ? 'bg-[var(--nh-ink)] text-[var(--nh-surface)]'
                    : 'bg-[var(--nh-signal)] hover:bg-[var(--nh-signal-strong)] text-white'
                }`}
              >
                {engineStatus === 'connecting' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isRecording ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span className={isRecording ? 'nh-mono' : undefined}>
                  {engineStatus === 'connecting'
                    ? '连接中…'
                    : isRecording
                      ? `结束 · ${formatMmSs(elapsedSec * 1000)}`
                      : coreMode === 'classroom'
                        ? '开始听课'
                        : coreMode === 'call'
                          ? '开始通话'
                          : '开始同传'}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Simultaneous Voice Toggle + Quick Text + PDF Shortcut */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setAutoSpeak((v) => !v)}
              aria-label={autoSpeak ? '关闭自动同声播报' : '开启自动同声播报'}
              title={autoSpeak ? '同声语音播报已开启' : '当前静默字幕模式'}
              className={`min-h-[38px] min-w-[38px] px-2.5 rounded-lg border inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                autoSpeak
                  ? 'border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                  : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span className="hidden md:inline">{autoSpeak ? '同声播报' : '静默字幕'}</span>
            </button>

            <button
              type="button"
              onClick={() => setTextOpen((v) => !v)}
              aria-label="展开文字速译输入"
              className={`min-h-[38px] min-w-[38px] rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
                textOpen
                  ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                  : 'border-[var(--nh-border)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              <Keyboard className="w-4 h-4" />
            </button>

            {coreMode === 'realtime' && segments.length > 0 && (
              <button
                type="button"
                onClick={() => setDossierOpen(true)}
                aria-label="整理为 PDF 手册"
                className="min-h-[38px] px-3 rounded-lg border border-[var(--nh-border)] hover:border-[var(--nh-signal-border)] text-[var(--nh-ink)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-[var(--nh-signal)]" />
                <span className="hidden sm:inline">生成 PDF</span>
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Slide-Over Engine & Voice Preferences Drawer */}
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
              <h2 className="text-base font-semibold">声学翻译引擎与偏好</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[34px] min-w-[34px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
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
                    className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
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

            <div className="space-y-3">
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
                    className={`min-h-[38px] rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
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
                  <span className="block text-sm font-medium">大教室/远场降噪增益</span>
                  <span className="block text-xs text-[var(--nh-ink-muted)]">高通滤波与柔声增益，防止后排听不清</span>
                </span>
                <input
                  type="checkbox"
                  checked={noisyRoomMode}
                  onChange={(e) => setNoisyRoomMode(e.target.checked)}
                  className="w-4 h-4 accent-[var(--nh-signal)]"
                />
              </label>

              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="w-full min-h-[40px] px-3.5 rounded-lg border border-[var(--nh-border)] hover:border-[var(--nh-border-strong)] text-xs font-medium flex items-center justify-between cursor-pointer"
                >
                  <span>界面外观主题</span>
                  <span className="inline-flex items-center gap-1.5 text-[var(--nh-signal)]">
                    {isDark ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                    {isDark ? '静谧深色' : '纯净浅白'}
                  </span>
                </button>
              )}
            </div>

            {engineInfo && (
              <div className="pt-4 border-t border-[var(--nh-border)] space-y-2 text-xs text-[var(--nh-ink-muted)]">
                <div className="font-semibold text-[var(--nh-ink)]">当前自主引擎通道</div>
                <div>双速融合：毫秒流式字幕 + 语义断句播报</div>
                <div>原生实时听译通道：{engineInfo.geminiReady ? '已就绪' : '按需降级'}</div>
                <div>
                  自有 AI 模型：{engineInfo.ownModels.length > 0 ? engineInfo.ownModels.map((m) => m.name).join(' · ') : '免费竞速通道已就绪'}
                </div>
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
              <h2 className="text-base font-semibold">历史会话与讲义归档</h2>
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
                暂无已保存的翻译会话，开始录制后将自动归档在此，随时可重新生成出版级 PDF 讲义。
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
                    <div className="mt-1 text-xs text-[var(--nh-ink-muted)] flex items-center gap-2">
                      <span>
                        {arch.mode === 'classroom'
                          ? '大学课堂'
                          : arch.mode === 'meeting'
                            ? '商务会议'
                            : arch.mode === 'live_call'
                              ? '通话'
                              : '实时翻译'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="nh-mono">{formatMmSs((arch.durationSec || 0) * 1000)}</span>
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

      {/* Publication-Grade PDF Knowledge Dossier Studio Modal */}
      <SovereignDossierModal
        open={dossierOpen}
        onClose={() => setDossierOpen(false)}
        sessionId={sessionId}
        sceneType={coreMode === 'classroom' ? classroomSubMode : coreMode}
        defaultTitle={
          topicHint.trim() ||
          (coreMode === 'classroom'
            ? classroomSubMode === 'classroom'
              ? '课堂精编知识讲义'
              : '会议执行纪要与决议手册'
            : coreMode === 'call'
              ? '跨语种通话精编纪要'
              : '同声传译精编双语手册')
        }
        segments={segments}
        isDark={isDark}
      />
    </div>
  );
};

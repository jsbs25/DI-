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

  // Cleanup audio engine on unmount
  useEffect(() => {
    return () => {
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

  const handleStartSession = async () => {
    if (isRecording) {
      await handleStopSession();
      return;
    }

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
            setEngineStatus(status);
            if (detail) setStatusMessage(detail);
            else if (status === 'live') setStatusMessage('双速同传已就绪');
            else if (status === 'idle') setStatusMessage('');
          },
          onRouteResolved: (route) => {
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
            setStatusMessage(msg);
            oneToast(msg);
          },
          onTextOnlyMode: () => {
            setEngineStatus('text-only');
            setStatusMessage('当前处于文本速译与精准录音模式，下方可直接输入或录音段译');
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

      if (!started.ok) {
        setEngineStatus('error');
        const msg = started.error || '麦克风或语音通道启动失败';
        setStatusMessage(msg);
        oneToast(msg);
      }
    } catch (err: any) {
      setEngineStatus('error');
      const msg = String(err?.message || '启动失败，请重试');
      setStatusMessage(msg);
      oneToast(msg);
    }
  };

  const handleStopSession = async () => {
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
    if (!engineRef.current || !isRecording) return;
    const next = !isPaused;
    engineRef.current.setPaused(next);
    setIsPaused(next);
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
    <div
      className={`h-full w-full flex flex-col overflow-hidden select-none transition-colors duration-200 ${
        isDark ? 'bg-[#0E0F12] text-[#F2F3F5]' : 'bg-[#F6F5F1] text-[#1B1E23]'
      }`}
    >
      {/* Top Bar: Strict 3-Zone Contract (Back + Brand | 3 Direct Modes | History + Settings) */}
      <header
        className={`h-14 px-3 sm:px-6 border-b flex items-center justify-between gap-3 sm:gap-6 shrink-0 ${
          isDark ? 'border-white/10 bg-[#121419]' : 'border-[#E4DFD6] bg-white/95'
        }`}
      >
        {/* Zone 1: Back + Clean Single-Line Wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          {onNavigateHome && (
            <button
              type="button"
              onClick={onNavigateHome}
              aria-label="返回主页"
              className={`min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center transition-colors ${
                isDark ? 'hover:bg-white/8 text-[#CBD5E1]' : 'hover:bg-black/5 text-[#374151]'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <span className="text-base font-bold tracking-tight whitespace-nowrap shrink-0">
            独一智声
          </span>
        </div>

        {/* Zone 2: Only 3 Core Focused Modes */}
        <nav
          aria-label="翻译核心模式"
          className={`flex items-center gap-1 p-1 rounded-xl shrink-0 ${
            isDark ? 'bg-white/8' : 'bg-[#EFECE5]'
          }`}
        >
          {MODE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = coreMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSwitchMode(item.id)}
                className={`min-h-[36px] px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? isDark
                      ? 'bg-[#D94221] text-white'
                      : 'bg-white text-[#1B1E23] shadow-xs'
                    : isDark
                      ? 'text-[#9CA3AF] hover:text-white'
                      : 'text-[#5C6370] hover:text-[#1B1E23]'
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
            className={`min-h-[40px] px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              earbudMode
                ? 'bg-[var(--qi-bronze)] text-white'
                : isDark
                  ? 'hover:bg-white/8 text-[#D1D5DB]'
                  : 'hover:bg-black/5 text-[#374151]'
            }`}
          >
            <Headphones className="w-4 h-4" />
            <span className="hidden md:inline">{earbudMode ? '耳机同传' : '耳机'}</span>
          </button>
          <button
            type="button"
            onClick={openHistoryDrawer}
            aria-label="历史归档与 PDF 讲义"
            className={`min-h-[40px] px-2.5 sm:px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              isDark ? 'hover:bg-white/8 text-[#D1D5DB]' : 'hover:bg-black/5 text-[#374151]'
            }`}
          >
            <History className="w-4 h-4" />
            <span className="hidden sm:inline">归档</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="引擎与语音偏好"
            className={`min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center transition-colors ${
              isDark ? 'hover:bg-white/8 text-[#D1D5DB]' : 'hover:bg-black/5 text-[#374151]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ONE 3.0 Streaming Dialect & Real Latency Strip */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-1.5 border-b text-[11px] shrink-0 ${
          isDark
            ? 'border-white/10 bg-[#141312] text-[#A8A29A]'
            : 'border-[var(--qi-border)] bg-[var(--qi-surface-warm)] text-[var(--qi-ink-muted)]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[var(--qi-ink)]">阿语口音</span>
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
                  ? 'bg-[var(--qi-bronze)] text-white'
                  : 'hover:text-[var(--qi-ink)]'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 qi-tabular font-mono">
          <span>V3 VAD 流式分块</span>
          {firstPartialMs !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--qi-bronze)]">首词 {firstPartialMs}ms</span>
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
        /* Mode 1: Real-Time Simultaneous Translation — Centered Large Bilingual Subtitles */
        <main ref={realtimeScrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 select-text">
          <div className="max-w-3xl mx-auto">
            {realtimeItems.length === 0 ? (
              <div className="py-16 sm:py-24 text-center space-y-4">
                <div className="text-xs font-semibold tracking-wider text-[#D94221]">
                  全球多语种全自动同声传译
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance leading-tight">
                  开口即听懂，语义即同传
                </h1>
                <p className="text-sm sm:text-base text-[#5C6370] dark:text-[#9CA3AF] max-w-xl mx-auto leading-relaxed">
                  自动辨识中、英、日、韩、法、西、俄、阿等全球多语种。毫秒级稳态防抖字幕叠加语义断句自然语音播报，零额外付费门槛。
                </p>
                {statusMessage && (
                  <p className="text-xs text-[#D94221] pt-1">{statusMessage}</p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E8E4DC] dark:divide-white/8">
                {realtimeItems.map((seg) => {
                  const isPartial = seg.status === 'partial';
                  return (
                    <article key={seg.id} className="py-6 first:pt-1">
                      <div className="flex items-center justify-between gap-3 mb-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                        <div className="flex items-center gap-2">
                          <span>{findLangLabel(seg.sourceLanguage)}</span>
                          <span aria-hidden="true">→</span>
                          <span>{findLangLabel(seg.targetLanguage)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatMmSs(seg.startMs)}</span>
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
                              className="p-1.5 rounded-md text-[#8C93A0] hover:text-[var(--qi-bronze)] transition-colors"
                              aria-label="收入语言中心词库"
                              title="收入语言中心词库"
                            >
                              <BookmarkPlus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSpeakSegment(seg)}
                              className="p-1.5 rounded-md text-[#8C93A0] hover:text-[#1B1E23] dark:hover:text-white transition-colors"
                              aria-label="播报该段译文"
                            >
                              <Volume2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      <p
                        dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                        className="text-base sm:text-lg leading-relaxed text-[#5A6270] dark:text-[#9CA3AF] mb-2"
                      >
                        {seg.sourceText}
                      </p>

                      <p
                        dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                        className="text-2xl sm:text-3xl font-bold leading-snug tracking-tight"
                      >
                        {isPartial && seg.stablePrefix ? (
                          <>
                            <span>{seg.stablePrefix}</span>
                            <span className="text-[#8B929E] dark:text-[#6B7280] font-normal">
                              {seg.draftSuffix}
                            </span>
                          </>
                        ) : (
                          <span className={isPartial ? 'text-[#737A87] dark:text-[#9CA3AF]' : ''}>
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
          className={`px-4 sm:px-6 py-2.5 border-t flex items-center gap-2 shrink-0 ${
            isDark ? 'border-white/10 bg-[#14171E]' : 'border-[#E4DFD6] bg-white'
          }`}
        >
          <input
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="直接输入任意语言句子，自动识别并同步语义译出与播报…"
            className={`flex-1 min-w-0 px-3.5 py-2 text-sm rounded-xl border outline-none ${
              isDark
                ? 'bg-[#1C2029] border-white/12 text-white focus:border-[#D94221]'
                : 'bg-[#FAF9F6] border-[#DDD7CD] text-[#1B1E23] focus:border-[#D94221]'
            }`}
          />
          <button
            type="submit"
            disabled={textBusy || !textDraft.trim()}
            className="min-h-[40px] px-4 rounded-xl bg-[#D94221] hover:bg-[#C23819] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
          >
            {textBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            速译
          </button>
        </form>
      )}

      {/* Compact Ergonomic Bottom Control Dock (Thumb-Zone Optimized, <=15% height) */}
      <footer
        className={`px-3 sm:px-6 py-3 border-t shrink-0 ${
          isDark ? 'border-white/10 bg-[#121419]' : 'border-[#E4DFD6] bg-white'
        }`}
      >
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Global Language Pair Selector */}
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <select
              aria-label="源语言"
              value={coreMode === 'call' ? callCounterpartLang : sourceLang}
              onChange={(e) =>
                coreMode === 'call' ? setCallCounterpartLang(e.target.value) : setSourceLang(e.target.value)
              }
              className={`min-h-[40px] max-w-[126px] sm:max-w-[164px] px-2.5 py-1.5 rounded-xl border text-xs font-medium outline-none truncate ${
                isDark
                  ? 'bg-[#1A1D24] border-white/12 text-white'
                  : 'bg-[#FAF9F6] border-[#DDD7CD] text-[#1B1E23]'
              }`}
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
              className={`min-h-[40px] min-w-[36px] rounded-xl inline-flex items-center justify-center transition-colors ${
                isDark ? 'hover:bg-white/8 text-[#9CA3AF]' : 'hover:bg-black/5 text-[#5C6370]'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <select
              aria-label="目标输出语言"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className={`min-h-[40px] max-w-[104px] sm:max-w-[138px] px-2.5 py-1.5 rounded-xl border text-xs font-medium outline-none truncate ${
                isDark
                  ? 'bg-[#1A1D24] border-white/12 text-white'
                  : 'bg-[#FAF9F6] border-[#DDD7CD] text-[#1B1E23]'
              }`}
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.zh}
                </option>
              ))}
            </select>
          </div>

          {/* Center: Tactile Cinnabar Seal Primary Mic / Call Control */}
          <div className="flex items-center gap-2 shrink-0">
            {isRecording && (
              <button
                type="button"
                onClick={handleTogglePause}
                aria-label={isPaused ? '继续拾音' : '暂停拾音'}
                className={`min-h-[44px] min-w-[44px] rounded-full border inline-flex items-center justify-center transition-colors ${
                  isDark
                    ? 'border-white/15 bg-[#1A1D24] text-white hover:bg-white/10'
                    : 'border-[#DDD7CD] bg-[#FAF9F6] text-[#1B1E23] hover:bg-[#EFECE5]'
                }`}
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
            )}

            <div className="relative flex items-center justify-center">
              {isRecording && !isPaused && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[#D94221]/25 transition-transform duration-150 pointer-events-none"
                  style={{ transform: `scale(${micScale})` }}
                />
              )}
              <button
                type="button"
                onClick={handleStartSession}
                aria-label={isRecording ? '停止同声传译' : '开始同声传译'}
                className={`relative min-h-[48px] px-5 sm:px-6 rounded-full text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2 transition-transform active:scale-[0.97] whitespace-nowrap ${
                  isRecording
                    ? 'bg-[#1B1E23] dark:bg-white dark:text-[#111318]'
                    : 'bg-[#D94221] hover:bg-[#C23819]'
                }`}
              >
                {engineStatus === 'connecting' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isRecording ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span>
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
              className={`min-h-[40px] min-w-[40px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                autoSpeak
                  ? 'border-[#D94221]/45 text-[#C83E21] dark:text-[#F49A83]'
                  : isDark
                    ? 'border-white/12 text-[#8C93A0]'
                    : 'border-[#DDD7CD] text-[#6B7280]'
              }`}
            >
              {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span className="hidden md:inline">{autoSpeak ? '同声播报' : '静默字幕'}</span>
            </button>

            <button
              type="button"
              onClick={() => setTextOpen((v) => !v)}
              aria-label="展开文字速译输入"
              className={`min-h-[40px] min-w-[40px] rounded-xl border inline-flex items-center justify-center transition-colors ${
                textOpen
                  ? 'border-[#D94221] text-[#D94221]'
                  : isDark
                    ? 'border-white/12 text-[#9CA3AF] hover:text-white'
                    : 'border-[#DDD7CD] text-[#5C6370] hover:text-[#1B1E23]'
              }`}
            >
              <Keyboard className="w-4 h-4" />
            </button>

            {coreMode === 'realtime' && segments.length > 0 && (
              <button
                type="button"
                onClick={() => setDossierOpen(true)}
                aria-label="整理为 PDF 手册"
                className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  isDark
                    ? 'border-white/15 hover:bg-white/8 text-white'
                    : 'border-[#DDD7CD] hover:bg-black/5 text-[#1B1E23]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-[#D94221]" />
                <span className="hidden sm:inline">生成 PDF</span>
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Slide-Over Engine & Voice Preferences Drawer */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm h-full border-l p-5 overflow-y-auto space-y-6 ${
              isDark ? 'bg-[#121419] border-white/10 text-white' : 'bg-white border-[#E4DFD6] text-[#1B1E23]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">独一智声引擎与偏好</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">同声播报语速</div>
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
                    className={`min-h-[40px] rounded-xl border text-xs font-medium transition-colors ${
                      playbackRate === opt.rate
                        ? 'border-[#D94221] bg-[#D94221]/10 text-[#C83E21] dark:text-[#F49A83]'
                        : isDark
                          ? 'border-white/12'
                          : 'border-[#E2DDD4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#6B7280] dark:text-[#9CA3AF]">翻译风格</div>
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
                    className={`min-h-[40px] rounded-xl border text-xs font-medium transition-colors ${
                      tone === opt.id
                        ? 'border-[#D94221] bg-[#D94221]/10 text-[#C83E21] dark:text-[#F49A83]'
                        : isDark
                          ? 'border-white/12'
                          : 'border-[#E2DDD4]'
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
                  <span className="block text-xs text-[#6B7280]">高通滤波与柔声增益，防止后排听不清</span>
                </span>
                <input
                  type="checkbox"
                  checked={noisyRoomMode}
                  onChange={(e) => setNoisyRoomMode(e.target.checked)}
                  className="w-4 h-4 accent-[#D94221]"
                />
              </label>

              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className={`w-full min-h-[42px] px-3.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
                    isDark ? 'border-white/12 hover:bg-white/5' : 'border-[#E2DDD4] hover:bg-black/5'
                  }`}
                >
                  <span>界面外观主题</span>
                  <span className="inline-flex items-center gap-1.5">
                    {isDark ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                    {isDark ? '黑曜石暗夜' : '陶瓷纸白'}
                  </span>
                </button>
              )}
            </div>

            {engineInfo && (
              <div className="pt-4 border-t border-[#E8E4DC] dark:border-white/10 space-y-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <div className="font-semibold text-[#1B1E23] dark:text-white">当前自主免费/自有引擎池</div>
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
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
          onClick={() => setHistoryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md h-full border-l p-5 overflow-y-auto space-y-4 ${
              isDark ? 'bg-[#121419] border-white/10 text-white' : 'bg-white border-[#E4DFD6] text-[#1B1E23]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">历史会话与讲义归档</h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg inline-flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {historyLoading ? (
              <div className="py-12 text-center text-xs text-[#6B7280]">正在读取历史归档…</div>
            ) : archivedSessions.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#6B7280]">
                暂无已保存的翻译会话，开始录制后将自动归档在此，随时可重新生成出版级 PDF 讲义。
              </div>
            ) : (
              <div className="divide-y divide-[#ECE8DF] dark:divide-white/10">
                {archivedSessions.map((arch) => (
                  <button
                    key={arch.id}
                    type="button"
                    onClick={() => loadArchivedSession(arch)}
                    className="w-full text-left py-3.5 hover:bg-black/3 dark:hover:bg-white/4 px-2 -mx-2 rounded-lg transition-colors"
                  >
                    <div className="text-sm font-semibold truncate">{arch.title || '未命名会话'}</div>
                    <div className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF] flex items-center gap-2">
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
                      <span className="font-mono tabular-nums">{formatMmSs((arch.durationSec || 0) * 1000)}</span>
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

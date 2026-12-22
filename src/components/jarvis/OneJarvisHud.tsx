import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Fingerprint,
  Image as ImageIcon,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Radio,
  Send,
  ShieldCheck,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { apiUrl, wsUrl } from '../../apiBase.ts';
import { dispatchAgentClientActions } from '../../agent/agentClient.ts';
import type { Language, User } from '../../types/index.ts';
import {
  aggregateVoiceVectors,
  clearOwnerVoiceprint,
  extractFrameFeatureVector,
  loadOwnerVoiceprint,
  recordVoiceprintSample,
  saveOwnerVoiceprint,
  verifyLiveVoiceVectors,
  type StoredOwnerVoiceprint,
  type VoiceprintCheckResult,
} from '../../services/jarvis/voiceprintEngine.ts';
import {
  createBrowserWakeWordController,
  type WakeDetectionPayload,
  type WakeWordController,
} from '../../services/jarvis/wakeWordEngine.ts';
import { InkHolographicOrb, type JarvisOrbState } from './InkHolographicOrb.tsx';

interface OneJarvisHudProps {
  lang: Language;
  activeTab: string;
  user: User | null;
}

interface JarvisTranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: number;
}

interface JarvisToolCapsule {
  id: string;
  toolName: string;
  status: 'running' | 'done' | 'error';
  label: string;
}

interface JarvisImageArtifact {
  id: string;
  url: string;
  prompt: string;
  caption: string;
  aspectRatio: string;
  engineLabel: string;
}

interface JarvisCodeArtifact {
  id: string;
  title: string;
  kind: 'html' | 'svg';
  language: string;
  content: string;
}

interface JarvisSourceRef {
  title: string;
  url: string;
  domain: string;
}

const VOICE_OPTIONS = [
  { id: 'Charon', zh: '沉稳管家', en: 'Charon · Butler' },
  { id: 'Fenrir', zh: '干练磁性', en: 'Fenrir · Crisp' },
  { id: 'Puck', zh: '灵动清亮', en: 'Puck · Bright' },
  { id: 'Kore', zh: '温润女声', en: 'Kore · Warm' },
] as const;

const ENROLL_PHRASES_ZH = [
  '独一，启动全息中枢。',
  '我是主人，现在核验我的专属声纹。',
  '汇报全站状态，随时待命执行。',
];

const ENROLL_PHRASES_EN = [
  'ONE, bring the holographic console online.',
  'Verify my owner voiceprint for full access.',
  'Run diagnostics and stand by for commands.',
];

function float32ToPcm16Base64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let samples = input;
  if (inputSampleRate !== targetRate && inputSampleRate > 0) {
    const ratio = inputSampleRate / targetRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = Math.min(input.length - 1, Math.floor(i * ratio));
      resampled[i] = input[idx];
    }
    samples = resampled;
  }
  const pcm16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm16[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pcm24kBase64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(len / 2);
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function getProfileKey(): string {
  if (typeof window === 'undefined') return 'jarvis_guest';
  const KEY = 'one_jarvis_profile_key';
  let val = window.localStorage.getItem(KEY);
  if (!val) {
    val = `jarvis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      window.localStorage.setItem(KEY, val);
    } catch {}
  }
  return val;
}

export const OneJarvisHud: React.FC<OneJarvisHudProps> = ({ lang, activeTab, user }) => {
  const isZh = lang === 'zh';

  // HUD open / minimized state
  const [isOpen, setIsOpen] = useState(false);
  const [orbState, setOrbState] = useState<JarvisOrbState>('standby');
  const [isMuted, setIsMuted] = useState(false);
  const [statusNote, setStatusNote] = useState<string>('');
  const [selectedVoice, setSelectedVoice] = useState<string>(() => {
    if (typeof window === 'undefined') return 'Charon';
    return window.localStorage.getItem('one_jarvis_voice') || 'Charon';
  });

  // Always-on Wake Word Standby state
  const [wakeStandbyEnabled, setWakeStandbyEnabled] = useState(false);
  const [wakeState, setWakeState] = useState<'idle' | 'listening' | 'paused' | 'unsupported' | 'denied'>('idle');
  const [wakeToast, setWakeToast] = useState<string | null>(null);

  // Local Owner Voiceprint state
  const [voiceprintProfile, setVoiceprintProfile] = useState<StoredOwnerVoiceprint | null>(() => loadOwnerVoiceprint());
  const [voiceprintCheck, setVoiceprintCheck] = useState<VoiceprintCheckResult>(() => ({
    enrolled: Boolean(loadOwnerVoiceprint()),
    verified: false,
    score: 0,
    ownerName: loadOwnerVoiceprint()?.ownerName || '',
  }));
  const [showEnrollPanel, setShowEnrollPanel] = useState(false);
  const [enrollOwnerName, setEnrollOwnerName] = useState<string>(
    () => loadOwnerVoiceprint()?.ownerName || user?.displayName || user?.username || (lang === 'zh' ? '先生' : 'Sir'),
  );
  const [enrollStep, setEnrollStep] = useState(0);
  const [enrollSamples, setEnrollSamples] = useState<number[][]>([]);
  const [enrollRecording, setEnrollRecording] = useState(false);
  const [enrollLevel, setEnrollLevel] = useState(0);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  // Live Screen Vision state
  const [visionActive, setVisionActive] = useState(false);

  // Live conversation transcripts, tool telemetry, and floating artifacts
  const [transcripts, setTranscripts] = useState<JarvisTranscriptEntry[]>([]);
  const [toolCapsules, setToolCapsules] = useState<JarvisToolCapsule[]>([]);
  const [imageArtifact, setImageArtifact] = useState<JarvisImageArtifact | null>(null);
  const [codeArtifact, setCodeArtifact] = useState<JarvisCodeArtifact | null>(null);
  const [codeExpanded, setCodeExpanded] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [sources, setSources] = useState<JarvisSourceRef[]>([]);
  const [lightboxImage, setLightboxImage] = useState<JarvisImageArtifact | null>(null);
  const [typedInput, setTypedInput] = useState('');

  // Audio / WS / Vision refs
  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const captureProcRef = useRef<ScriptProcessorNode | null>(null);
  const captureAnalyserRef = useRef<AnalyserNode | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const playAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeAudioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const inputLevelRef = useRef<number>(0);
  const outputLevelRef = useRef<number>(0);
  const isMutedRef = useRef<boolean>(false);
  const isSpeakingRef = useRef<boolean>(false);
  const liveVoiceVectorsRef = useRef<number[][]>([]);
  const lastVoiceVerifyAtRef = useRef<number>(0);
  const wakeControllerRef = useRef<WakeWordController | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const visionTimerRef = useRef<number | null>(null);
  const activeTabRef = useRef<string>(activeTab);
  const isOpenRef = useRef<boolean>(false);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    activeTabRef.current = activeTab;
    // Push live page telemetry to active J.A.R.V.I.S. session so ONE always knows what page you're viewing
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(
          JSON.stringify({
            type: 'context',
            pageContext: {
              tab: activeTab,
              route: typeof window !== 'undefined' ? window.location.pathname : '/',
              title: typeof document !== 'undefined' ? document.title : 'ONE',
            },
          }),
        );
      } catch {}
    }
  }, [activeTab]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const flushPlaybackAudio = useCallback(() => {
    for (const src of activeAudioSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {}
    }
    activeAudioSourcesRef.current.clear();
    if (playCtxRef.current) {
      nextPlayTimeRef.current = playCtxRef.current.currentTime;
    }
    outputLevelRef.current = 0;
    isSpeakingRef.current = false;
  }, []);

  const stopScreenVision = useCallback(() => {
    if (visionTimerRef.current !== null) {
      window.clearInterval(visionTimerRef.current);
      visionTimerRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    screenVideoRef.current = null;
    setVisionActive(false);
  }, []);

  const stopLiveSession = useCallback(() => {
    flushPlaybackAudio();
    stopScreenVision();

    if (captureProcRef.current) {
      try {
        captureProcRef.current.onaudioprocess = null;
        captureProcRef.current.disconnect();
      } catch {}
      captureProcRef.current = null;
    }
    captureAnalyserRef.current = null;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (captureCtxRef.current) {
      try {
        void captureCtxRef.current.close();
      } catch {}
      captureCtxRef.current = null;
    }
    if (playCtxRef.current) {
      try {
        void playCtxRef.current.close();
      } catch {}
      playCtxRef.current = null;
      playAnalyserRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.onmessage = null;
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
    inputLevelRef.current = 0;
    outputLevelRef.current = 0;
    setOrbState('standby');
  }, [flushPlaybackAudio, stopScreenVision]);

  const schedulePcm24kChunk = useCallback((base64: string) => {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!playCtxRef.current || playCtxRef.current.state === 'closed') {
        const ctx = new AudioCtx({ sampleRate: 24000 });
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.connect(ctx.destination);
        playCtxRef.current = ctx;
        playAnalyserRef.current = analyser;
        nextPlayTimeRef.current = ctx.currentTime;
      }
      const ctx = playCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const samples = pcm24kBase64ToFloat32(base64);
      if (samples.length === 0) return;

      // Measure RMS for immediate smooth orb reaction
      let sq = 0;
      for (let i = 0; i < samples.length; i += 4) sq += samples[i] * samples[i];
      const rms = Math.sqrt(sq / Math.max(1, samples.length / 4));
      outputLevelRef.current = Math.min(1, rms * 4.5);

      const audioBuf = ctx.createBuffer(1, samples.length, 24000);
      audioBuf.copyToChannel(samples, 0);
      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      if (playAnalyserRef.current) {
        src.connect(playAnalyserRef.current);
      } else {
        src.connect(ctx.destination);
      }

      const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
      nextPlayTimeRef.current = startAt + audioBuf.duration;
      activeAudioSourcesRef.current.add(src);
      isSpeakingRef.current = true;
      setOrbState('speaking');

      src.onended = () => {
        activeAudioSourcesRef.current.delete(src);
        if (activeAudioSourcesRef.current.size === 0) {
          isSpeakingRef.current = false;
          outputLevelRef.current = 0;
          setOrbState((prev) => (prev === 'speaking' ? (isMutedRef.current ? 'muted' : 'listening') : prev));
        }
      };
      src.start(startAt);
    } catch {
      // ignore playback decode glitch
    }
  }, []);

  const appendTranscript = useCallback((role: 'user' | 'assistant', chunk: string) => {
    const clean = String(chunk || '');
    if (!clean) return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && Date.now() - last.ts < 8000) {
        const merged = [...prev];
        merged[merged.length - 1] = { ...last, text: last.text + clean, ts: Date.now() };
        return merged.slice(-10);
      }
      return [
        ...prev,
        { id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, role, text: clean, ts: Date.now() },
      ].slice(-10);
    });
  }, []);

  const startLiveSession = useCallback(
    async (opts?: { initialCommand?: string; voiceOverride?: string }) => {
      stopLiveSession();
      wakeControllerRef.current?.pause();

      setIsOpen(true);
      setOrbState('connecting');
      setStatusNote(isZh ? '正在建立全息实时神经连接…' : 'Establishing live neural link…');

      const storedVp = loadOwnerVoiceprint();
      const voiceToUse = opts?.voiceOverride || selectedVoice || 'Charon';

      // 1. Open WebSocket to /ws/ai-live with sessionMode: 'jarvis'
      const profileKey = getProfileKey();
      const socket = new WebSocket(wsUrl(`/ws/ai-live?profileKey=${encodeURIComponent(profileKey)}`));
      wsRef.current = socket;

      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            type: 'init',
            sessionMode: 'jarvis',
            lang: isZh ? 'zh' : 'en',
            aiName: 'ONE',
            voiceName: voiceToUse,
            ownerVerified: voiceprintCheck.verified,
            ownerName: storedVp?.ownerName || user?.displayName || user?.username || (isZh ? '先生' : 'Sir'),
            visionActive: false,
            initialCommand: opts?.initialCommand || undefined,
            pageContext: {
              tab: activeTabRef.current,
              route: typeof window !== 'undefined' ? window.location.pathname : '/',
              title: typeof document !== 'undefined' ? document.title : 'ONE',
            },
          }),
        );
      };

      socket.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(String(ev.data || '{}'));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'ready') {
          setStatusNote(isZh ? '系统在线 · 随时可开口或随时打断' : 'Online · Speak naturally or barge in anytime');
          setOrbState(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          schedulePcm24kChunk(msg.data);
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          appendTranscript('user', msg.text);
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          appendTranscript('assistant', msg.text);
          return;
        }

        if (msg.type === 'interrupted') {
          flushPlaybackAudio();
          setOrbState(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        if (msg.type === 'jarvis_tool_event') {
          const entry: JarvisToolCapsule = {
            id: String(msg.id || Date.now()),
            toolName: String(msg.toolName || ''),
            status: msg.status === 'done' || msg.status === 'error' ? msg.status : 'running',
            label: String(msg.label || ''),
          };
          if (entry.status === 'running') {
            setOrbState('executing');
            setStatusNote(entry.label);
          } else {
            setStatusNote(entry.label);
          }
          setToolCapsules((prev) => {
            const idx = prev.findIndex((p) => p.id === entry.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = entry;
              return next;
            }
            return [...prev, entry].slice(-5);
          });
          return;
        }

        if (msg.type === 'jarvis_client_action' && msg.action) {
          dispatchAgentClientActions([msg.action]);
          return;
        }

        if (msg.type === 'jarvis_artifact') {
          if (msg.kind === 'image' && msg.image) {
            setImageArtifact(msg.image as JarvisImageArtifact);
          } else if (msg.kind === 'code' && msg.artifact) {
            setCodeArtifact(msg.artifact as JarvisCodeArtifact);
            setCodeExpanded(false);
          }
          return;
        }

        if (msg.type === 'jarvis_sources' && Array.isArray(msg.sources)) {
          setSources(msg.sources.slice(0, 5));
          return;
        }

        if (msg.type === 'live_unavailable' || msg.type === 'live_error') {
          setStatusNote(
            isZh
              ? '实时语音链路暂不可用，可直接在下方输入文字指令。'
              : 'Live voice link unavailable; you can type commands below.',
          );
          setOrbState('standby');
        }
      };

      socket.onerror = () => {
        setStatusNote(isZh ? '语音连接中断，请重试。' : 'Voice connection interrupted.');
        setOrbState('standby');
      };

      socket.onclose = () => {
        setOrbState('standby');
      };

      // 2. Capture live microphone PCM16 @ 16kHz + run local voiceprint check
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        micStreamRef.current = stream;

        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const capCtx = new AudioCtx();
        captureCtxRef.current = capCtx;
        const source = capCtx.createMediaStreamSource(stream);
        const analyser = capCtx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.4;
        captureAnalyserRef.current = analyser;

        const processor = capCtx.createScriptProcessor(4096, 1, 1);
        captureProcRef.current = processor;
        const silentGain = capCtx.createGain();
        silentGain.gain.value = 0;

        source.connect(analyser);
        analyser.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(capCtx.destination);

        processor.onaudioprocess = (e) => {
          const inputData = e.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < inputData.length; i += 4) sumSq += inputData[i] * inputData[i];
          const rms = Math.sqrt(sumSq / Math.max(1, inputData.length / 4));

          if (isMutedRef.current) {
            inputLevelRef.current = 0;
            return;
          }

          inputLevelRef.current = Math.min(1, rms * 6.5);

          // Local barge-in: if user speaks clearly while ONE is speaking, stop local playback immediately
          if (isSpeakingRef.current && rms > 0.085) {
            flushPlaybackAudio();
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
            }
          }

          // Local acoustic owner voiceprint verification (0 cost, runs in browser)
          if (rms > 0.025 && captureAnalyserRef.current) {
            const feat = extractFrameFeatureVector(captureAnalyserRef.current, capCtx.sampleRate);
            if (feat) {
              liveVoiceVectorsRef.current.push(feat.vector);
              if (liveVoiceVectorsRef.current.length > 18) {
                liveVoiceVectorsRef.current.shift();
              }
              const now = Date.now();
              if (liveVoiceVectorsRef.current.length >= 6 && now - lastVoiceVerifyAtRef.current > 1800) {
                lastVoiceVerifyAtRef.current = now;
                const check = verifyLiveVoiceVectors(liveVoiceVectorsRef.current);
                if (check.enrolled) {
                  setVoiceprintCheck(check);
                }
              }
            }
          }

          // Stream PCM16 16kHz chunk over WebSocket
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            const b64 = float32ToPcm16Base64(inputData, capCtx.sampleRate);
            wsRef.current.send(JSON.stringify({ type: 'audio', data: b64 }));
          }
        };
      } catch {
        setIsMuted(true);
        setStatusNote(
          isZh
            ? '未获取麦克风权限 · 仍可直接在下方输入文字操控全站'
            : 'Microphone unavailable · You can still type commands below',
        );
      }
    },
    [
      appendTranscript,
      flushPlaybackAudio,
      isZh,
      schedulePcm24kChunk,
      selectedVoice,
      stopLiveSession,
      user?.displayName,
      user?.username,
      voiceprintCheck.verified,
    ],
  );

  // Close HUD -> stop live voice & auto-resume Wake Word Standby if enabled
  const handleCloseHud = useCallback(() => {
    stopLiveSession();
    setIsOpen(false);
    if (wakeStandbyEnabled) {
      window.setTimeout(() => {
        wakeControllerRef.current?.resume();
      }, 350);
    }
  }, [stopLiveSession, wakeStandbyEnabled]);

  // Toggle Always-On Wake Word Standby
  const toggleWakeStandby = useCallback(() => {
    if (wakeStandbyEnabled) {
      wakeControllerRef.current?.stop();
      setWakeStandbyEnabled(false);
      setWakeToast(isZh ? '已关闭常驻语音唤醒' : 'Always-on wake word disabled');
      window.setTimeout(() => setWakeToast(null), 2400);
      return;
    }

    if (!wakeControllerRef.current) {
      wakeControllerRef.current = createBrowserWakeWordController({
        lang: isZh ? 'zh-CN' : 'en-US',
        onStateChange: (st) => setWakeState(st),
        onWake: (payload: WakeDetectionPayload) => {
          setWakeToast(
            isZh
              ? `已唤醒「独一」${payload.trailingCommand ? ` · 执行：${payload.trailingCommand.slice(0, 18)}` : ''}`
              : `ONE Awakened${payload.trailingCommand ? ` · ${payload.trailingCommand.slice(0, 22)}` : ''}`,
          );
          window.setTimeout(() => setWakeToast(null), 2600);
          void startLiveSession({ initialCommand: payload.trailingCommand || undefined });
        },
      });
    }

    const ok = wakeControllerRef.current.start();
    if (ok) {
      setWakeStandbyEnabled(true);
      setWakeToast(
        isZh ? '常驻待命已开启 · 随时喊「独一」或「贾维斯」唤醒' : 'Standby active · Say "ONE" or "Jarvis" anytime',
      );
      window.setTimeout(() => setWakeToast(null), 3200);
    } else {
      setWakeToast(
        isZh ? '当前浏览器不支持后台热词，可按 Option+Space 或点击右下角唤醒' : 'Browser lacks speech wake; use Alt+Space or click to wake',
      );
      window.setTimeout(() => setWakeToast(null), 3600);
    }
  }, [isZh, startLiveSession, wakeStandbyEnabled]);

  // Global keyboard shortcut: Alt + Space (Option + Space on macOS)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'Space') {
        e.preventDefault();
        if (isOpenRef.current) {
          handleCloseHud();
        } else {
          void startLiveSession();
        }
      } else if (e.key === 'Escape' && isOpenRef.current && !lightboxImage) {
        handleCloseHud();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCloseHud, lightboxImage, startLiveSession]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      wakeControllerRef.current?.stop();
      stopLiveSession();
    };
  }, [stopLiveSession]);

  // Live Screen Vision toggle ("看我屏幕")
  const toggleScreenVision = useCallback(async () => {
    if (visionActive) {
      stopScreenVision();
      setStatusNote(isZh ? '已关闭实时屏幕视觉' : 'Screen vision stopped');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1024 }, height: { ideal: 640 }, frameRate: { ideal: 2, max: 4 } },
        audio: false,
      });
      screenStreamRef.current = displayStream;

      const video = document.createElement('video');
      video.srcObject = displayStream;
      video.muted = true;
      await video.play();
      screenVideoRef.current = video;
      setVisionActive(true);
      setStatusNote(isZh ? '实时屏幕视觉已接入 · 独一现可看见你的屏幕' : 'Live screen vision active');

      const snapCanvas = document.createElement('canvas');
      const snapCtx = snapCanvas.getContext('2d');

      const sendSnapshot = () => {
        if (!screenVideoRef.current || !snapCtx || wsRef.current?.readyState !== WebSocket.OPEN) return;
        const vw = screenVideoRef.current.videoWidth;
        const vh = screenVideoRef.current.videoHeight;
        if (!vw || !vh) return;
        const scale = Math.min(1, 768 / Math.max(vw, vh));
        snapCanvas.width = Math.max(1, Math.round(vw * scale));
        snapCanvas.height = Math.max(1, Math.round(vh * scale));
        snapCtx.drawImage(screenVideoRef.current, 0, 0, snapCanvas.width, snapCanvas.height);
        const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.62);
        const b64 = dataUrl.split(',')[1];
        if (b64) {
          wsRef.current.send(JSON.stringify({ type: 'vision_frame', mimeType: 'image/jpeg', data: b64 }));
        }
      };

      sendSnapshot();
      visionTimerRef.current = window.setInterval(sendSnapshot, 1800);

      displayStream.getVideoTracks()[0]?.addEventListener('ended', () => {
        stopScreenVision();
      });
    } catch {
      setStatusNote(isZh ? '已取消屏幕共享' : 'Screen sharing cancelled');
    }
  }, [isZh, stopScreenVision, visionActive]);

  // Send typed command into live J.A.R.V.I.S. session
  const sendTextCommand = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setTypedInput('');
      appendTranscript('user', clean);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        flushPlaybackAudio();
        wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
      } else {
        void startLiveSession({ initialCommand: clean });
      }
    },
    [appendTranscript, flushPlaybackAudio, startLiveSession],
  );

  // Voiceprint 3-step enrollment handler
  const handleRecordEnrollStep = async () => {
    if (enrollRecording) return;
    setEnrollError(null);
    setEnrollRecording(true);
    try {
      const vec = await recordVoiceprintSample({
        durationMs: 2400,
        onLevel: (lvl) => setEnrollLevel(lvl),
      });
      const nextSamples = [...enrollSamples, vec];
      setEnrollSamples(nextSamples);
      if (nextSamples.length >= 3) {
        const centroid = aggregateVoiceVectors(nextSamples);
        if (centroid) {
          const profile: StoredOwnerVoiceprint = {
            version: 1,
            ownerName: enrollOwnerName.trim() || (isZh ? '先生' : 'Sir'),
            samplesCount: nextSamples.length,
            updatedAt: new Date().toISOString(),
            centroidVector: centroid,
          };
          saveOwnerVoiceprint(profile);
          setVoiceprintProfile(profile);
          setVoiceprintCheck({ enrolled: true, verified: true, score: 98, ownerName: profile.ownerName });
          setShowEnrollPanel(false);
          setEnrollStep(0);
          setEnrollSamples([]);
        }
      } else {
        setEnrollStep(nextSamples.length);
      }
    } catch (err: any) {
      setEnrollError(String(err?.message || (isZh ? '录音失败，请检查麦克风权限' : 'Recording failed')));
    } finally {
      setEnrollRecording(false);
      setEnrollLevel(0);
    }
  };

  const handleClearVoiceprint = () => {
    clearOwnerVoiceprint();
    setVoiceprintProfile(null);
    setVoiceprintCheck({ enrolled: false, verified: false, score: 0, ownerName: '' });
    setEnrollStep(0);
    setEnrollSamples([]);
  };

  const quickCommands = useMemo(
    () =>
      isZh
        ? [
            '打开实时同声传译',
            '画一幅宣纸水墨山居图',
            '写一个极简水墨番茄钟网页',
            '查一下今天北京天气',
          ]
        : [
            'Open Real-Time Interpreter',
            'Paint a Sumi-e mountain pavilion',
            'Build a minimalist Pomodoro timer app',
            'Check live weather in London',
          ],
    [isZh],
  );

  const stateBadgeLabel = useMemo(() => {
    switch (orbState) {
      case 'connecting':
        return isZh ? '正在接入神经中枢' : 'LINKING CORE';
      case 'listening':
        return isZh ? '全息倾听中' : 'LISTENING';
      case 'executing':
        return isZh ? '正在调度全站引擎' : 'EXECUTING';
      case 'speaking':
        return isZh ? '独一回应中' : 'SPEAKING';
      case 'muted':
        return isZh ? '麦克风已静音' : 'MIC MUTED';
      default:
        return isZh ? '东方水墨全息中枢' : 'INK HOLOGRAPHIC CORE';
    }
  }, [isZh, orbState]);

  const codePreviewSrcDoc = useMemo(() => {
    if (!codeArtifact) return '';
    if (codeArtifact.kind === 'svg') {
      return `<!DOCTYPE html><html><body style="margin:0;background:#F4F3EE;display:flex;align-items:center;justify-content:center;min-height:100vh;">${codeArtifact.content}</body></html>`;
    }
    return codeArtifact.content;
  }, [codeArtifact]);

  return (
    <>
      {/* Subtle Wake Word Toast */}
      {wakeToast && (
        <div className="fixed bottom-20 right-5 z-[115] border border-[#DCD9CF] bg-[#F4F3EE]/95 px-3.5 py-2 text-[12px] text-[#141413] shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[#B83B2A]" />
            <span>{wakeToast}</span>
          </div>
        </div>
      )}

      {/* Minimized Ambient Ink-Seal Trigger Pill (Preserves All Existing Pages Untouched) */}
      {!isOpen && (
        <div className="fixed bottom-[calc(4.75rem+var(--one-safe-bottom,0px))] right-4 sm:bottom-5 sm:right-5 z-[990] flex items-center gap-1.5">
          {/* Always-On Wake Word Standby Toggle */}
          <button
            type="button"
            onClick={toggleWakeStandby}
            title={
              wakeStandbyEnabled
                ? isZh
                  ? '关闭常驻语音唤醒（当前待命中：喊「独一」或「贾维斯」）'
                  : 'Disable always-on wake word'
                : isZh
                  ? '开启常驻语音唤醒（喊「独一」随时唤醒）'
                  : 'Enable always-on wake word ("ONE" / "Jarvis")'
            }
            className={`flex h-9 w-9 items-center justify-center rounded-full border transition-all backdrop-blur-md cursor-pointer ${
              wakeStandbyEnabled
                ? 'border-[#B83B2A]/70 bg-[#F4F3EE]/95 text-[#B83B2A] shadow-sm'
                : 'border-[#DCD9CF] bg-[#F4F3EE]/88 text-[#5C5A54] hover:border-[#141413]/50 hover:text-[#141413]'
            }`}
            aria-label={isZh ? '常驻语音唤醒开关' : 'Always-on wake word toggle'}
          >
            <Radio className={`h-3.5 w-3.5 ${wakeStandbyEnabled && wakeState === 'listening' ? 'animate-pulse' : ''}`} />
          </button>

          {/* Main Summon Pill */}
          <button
            type="button"
            onClick={() => void startLiveSession()}
            title={isZh ? '唤醒「独一」全息语音管家 (Option + Space)' : 'Summon ONE Holographic Voice (Alt + Space)'}
            className="group flex h-9 items-center gap-2 rounded-full border border-[#DCD9CF] bg-[#F4F3EE]/92 pl-3 pr-3.5 text-[12px] font-medium text-[#141413] shadow-[0_6px_22px_rgba(20,20,19,0.08)] backdrop-blur-md transition-all hover:border-[#141413] hover:bg-[#F4F3EE] cursor-pointer"
          >
            <span
              className={`h-2 w-2 rounded-full transition-colors ${
                wakeStandbyEnabled ? 'bg-[#B83B2A] animate-pulse' : 'bg-[#141413] group-hover:bg-[#B83B2A]'
              }`}
            />
            <span className="tracking-[0.06em]">
              {wakeStandbyEnabled ? (isZh ? '独一 · 待命' : 'ONE · STANDBY') : isZh ? '唤醒独一' : 'ONE Voice'}
            </span>
          </button>
        </div>
      )}

      {/* Full Ink-Holographic Voice Console ("东方水墨全息中枢") — Portaled to body so it cleanly layers above sidebar & background fish */}
      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9990] flex flex-col justify-between overflow-hidden bg-[#F4F3EE]/95 text-[#141413] backdrop-blur-xl transition-opacity"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 38%, rgba(20,20,19,0.035) 0%, rgba(244,243,238,0) 62%), linear-gradient(180deg, rgba(244,243,238,0.96) 0%, rgba(238,236,229,0.94) 100%)',
          }}
          role="dialog"
          aria-modal="true"
          aria-label={isZh ? '独一 · 东方水墨全息语音中枢' : 'ONE Holographic Voice Console'}
        >
          {/* Delicate Architectural Corner Registration Marks (Holographic Xuan-Paper Frame) */}
          <div className="pointer-events-none fixed inset-3 sm:inset-5 border border-[#141413]/10">
            <span className="absolute -left-px -top-px h-3 w-3 border-l-2 border-t-2 border-[#141413]/45" />
            <span className="absolute -right-px -top-px h-3 w-3 border-r-2 border-t-2 border-[#141413]/45" />
            <span className="absolute -bottom-px -left-px h-3 w-3 border-b-2 border-l-2 border-[#141413]/45" />
            <span className="absolute -bottom-px -right-px h-3 w-3 border-b-2 border-r-2 border-[#141413]/45" />
          </div>

          {/* Top Telemetry Header */}
          <header className="relative z-10 flex flex-wrap items-center justify-between gap-3 px-6 pt-6 sm:px-9 sm:pt-7">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#B83B2A]" />
                <span className="text-[14px] font-semibold tracking-[0.14em] text-[#141413]">
                  {isZh ? '独一 · 全息中枢' : 'ONE · HOLOGRAPHIC'}
                </span>
              </div>
              <span className="hidden sm:inline text-[#DCD9CF]">|</span>
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#5C5A54]">
                {stateBadgeLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Owner Voiceprint Badge / Enrollment Trigger */}
              <button
                type="button"
                onClick={() => setShowEnrollPanel((v) => !v)}
                className={`flex items-center gap-1.5 border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  voiceprintCheck.verified
                    ? 'border-[#B83B2A]/60 bg-[#B83B2A]/8 text-[#B83B2A]'
                    : voiceprintProfile
                      ? 'border-[#141413]/25 bg-white/50 text-[#141413]'
                      : 'border-[#DCD9CF] bg-white/40 text-[#5C5A54] hover:border-[#141413] hover:text-[#141413]'
                }`}
                title={isZh ? '本地声纹认主设置' : 'Owner voiceprint verification'}
              >
                {voiceprintCheck.verified ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <Fingerprint className="h-3.5 w-3.5" />
                )}
                <span>
                  {voiceprintCheck.verified
                    ? isZh
                      ? `声纹已验 · ${voiceprintCheck.ownerName} (${voiceprintCheck.score}%)`
                      : `Verified · ${voiceprintCheck.ownerName} (${voiceprintCheck.score}%)`
                    : voiceprintProfile
                      ? isZh
                        ? `声纹已录 · ${voiceprintProfile.ownerName}`
                        : `Enrolled · ${voiceprintProfile.ownerName}`
                      : isZh
                        ? '录入声纹'
                        : 'Enroll Voiceprint'}
                </span>
              </button>

              {/* Voice Timbre Selector */}
              <label className="flex items-center gap-1 border border-[#DCD9CF] bg-white/45 px-2 py-1 text-[11px] text-[#5C5A54]">
                <Volume2 className="h-3 w-3" />
                <select
                  value={selectedVoice}
                  onChange={(e) => {
                    const nextVoice = e.target.value;
                    setSelectedVoice(nextVoice);
                    try {
                      window.localStorage.setItem('one_jarvis_voice', nextVoice);
                    } catch {}
                    void startLiveSession({ voiceOverride: nextVoice });
                  }}
                  className="bg-transparent text-[11px] text-[#141413] focus:outline-none cursor-pointer"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {isZh ? v.zh : v.en}
                    </option>
                  ))}
                </select>
              </label>

              {/* Screen Vision Toggle ("看我屏幕") */}
              <button
                type="button"
                onClick={() => void toggleScreenVision()}
                className={`flex items-center gap-1.5 border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  visionActive
                    ? 'border-[#B83B2A] bg-[#B83B2A] text-[#F4F3EE]'
                    : 'border-[#DCD9CF] bg-white/45 text-[#5C5A54] hover:border-[#141413] hover:text-[#141413]'
                }`}
              >
                {visionActive ? <MonitorOff className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}
                <span>{visionActive ? (isZh ? '停止看屏' : 'Stop Vision') : isZh ? '看我屏幕' : 'Screen Vision'}</span>
              </button>

              {/* Always-On Wake Word Toggle */}
              <button
                type="button"
                onClick={toggleWakeStandby}
                className={`hidden sm:flex items-center gap-1.5 border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  wakeStandbyEnabled
                    ? 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
                    : 'border-[#DCD9CF] bg-white/45 text-[#5C5A54] hover:border-[#141413] hover:text-[#141413]'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>{wakeStandbyEnabled ? (isZh ? '常驻唤醒开' : 'Wake On') : isZh ? '开启常驻唤醒' : 'Wake Standby'}</span>
              </button>

              {/* Close / Minimize */}
              <button
                type="button"
                onClick={handleCloseHud}
                className="flex h-8 w-8 items-center justify-center border border-[#DCD9CF] bg-white/50 text-[#141413] hover:border-[#141413] transition-colors cursor-pointer"
                aria-label={isZh ? '收起全息中枢' : 'Close holographic console'}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Main Holographic Center Stage */}
          <main className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-4">
            <div className="mx-auto flex w-full max-w-[1040px] flex-col items-center gap-5 lg:flex-row lg:items-center lg:justify-center lg:gap-10">
              {/* Left / Center: Sumi-e Holographic Orb + Live Bilingual Subtitles */}
              <div className="flex w-full max-w-[460px] flex-col items-center text-center">
                <InkHolographicOrb
                  state={orbState}
                  inputLevelRef={inputLevelRef}
                  outputLevelRef={outputLevelRef}
                  ownerVerified={voiceprintCheck.verified}
                  size={236}
                  onClick={() => {
                    if (isSpeakingRef.current) {
                      flushPlaybackAudio();
                      wsRef.current?.send(JSON.stringify({ type: 'interrupt' }));
                    } else if (orbState === 'standby') {
                      void startLiveSession();
                    } else {
                      setIsMuted((m) => !m);
                    }
                  }}
                />

                <p className="mt-1 text-[12px] tracking-[0.06em] text-[#5C5A54]">
                  {statusNote || (isZh ? '轻触墨环可打断或静音 · 随时直接开口下令' : 'Tap core to interrupt or mute · Speak anytime')}
                </p>

                {/* Tool Execution Telemetry Capsules */}
                {toolCapsules.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                    {toolCapsules.map((cap) => (
                      <span
                        key={cap.id}
                        className={`inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-[11px] ${
                          cap.status === 'running'
                            ? 'border-[#B83B2A]/60 bg-[#B83B2A]/8 text-[#B83B2A]'
                            : cap.status === 'error'
                              ? 'border-[#8A867E]/50 bg-white/40 text-[#8A867E]'
                              : 'border-[#141413]/25 bg-white/60 text-[#141413]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            cap.status === 'running'
                              ? 'bg-[#B83B2A] animate-pulse'
                              : cap.status === 'done'
                                ? 'bg-[#141413]'
                                : 'bg-[#8A867E]'
                          }`}
                        />
                        <span>{cap.label}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* Live Subtitles Feed */}
                <div className="mt-4 w-full space-y-2.5 px-2 max-h-[168px] overflow-y-auto text-left">
                  {transcripts.length === 0 ? (
                    <div className="text-center text-[13px] text-[#8A867E]">
                      {isZh
                        ? '你可以直接说：「打开实时同传」「画一幅水墨山居」「写一个番茄钟网页」「查今天天气」'
                        : 'Try saying: "Open live interpreter", "Paint a Sumi-e mountain", or "Build a Pomodoro app"'}
                    </div>
                  ) : (
                    transcripts.slice(-4).map((t) => (
                      <div
                        key={t.id}
                        className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'}`}
                      >
                        <span className="mb-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#8A867E]">
                          {t.role === 'user'
                            ? voiceprintCheck.verified
                              ? voiceprintCheck.ownerName
                              : isZh
                                ? '你'
                                : 'YOU'
                            : isZh
                              ? '独一'
                              : 'ONE'}
                        </span>
                        <p
                          className={`max-w-[92%] px-3 py-1.5 text-[13.5px] leading-relaxed ${
                            t.role === 'user'
                              ? 'border border-[#DCD9CF] bg-white/65 text-[#141413]'
                              : 'border-l-2 border-[#B83B2A]/75 bg-transparent pl-3 text-[#141413]'
                          }`}
                        >
                          {t.text}
                        </p>
                      </div>
                    ))
                  )}
                </div>

                {/* Live Web Sources */}
                {sources.length > 0 && (
                  <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                    {sources.map((src, i) => (
                      <a
                        key={`${src.url}_${i}`}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 border border-[#DCD9CF] bg-white/55 px-2 py-0.5 text-[10.5px] text-[#5C5A54] hover:border-[#141413] hover:text-[#141413]"
                      >
                        <ExternalLink className="h-2.5 w-2.5" />
                        <span className="max-w-[140px] truncate">{src.title || src.domain}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* Right Holographic Floating Artifact Pane (Voiceprint Enroll / Generated Artwork / Live Runnable Code) */}
              {(showEnrollPanel || imageArtifact || codeArtifact) && (
                <div className="w-full max-w-[480px] space-y-4">
                  {/* Local Voiceprint Enrollment Card */}
                  {showEnrollPanel && (
                    <div className="border border-[#141413]/25 bg-[#F8F7F3]/95 p-4 shadow-sm">
                      <div className="flex items-center justify-between border-b border-[#DCD9CF] pb-2.5">
                        <div className="flex items-center gap-2 text-[13px] font-medium text-[#141413]">
                          <Fingerprint className="h-4 w-4 text-[#B83B2A]" />
                          <span>{isZh ? '本地专属声纹认主（纯本地计算 · 零上传）' : 'Local Owner Voiceprint Enrollment'}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowEnrollPanel(false)}
                          className="text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-3 space-y-3 text-[12px]">
                        <div className="flex items-center gap-2">
                          <span className="text-[#5C5A54] shrink-0">{isZh ? '主人称呼' : 'Address as'}</span>
                          <input
                            type="text"
                            value={enrollOwnerName}
                            onChange={(e) => setEnrollOwnerName(e.target.value)}
                            maxLength={16}
                            className="flex-1 border border-[#DCD9CF] bg-white/80 px-2.5 py-1 text-[12px] text-[#141413] focus:border-[#141413] focus:outline-none"
                            placeholder={isZh ? '例如：先生 / 老板 / 你的名字' : 'e.g. Sir / Boss'}
                          />
                        </div>

                        <div className="border border-[#DCD9CF] bg-[#F4F3EE] p-3">
                          <div className="flex items-center justify-between text-[11px] text-[#5C5A54]">
                            <span>
                              {isZh ? `校准短句 ${Math.min(3, enrollStep + 1)} / 3` : `Phrase ${Math.min(3, enrollStep + 1)} / 3`}
                            </span>
                            <span className="font-mono">{enrollSamples.length}/3</span>
                          </div>
                          <p className="mt-1.5 text-[14px] font-medium text-[#141413]">
                            “{(isZh ? ENROLL_PHRASES_ZH : ENROLL_PHRASES_EN)[Math.min(2, enrollStep)]}”
                          </p>
                          {/* Live Ink Level Bar */}
                          <div className="mt-2.5 h-1.5 w-full overflow-hidden bg-[#DCD9CF]/60">
                            <div
                              className="h-full bg-[#B83B2A] transition-all duration-75"
                              style={{ width: `${Math.round(enrollLevel * 100)}%` }}
                            />
                          </div>
                        </div>

                        {enrollError && <p className="text-[11.5px] text-[#B83B2A]">{enrollError}</p>}

                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            disabled={enrollRecording}
                            onClick={() => void handleRecordEnrollStep()}
                            className="flex-1 border border-[#141413] bg-[#141413] px-3 py-2 text-[12px] font-medium text-[#F4F3EE] hover:bg-[#2A2A28] disabled:opacity-60 cursor-pointer"
                          >
                            {enrollRecording
                              ? isZh
                                ? '正在采集声纹（约 2.4 秒）…'
                                : 'Capturing voiceprint (2.4s)…'
                              : isZh
                                ? `按此朗读第 ${Math.min(3, enrollStep + 1)} 句`
                                : `Record Sample ${Math.min(3, enrollStep + 1)}`}
                          </button>
                          {voiceprintProfile && (
                            <button
                              type="button"
                              onClick={handleClearVoiceprint}
                              className="flex items-center gap-1 border border-[#DCD9CF] px-2.5 py-2 text-[11.5px] text-[#5C5A54] hover:border-[#B83B2A] hover:text-[#B83B2A] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>{isZh ? '清除' : 'Clear'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Floating Generated Artwork Card */}
                  {imageArtifact && (
                    <div className="border border-[#141413]/25 bg-[#F8F7F3] p-3 shadow-sm">
                      <div className="mb-2 flex items-center justify-between text-[11.5px] text-[#5C5A54]">
                        <div className="flex items-center gap-1.5 text-[#141413]">
                          <ImageIcon className="h-3.5 w-3.5 text-[#B83B2A]" />
                          <span className="font-medium">{isZh ? '全息画室成品' : 'Holographic Artwork'}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setLightboxImage(imageArtifact)}
                            className="p-1 text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                            title={isZh ? '放大' : 'Zoom'}
                          >
                            <Maximize2 className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={imageArtifact.url.startsWith('/api/') ? apiUrl(imageArtifact.url) : imageArtifact.url}
                            download={`one-jarvis-${imageArtifact.id}.png`}
                            className="p-1 text-[#5C5A54] hover:text-[#141413]"
                            title={isZh ? '下载高清图' : 'Download'}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setImageArtifact(null)}
                            className="p-1 text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <img
                        src={imageArtifact.url.startsWith('/api/') ? apiUrl(imageArtifact.url) : imageArtifact.url}
                        alt={imageArtifact.caption}
                        onClick={() => setLightboxImage(imageArtifact)}
                        className="max-h-[290px] w-full cursor-zoom-in border border-[#DCD9CF] object-cover"
                      />
                      <p className="mt-2 text-[12px] text-[#5C5A54]">{imageArtifact.caption}</p>
                    </div>
                  )}

                  {/* Floating Live Interactive Code Preview Card */}
                  {codeArtifact && (
                    <div
                      className={
                        codeExpanded
                          ? 'fixed inset-6 z-[140] flex flex-col border border-[#141413]/30 bg-[#F8F7F3] p-3 shadow-2xl'
                          : 'border border-[#141413]/25 bg-[#F8F7F3] p-3 shadow-sm'
                      }
                    >
                      <div className="mb-2 flex items-center justify-between text-[11.5px]">
                        <div className="flex items-center gap-1.5 font-medium text-[#141413]">
                          <Code2 className="h-3.5 w-3.5 text-[#B83B2A]" />
                          <span>{codeArtifact.title}</span>
                          <span className="font-mono text-[10px] uppercase text-[#8A867E]">LIVE</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(codeArtifact.content);
                              setCodeCopied(true);
                              window.setTimeout(() => setCodeCopied(false), 1800);
                            }}
                            className="p-1 text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                            title={isZh ? '复制源码' : 'Copy code'}
                          >
                            {codeCopied ? <Check className="h-3.5 w-3.5 text-[#B83B2A]" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCodeExpanded((v) => !v)}
                            className="p-1 text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                            title={codeExpanded ? (isZh ? '还原' : 'Restore') : isZh ? '全屏预览' : 'Expand'}
                          >
                            {codeExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCodeArtifact(null);
                              setCodeExpanded(false);
                            }}
                            className="p-1 text-[#5C5A54] hover:text-[#141413] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <iframe
                        title={codeArtifact.title}
                        srcDoc={codePreviewSrcDoc}
                        sandbox="allow-scripts allow-forms allow-modals"
                        className={`w-full border border-[#DCD9CF] bg-[#F4F3EE] ${codeExpanded ? 'flex-1' : 'h-[270px]'}`}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </main>

          {/* Bottom Command Dock */}
          <footer className="relative z-10 mx-auto w-full max-w-[740px] px-5 pb-6 sm:pb-7">
            {/* One-Tap Quick Commands */}
            <div className="mb-2.5 flex flex-wrap items-center justify-center gap-1.5">
              {quickCommands.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => sendTextCommand(cmd)}
                  className="border border-[#DCD9CF] bg-white/55 px-2.5 py-1 text-[11px] text-[#5C5A54] transition-colors hover:border-[#141413] hover:text-[#141413] cursor-pointer"
                >
                  {cmd}
                </button>
              ))}
            </div>

            {/* Mic + Quiet Text Command Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendTextCommand(typedInput);
              }}
              className="flex items-center gap-2 border border-[#141413]/25 bg-[#F8F7F3]/95 px-2.5 py-2 shadow-sm"
            >
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                className={`flex h-9 w-9 shrink-0 items-center justify-center border transition-colors cursor-pointer ${
                  isMuted
                    ? 'border-[#8A867E]/50 bg-[#EAE8E1] text-[#5C5A54]'
                    : 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
                }`}
                aria-label={isMuted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
              >
                {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <input
                type="text"
                value={typedInput}
                onChange={(e) => setTypedInput(e.target.value)}
                placeholder={
                  isZh
                    ? '直接说话即可，或在此输入指令下达给「独一」…'
                    : 'Speak naturally, or type a direct command for ONE…'
                }
                className="flex-1 bg-transparent px-2 text-[13.5px] text-[#141413] placeholder:text-[#8A867E] focus:outline-none"
              />

              <button
                type="submit"
                disabled={!typedInput.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center border border-[#DCD9CF] text-[#141413] transition-colors hover:border-[#141413] hover:bg-[#141413] hover:text-[#F4F3EE] disabled:opacity-35 cursor-pointer"
                aria-label={isZh ? '发送指令' : 'Send command'}
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </footer>
        </div>,
        document.body,
      )}

      {/* Fullscreen Artwork Lightbox */}
      {lightboxImage && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9995] flex items-center justify-center bg-[#141413]/85 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-h-[90vh] max-w-[92vw]" onClick={(e) => e.stopPropagation()}>
            <img
              src={lightboxImage.url.startsWith('/api/') ? apiUrl(lightboxImage.url) : lightboxImage.url}
              alt={lightboxImage.caption}
              className="max-h-[82vh] max-w-full border border-[#F4F3EE]/20 object-contain"
            />
            <div className="mt-2 flex items-center justify-between text-[12px] text-[#F4F3EE]/85">
              <span>{lightboxImage.caption}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="border border-[#F4F3EE]/30 px-2.5 py-1 text-[11px] hover:bg-[#F4F3EE]/10 cursor-pointer"
              >
                {isZh ? '关闭' : 'Close'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ExternalLink,
  Fingerprint,
  Mic,
  MicOff,
  Monitor,
  Music2,
  Pause,
  Play,
  Settings2,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { wsUrl } from '../../apiBase.ts';
import { dispatchAgentClientActions } from '../../agent/agentClient.ts';
import { useOptionalPlayerContext } from '../../music/PlayerContext.tsx';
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
import { jarvisBus, type JarvisDaemonPhase } from '../../services/jarvis/jarvisBus.ts';
import {
  executeDesktopBridgeAction,
  getStoredBridgeToken,
  pollJarvisDesktopEvents,
  probeJarvisDesktop,
  publishJarvisScreenFrame,
  runAutonomousDesktopTask,
  subscribeToAutonomousTask,
  uploadBookPayloadToLibrary,
  type JarvisDesktopStatus,
} from '../../services/jarvis/localDesktopBridge.ts';
import { isMobileDevice, tryMobileNativeAction } from '../../services/jarvis/mobileDeviceBridge.ts';
import {
  isJarvisSleepPhrase,
  matchJarvisWakePhrase,
  parseInstantJarvisCommand,
} from '../../services/jarvis/instantCommandRouter.ts';

const WAKE_DISABLED_KEY = 'one_jarvis_wake_disabled';

function getSpeechRecognitionCtor(): (new () => any) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => any;
    webkitSpeechRecognition?: new () => any;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** Subtle, refined two-tone warm chime when "贾维斯" wakes up (95ms, whisper-soft). */
function playWarmWakeChime(ctx: AudioContext | null): void {
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes = [523.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.055);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.055 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.055 + 0.095);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.11);
    });
  } catch {
    // ignore chime error
  }
}

interface OneJarvisHudProps {
  lang: Language;
  activeTab: string;
  user: User | null;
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
  '贾维斯，接入全站中枢。',
  '我是主人，现在核验我的专属声纹。',
  '随时待命，听候我的指令。',
];

const ENROLL_PHRASES_EN = [
  'Jarvis, bring full-site control online.',
  'Verify my owner voiceprint now.',
  'Stand by in the background for commands.',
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

/**
 * J.A.R.V.I.S. (贾维斯) — Zero-Full-Screen Background Consciousness Daemon
 *
 * - No standalone full-screen modal, no cluttered button rows, no bottom-right floating pills.
 * - Toggled from the quiet "贾维斯" switch right next to the ONE wordmark (or Option/Alt + Space).
 * - Uses Real-Time Interpreter-grade high-sensitivity audio chain (85Hz highpass + DynamicsCompressor
 *   + 2.6x soft-voice gain boost + Gemini Live START_SENSITIVITY_HIGH) so even quiet speech is heard instantly.
 * - Directly controls the entire app (auto-switches to AI Center to paint/code, auto-downloads & opens books
 *   in Library, launches Interpreter/Language/Messages/Browser, or speaks concise answers without switching pages).
 * - Renders ONLY a whisper-quiet top ambient status pill while active + a compact anchored settings popover on demand.
 */
export const OneJarvisHud: React.FC<OneJarvisHudProps> = ({ lang, activeTab, user }) => {
  const isZh = lang === 'zh';
  const player = useOptionalPlayerContext();
  const hasActiveMusic = Boolean(player?.sessionActivated && player?.currentTrack && !player?.userStopped);
  const isMusicPlaying = Boolean(hasActiveMusic && player?.state.isPlaying);
  const musicNeedsTap = Boolean(hasActiveMusic && player?.needsUserTap);
  const musicTrack = hasActiveMusic ? player?.currentTrack : null;

  const [wakeWordEnabled, setWakeWordEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(WAKE_DISABLED_KEY) !== '1';
  });
  const [active, setActive] = useState(false);
  const [phase, setPhase] = useState<JarvisDaemonPhase>(() => {
    if (typeof window === 'undefined') return 'standby';
    return window.localStorage.getItem(WAKE_DISABLED_KEY) === '1' ? 'off' : 'standby';
  });
  const [isMuted, setIsMuted] = useState(false);
  const [statusLine, setStatusLine] = useState('');
  const [assistantLine, setAssistantLine] = useState('');
  const [showInlineCard, setShowInlineCard] = useState(false);
  const [sources, setSources] = useState<JarvisSourceRef[]>([]);
  const [meter, setMeter] = useState({ inLvl: 0, outLvl: 0 });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [pairCopied, setPairCopied] = useState(false);
  const [desktopStatus, setDesktopStatus] = useState<JarvisDesktopStatus>({ connected: false });
  // Browser capture is opt-in each page load. A green state means an actual
  // getDisplayMedia stream exists, never just a saved preference.
  const [screenVisionOn, setScreenVisionOn] = useState(false);

  const [selectedVoice, setSelectedVoice] = useState<string>(() => {
    if (typeof window === 'undefined') return 'Charon';
    return window.localStorage.getItem('one_jarvis_voice') || 'Charon';
  });

  // Local Owner Voiceprint state (lives cleanly inside the tiny settings popover)
  const [voiceprintProfile, setVoiceprintProfile] = useState<StoredOwnerVoiceprint | null>(() => loadOwnerVoiceprint());
  const [voiceprintCheck, setVoiceprintCheck] = useState<VoiceprintCheckResult>(() => ({
    enrolled: Boolean(loadOwnerVoiceprint()),
    verified: false,
    score: 0,
    ownerName: loadOwnerVoiceprint()?.ownerName || '',
  }));
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollOwnerName, setEnrollOwnerName] = useState<string>(
    () => loadOwnerVoiceprint()?.ownerName || user?.displayName || user?.username || (lang === 'zh' ? '先生' : 'Sir'),
  );
  const [enrollStep, setEnrollStep] = useState(0);
  const [enrollSamples, setEnrollSamples] = useState<number[][]>([]);
  const [enrollRecording, setEnrollRecording] = useState(false);
  const [enrollLevel, setEnrollLevel] = useState(0);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  // Refs
  const activeRef = useRef(false);
  const wakeWordEnabledRef = useRef(wakeWordEnabled);
  const wakeRecRef = useRef<any>(null);
  const wakeRunningRef = useRef(false);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const wakeDebounceTimerRef = useRef<number | null>(null);
  const wakeDeniedRef = useRef(false);
  const wakeBackoffMsRef = useRef(350);
  const externalMicBusyRef = useRef(false);
  const idleStandbyTimerRef = useRef<number | null>(null);
  const sleepDelayTimerRef = useRef<number | null>(null);
  const turnTranscriptRef = useRef<string>('');
  const turnDispatchTimerRef = useRef<number | null>(null);
  const lastInstantDispatchedRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const recentActionKeysRef = useRef<Map<string, number>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const screenShareStreamRef = useRef<MediaStream | null>(null);
  const screenShareVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenShareCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenShareTimerRef = useRef<number | null>(null);
  const screenFrameRelayBusyRef = useRef(false);
  const micStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const captureProcRef = useRef<ScriptProcessorNode | null>(null);
  const captureAnalyserRef = useRef<AnalyserNode | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const playOutNodeRef = useRef<AudioNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeAudioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const inputLevelRef = useRef<number>(0);
  const outputLevelRef = useRef<number>(0);
  const isMutedRef = useRef<boolean>(false);
  const isSpeakingRef = useRef<boolean>(false);
  const liveVoiceVectorsRef = useRef<number[][]>([]);
  const lastVoiceVerifyAtRef = useRef<number>(0);
  const activeTabRef = useRef<string>(activeTab);
  const inlineFadeTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const desktopEventCursorRef = useRef(0);
  const settingsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    wakeWordEnabledRef.current = wakeWordEnabled;
  }, [wakeWordEnabled]);

  // Sync compact state to jarvisBus so ONE-adjacent switch buttons reflect live state everywhere
  useEffect(() => {
    jarvisBus.setState({
      active,
      wakeWordEnabled,
      phase,
      statusText: statusLine,
      inputLevel: meter.inLvl,
      outputLevel: meter.outLvl,
      settingsOpen,
      ownerVerified: voiceprintCheck.verified,
    });
  }, [active, wakeWordEnabled, phase, statusLine, meter.inLvl, meter.outLvl, settingsOpen, voiceprintCheck.verified]);

  // The always-mounted HUD keeps the authenticated desktop event stream warm
  // while the user moves between pages. AI Center renders the same bus events.
  useEffect(() => {
    if (!desktopStatus.connected) return;
    let disposed = false;
    let polling = false;
    const poll = async () => {
      if (disposed || polling) return;
      polling = true;
      try {
        const batch = await pollJarvisDesktopEvents(desktopEventCursorRef.current);
        if (!batch || disposed) return;
        if (batch.events.length) jarvisBus.publishDesktopEvents(batch.events);
        desktopEventCursorRef.current = Math.max(desktopEventCursorRef.current, batch.cursor);
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 4500);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [desktopStatus.connected]);

  // Low-overhead meter sync while active (avoids 12fps full React re-render storms)
  useEffect(() => {
    if (!active) {
      setMeter({ inLvl: 0, outLvl: 0 });
      return;
    }
    const id = window.setInterval(() => {
      const nextIn = inputLevelRef.current;
      const nextOut = outputLevelRef.current;
      setMeter((prev) =>
        Math.abs(prev.inLvl - nextIn) > 0.06 || Math.abs(prev.outLvl - nextOut) > 0.06
          ? { inLvl: nextIn, outLvl: nextOut }
          : prev,
      );
    }, 220);
    return () => window.clearInterval(id);
  }, [active]);

  // Push live page telemetry to active Jarvis consciousness whenever user navigates
  useEffect(() => {
    activeTabRef.current = activeTab;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(
          JSON.stringify({
            type: 'context',
            bridgeToken: getStoredBridgeToken() || undefined,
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

  // Silently probe Standalone J.A.R.V.I.S. Desktop Daemon (127.0.0.1:18791) on mount & when settings open
  useEffect(() => {
    let alive = true;
    const check = () => {
      void probeJarvisDesktop().then((st) => {
        if (alive) setDesktopStatus(st);
      });
    };
    check();
    const id = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [settingsOpen]);

  // ON-DEMAND Screen Vision (NO background 4.2s 150KB JPEG polling that choked bandwidth & caused voice stutter!).
  // Screen snapshots are captured instantaneously on demand when the user asks to see their screen or runs an autonomous task.

  // Close tiny settings popover on outside click
  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
        setEnrollOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [settingsOpen]);

  const dispatchJarvisActionsDeduped = useCallback(
    (actions: Array<Record<string, unknown>>) => {
      const now = Date.now();
      const regularActions: Array<Record<string, unknown>> = [];
      for (const act of actions) {
        const isPlayMusicCtrl = act?.type === 'play_music' && act?.control && act.control !== 'play';
        const key = `${String(act?.type || '')}:${String(act?.control || '')}:${String(act?.desktopAction || act?.tab || act?.space || act?.bookId || act?.prompt || act?.query || '').slice(0, 60)}`;
        const prevAt = recentActionKeysRef.current.get(key) || 0;
        const dedupeWindowMs = isPlayMusicCtrl ? 650 : 4500;
        if (now - prevAt < dedupeWindowMs) continue;
        recentActionKeysRef.current.set(key, now);

        if (act?.type === 'autonomous_desktop_task' && typeof act.goal === 'string' && act.goal.trim()) {
          const goal = act.goal.trim();
          const existingTaskId = typeof act.taskId === 'string' && act.taskId.trim() ? act.taskId.trim() : '';
          setPhase('executing');
          setStatusLine(isZh ? `贾维斯正在全自动多步执行：${goal.slice(0, 26)}…` : `Running autonomous task…`);
          const onProg = (progressMsg: string) => {
            setStatusLine(progressMsg);
            setAssistantLine(progressMsg);
            setShowInlineCard(true);
          };
          const onVis = (b64Jpeg: string) => {
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              try {
                wsRef.current.send(JSON.stringify({ type: 'vision_frame', data: b64Jpeg, mimeType: 'image/jpeg' }));
              } catch {}
            }
          };
          const taskPromise = existingTaskId
            ? subscribeToAutonomousTask(existingTaskId, onProg, onVis)
            : runAutonomousDesktopTask(goal, onProg, onVis);
          void taskPromise.then((res) => {
            setStatusLine(res.summary);
            setAssistantLine(res.summary);
            setShowInlineCard(true);
            scheduleInlineFade(9000);
            setPhase((prev) => (prev === 'executing' ? 'listening' : prev));
            if (res.importedBookId) {
              dispatchAgentClientActions([
                { type: 'open_book_by_id', bookId: res.importedBookId, autoRead: true },
              ]);
            }
            if (wsRef.current?.readyState === WebSocket.OPEN && res.summary) {
              try {
                wsRef.current.send(
                  JSON.stringify({
                    type: 'jarvis_desktop_result',
                    action: 'autonomous_desktop_task',
                    ok: res.ok,
                    summary: res.summary,
                  }),
                );
              } catch {}
            }
          });
          continue;
        }

        if (act?.type === 'upload_imported_book' && act.payload && typeof act.payload === 'object') {
          setPhase('executing');
          void uploadBookPayloadToLibrary(act.payload as Record<string, any>, (progressMsg) => {
            setStatusLine(progressMsg);
          }).then((res) => {
            setStatusLine(res.summary);
            setAssistantLine(res.summary);
            setShowInlineCard(true);
            scheduleInlineFade(8000);
            setPhase((prev) => (prev === 'executing' ? 'listening' : prev));
            if (res.importedBookId) {
              dispatchAgentClientActions([
                { type: 'open_book_by_id', bookId: res.importedBookId, autoRead: true },
              ]);
            }
          });
          continue;
        }

        if (act?.type === 'desktop_bridge' && typeof act.desktopAction === 'string') {
          const dAction = act.desktopAction;
          const dArgs = (act.args && typeof act.args === 'object' ? act.args : {}) as Record<string, unknown>;
          const fallbackQuery = typeof act.fallbackQuery === 'string' ? act.fallbackQuery : '';
          // On a mobile phone without an active Mac relay, use official native mobile URL schemes directly!
          if (isMobileDevice() && !desktopStatus.connected) {
            const mob = tryMobileNativeAction(dAction, dArgs);
            if (mob.handled) {
              setStatusLine(mob.summary);
              setAssistantLine(mob.summary);
              setShowInlineCard(true);
              scheduleInlineFade(7000);
              continue;
            }
          }
          setPhase('executing');
          void executeDesktopBridgeAction(dAction, dArgs, (progressMsg) => {
            setStatusLine(progressMsg);
          }).then((res) => {
            setStatusLine(res.summary);
            setAssistantLine(res.summary);
            setShowInlineCard(true);
            scheduleInlineFade(8000);
            setPhase((prev) => (prev === 'executing' ? 'listening' : prev));
            if (res.importedBookId) {
              dispatchAgentClientActions([
                { type: 'open_book_by_id', bookId: res.importedBookId, autoRead: true },
              ]);
            } else if (res.desktopOffline && fallbackQuery) {
              dispatchAgentClientActions([{ type: 'open_book', query: fallbackQuery }]);
            }
            if (wsRef.current?.readyState === WebSocket.OPEN && res.screenshotBase64) {
              try {
                wsRef.current.send(
                  JSON.stringify({ type: 'vision_frame', data: res.screenshotBase64, mimeType: 'image/jpeg' }),
                );
              } catch {}
            }
            if (wsRef.current?.readyState === WebSocket.OPEN && res.summary) {
              const shouldSpeakBack =
                dAction === 'system_diagnostics' ||
                dAction === 'observe_computer' ||
                dAction === 'screen_snapshot' ||
                dAction === 'find_files' ||
                dAction === 'send_wechat_message' ||
                dAction === 'real_browser_book_import' ||
                dAction === 'import_local_book' ||
                !res.ok;
              if (shouldSpeakBack) {
                try {
                  wsRef.current.send(
                    JSON.stringify({
                      type: 'jarvis_desktop_result',
                      action: dAction,
                      ok: res.ok,
                      summary: res.summary,
                    }),
                  );
                } catch {}
              }
            }
          });
          continue;
        }
        regularActions.push(act);
      }
      if (recentActionKeysRef.current.size > 40) {
        for (const [k, ts] of recentActionKeysRef.current) {
          if (now - ts > 8000) recentActionKeysRef.current.delete(k);
        }
      }
      if (regularActions.length > 0) {
        dispatchAgentClientActions(regularActions);
      }
    },
    [],
  );

  const scheduleInlineFade = useCallback((delayMs = 6500) => {
    if (inlineFadeTimerRef.current !== null) {
      window.clearTimeout(inlineFadeTimerRef.current);
    }
    inlineFadeTimerRef.current = window.setTimeout(() => {
      if (!isSpeakingRef.current) {
        setShowInlineCard(false);
      }
    }, delayMs);
  }, []);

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

  const sendScreenVisionState = useCallback((visionActive: boolean) => {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: 'context', visionActive }));
    } catch {}
  }, []);

  const captureAndSendScreenFrame = useCallback(() => {
    const stream = screenShareStreamRef.current;
    const video = screenShareVideoRef.current;
    const ws = wsRef.current;
    if (!stream?.active || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;

    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    if (!sourceWidth || !sourceHeight) return;
    const scale = Math.min(1, 1024 / sourceWidth, 576 / sourceHeight);
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = screenShareCanvasRef.current || document.createElement('canvas');
    screenShareCanvasRef.current = canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    try {
      context.drawImage(video, 0, 0, width, height);
      const data = canvas.toDataURL('image/jpeg', 0.56).split(',')[1];
      if (data && data.length > 100) {
        if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount <= 1_500_000) {
          ws.send(JSON.stringify({ type: 'vision_frame', data, mimeType: 'image/jpeg' }));
        }
        if (!screenFrameRelayBusyRef.current) {
          screenFrameRelayBusyRef.current = true;
          void publishJarvisScreenFrame(data).finally(() => {
            screenFrameRelayBusyRef.current = false;
          });
        }
      }
    } catch {
      // A frame can be unavailable while the browser switches captured surfaces.
    }
  }, []);

  const stopScreenVision = useCallback((showNotice = false) => {
    if (screenShareTimerRef.current !== null) {
      window.clearInterval(screenShareTimerRef.current);
      screenShareTimerRef.current = null;
    }
    const stream = screenShareStreamRef.current;
    screenShareStreamRef.current = null;
    void publishJarvisScreenFrame(null);
    if (stream) {
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
    }
    const video = screenShareVideoRef.current;
    screenShareVideoRef.current = null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    setScreenVisionOn(false);
    sendScreenVisionState(false);
    if (showNotice) {
      setStatusLine(isZh ? '已停止屏幕共享' : 'Screen sharing stopped');
    }
  }, [isZh, sendScreenVisionState]);

  const startScreenVision = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatusLine(isZh ? '当前浏览器不支持屏幕共享' : 'Screen sharing is not supported in this browser');
      return;
    }
    try {
      // The browser's own picker is the consent boundary. Audio is never captured.
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      screenShareStreamRef.current = stream;
      screenShareVideoRef.current = video;
      for (const track of stream.getVideoTracks()) {
        track.onended = () => stopScreenVision(false);
      }
      await video.play();
      setScreenVisionOn(true);
      const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
      setStatusLine(
        isZh
          ? surface === 'monitor'
            ? '整个屏幕已共享 · 贾维斯正在看并可操控 Mac'
            : '窗口已共享 · 若要操控整台 Mac，请选择“整个屏幕”'
          : surface === 'monitor'
            ? 'Entire screen shared · J.A.R.V.I.S. can see and control the Mac'
            : 'Window shared · choose “Entire Screen” to control the whole Mac',
      );
      sendScreenVisionState(true);
      captureAndSendScreenFrame();
      screenShareTimerRef.current = window.setInterval(captureAndSendScreenFrame, 1100);
    } catch (error) {
      stopScreenVision(false);
      const name = String((error as { name?: string })?.name || '');
      if (name === 'AbortError') {
        setStatusLine(isZh ? '未选择共享屏幕' : 'No screen was selected');
      } else {
        setStatusLine(isZh ? '屏幕共享未能启动，请在浏览器中允许后重试' : 'Could not start screen sharing; allow it in the browser and try again');
      }
    }
  }, [captureAndSendScreenFrame, isZh, sendScreenVisionState, stopScreenVision]);

  useEffect(() => () => {
    if (screenShareTimerRef.current !== null) window.clearInterval(screenShareTimerRef.current);
    void publishJarvisScreenFrame(null);
    const stream = screenShareStreamRef.current;
    screenShareStreamRef.current = null;
    stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    const video = screenShareVideoRef.current;
    screenShareVideoRef.current = null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }, []);

  const stopWakeSentinel = useCallback(() => {
    if (wakeRestartTimerRef.current !== null) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    if (wakeDebounceTimerRef.current !== null) {
      window.clearTimeout(wakeDebounceTimerRef.current);
      wakeDebounceTimerRef.current = null;
    }
    wakeRunningRef.current = false;
    const rec = wakeRecRef.current;
    wakeRecRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort?.();
        rec.stop?.();
      } catch {}
    }
  }, []);

  const clearActivityTimers = useCallback(() => {
    if (idleStandbyTimerRef.current !== null) {
      window.clearTimeout(idleStandbyTimerRef.current);
      idleStandbyTimerRef.current = null;
    }
    if (sleepDelayTimerRef.current !== null) {
      window.clearTimeout(sleepDelayTimerRef.current);
      sleepDelayTimerRef.current = null;
    }
    if (turnDispatchTimerRef.current !== null) {
      window.clearTimeout(turnDispatchTimerRef.current);
      turnDispatchTimerRef.current = null;
    }
    turnTranscriptRef.current = '';
  }, []);

  const teardownSession = useCallback(() => {
    clearActivityTimers();
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (inlineFadeTimerRef.current !== null) {
      window.clearTimeout(inlineFadeTimerRef.current);
      inlineFadeTimerRef.current = null;
    }
    flushPlaybackAudio();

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
      playOutNodeRef.current = null;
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
  }, [clearActivityTimers, flushPlaybackAudio]);

  const returnToStandby = useCallback(() => {
    activeRef.current = false;
    setActive(false);
    setPhase(wakeWordEnabledRef.current ? 'standby' : 'off');
    setStatusLine('');
    setAssistantLine('');
    setShowInlineCard(false);
    setSettingsOpen(false);
    setEnrollOpen(false);
    setSources([]);
    teardownSession();
  }, [teardownSession]);

  const stopJarvis = useCallback(() => {
    returnToStandby();
  }, [returnToStandby]);

  const touchIdleStandbyTimer = useCallback(() => {
    if (idleStandbyTimerRef.current !== null) {
      window.clearTimeout(idleStandbyTimerRef.current);
    }
    // After 55s of quiet inactivity, smoothly slip back into silent always-on standby
    idleStandbyTimerRef.current = window.setTimeout(() => {
      if (activeRef.current && !isSpeakingRef.current) {
        returnToStandby();
      }
    }, 55_000);
  }, [returnToStandby]);

  /** Synchronously unlock & prime the Web Audio output context inside the user click gesture (critical for iOS Safari / mobile). */
  const ensureUnlockedPlaybackContext = useCallback(() => {
    try {
      // Also unlock the hidden music <audio> element synchronously inside the same click gesture (iOS Safari)
      window.dispatchEvent(new Event('eo-audio-unlock'));
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!playCtxRef.current || playCtxRef.current.state === 'closed') {
        const ctx = new AudioCtx({ sampleRate: 24000 });
        // Output clarity chain: gentle compressor + 1.18x warm presence gain so voice is clear on phone speakers
        const outComp = ctx.createDynamicsCompressor();
        outComp.threshold.value = -16;
        outComp.knee.value = 18;
        outComp.ratio.value = 3;
        outComp.attack.value = 0.005;
        outComp.release.value = 0.12;
        const outGain = ctx.createGain();
        outGain.gain.value = 1.18;
        outComp.connect(outGain);
        outGain.connect(ctx.destination);
        playCtxRef.current = ctx;
        playOutNodeRef.current = outComp;
        nextPlayTimeRef.current = ctx.currentTime;
      }
      const ctx = playCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      // Play 1-sample silent buffer to guarantee iOS WebKit audio session unlock
      const silent = ctx.createBuffer(1, 1, 24000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore unlock errors
    }
  }, []);

  const schedulePcm24kChunk = useCallback(
    (base64: string) => {
      try {
        if (!playCtxRef.current || playCtxRef.current.state === 'closed') {
          ensureUnlockedPlaybackContext();
        }
        const ctx = playCtxRef.current;
        if (!ctx) return;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }

        const samples = pcm24kBase64ToFloat32(base64);
        if (samples.length === 0) return;

        let sq = 0;
        for (let i = 0; i < samples.length; i += 4) sq += samples[i] * samples[i];
        const rms = Math.sqrt(sq / Math.max(1, samples.length / 4));
        outputLevelRef.current = Math.min(1, rms * 4.5);

        const audioBuf = ctx.createBuffer(1, samples.length, 24000);
        audioBuf.copyToChannel(samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(playOutNodeRef.current || ctx.destination);

        // 65ms jitter cushion eliminates audio crackling/stuttering over cross-region WSS while staying instant
        const startAt = Math.max(ctx.currentTime + 0.065, nextPlayTimeRef.current);
        nextPlayTimeRef.current = startAt + audioBuf.duration;
        activeAudioSourcesRef.current.add(src);
        isSpeakingRef.current = true;
        setPhase('speaking');
        touchIdleStandbyTimer();

        src.onended = () => {
          activeAudioSourcesRef.current.delete(src);
          if (activeAudioSourcesRef.current.size === 0) {
            isSpeakingRef.current = false;
            outputLevelRef.current = 0;
            setPhase((prev) => (prev === 'speaking' ? (isMutedRef.current ? 'muted' : 'listening') : prev));
            scheduleInlineFade(6000);
            touchIdleStandbyTimer();
          }
        };
        src.start(startAt);
      } catch {
        // ignore audio decode glitch
      }
    },
    [ensureUnlockedPlaybackContext, scheduleInlineFade, touchIdleStandbyTimer],
  );

  const startJarvis = useCallback(
    async (opts?: { voiceOverride?: string; initialCommand?: string; wakeTriggered?: boolean }) => {
      stopWakeSentinel();
      teardownSession();
      // Unlock Web Audio playback synchronously inside the user/wake flow BEFORE any await (critical on iOS/mobile)
      ensureUnlockedPlaybackContext();
      if (opts?.wakeTriggered) {
        playWarmWakeChime(playCtxRef.current);
      }

      activeRef.current = true;
      setActive(true);
      setIsMuted(false);
      isMutedRef.current = false;
      setPhase('connecting');
      setStatusLine(isZh ? '贾维斯已应声上线…' : 'J.A.R.V.I.S. coming online…');
      setAssistantLine('');
      setShowInlineCard(false);
      setSources([]);
      touchIdleStandbyTimer();

      const storedVp = loadOwnerVoiceprint();
      const voiceToUse = opts?.voiceOverride || selectedVoice || 'Charon';

      // 1. Acquire microphone with studio-grade high-sensitivity soft-voice boost chain
      //    (matches Real-Time Interpreter sensitivity so quiet speech is picked up immediately)
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        if (!activeRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;

        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const capCtx = new AudioCtx();
        if (capCtx.state === 'suspended') {
          await capCtx.resume().catch(() => {});
        }
        captureCtxRef.current = capCtx;

        const source = capCtx.createMediaStreamSource(stream);

        // Studio voice front-end: 85Hz highpass + soft DynamicsCompressor + 1.85x presence gain
        // (Matches Real-Time Interpreter sensitivity — guarantees quiet laptop/phone/AirPods mics are ALWAYS heard!)
        const highpass = capCtx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 85;
        highpass.Q.value = 0.7;

        const compressor = capCtx.createDynamicsCompressor();
        compressor.threshold.value = -28;
        compressor.knee.value = 18;
        compressor.ratio.value = 3.5;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.14;

        const boostGain = capCtx.createGain();
        boostGain.gain.value = 1.85;

        const analyser = capCtx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.25;
        captureAnalyserRef.current = analyser;

        const processor = capCtx.createScriptProcessor(4096, 1, 1);
        captureProcRef.current = processor;

        const silentGain = capCtx.createGain();
        silentGain.gain.value = 0;

        source.connect(highpass);
        highpass.connect(compressor);
        compressor.connect(boostGain);
        boostGain.connect(analyser);
        analyser.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(capCtx.destination);

        // Stream continuous clean PCM16 directly to Gemini Live's native neural VAD whenever unmuted!
        // (Eliminates the previous vocalRatio gate bug that silently dropped quiet laptop/AirPods mics!)
        let bargeInFrames = 0;
        let echoLockUntil = 0;
        let wasSpeaking = false;
        let vpFrameCounter = 0;

        processor.onaudioprocess = (e) => {
          if (!activeRef.current) return;
          const rawInput = e.inputBuffer.getChannelData(0);
          const inputCopy = new Float32Array(rawInput.length);
          inputCopy.set(rawInput);

          let sumSq = 0;
          for (let i = 0; i < inputCopy.length; i += 2) sumSq += inputCopy[i] * inputCopy[i];
          const rms = Math.sqrt(sumSq / Math.max(1, inputCopy.length / 2));

          if (isMutedRef.current) {
            inputLevelRef.current = 0;
            return;
          }

          const now = Date.now();

          // While Jarvis speaker is playing + 240ms echo tail: suppress echo, allow crisp intentional barge-in
          if (isSpeakingRef.current) {
            wasSpeaking = true;
            echoLockUntil = now + 240;
          } else if (wasSpeaking) {
            wasSpeaking = false;
            echoLockUntil = now + 240;
          }

          const inEchoLock = isSpeakingRef.current || now < echoLockUntil;
          if (inEchoLock) {
            inputLevelRef.current = 0;
            if (isSpeakingRef.current && rms > 0.065) {
              bargeInFrames += 1;
              if (bargeInFrames >= 2) {
                bargeInFrames = 0;
                flushPlaybackAudio();
                if (wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
                }
              }
            } else {
              bargeInFrames = 0;
            }
            return;
          }
          bargeInFrames = 0;

          inputLevelRef.current = Math.min(1, rms * 6.5);

          // Local owner voiceprint verification sampled every 4th frame (cuts main-thread FFT overhead 75%)
          vpFrameCounter += 1;
          if (vpFrameCounter % 4 === 0 && rms > 0.015 && captureAnalyserRef.current) {
            const feat = extractFrameFeatureVector(captureAnalyserRef.current, capCtx.sampleRate);
            if (feat) {
              liveVoiceVectorsRef.current.push(feat.vector);
              if (liveVoiceVectorsRef.current.length > 18) {
                liveVoiceVectorsRef.current.shift();
              }
              if (liveVoiceVectorsRef.current.length >= 6 && now - lastVoiceVerifyAtRef.current > 2000) {
                lastVoiceVerifyAtRef.current = now;
                const check = verifyLiveVoiceVectors(liveVoiceVectorsRef.current);
                if (check.enrolled) {
                  setVoiceprintCheck(check);
                }
              }
            }
          }

          // Stream every frame cleanly to Gemini Live native neural VAD (zero dropped syllables!)
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            const b64 = float32ToPcm16Base64(inputCopy, capCtx.sampleRate);
            wsRef.current.send(JSON.stringify({ type: 'audio', data: b64 }));
          }
        };
      } catch {
        setStatusLine(isZh ? '未获取麦克风权限，请在浏览器允许麦克风' : 'Microphone permission required');
        setPhase('muted');
        setIsMuted(true);
        isMutedRef.current = true;
        return;
      }

      // 2. Open full-duplex WebSocket to /ws/ai-live in jarvis background mode
      const profileKey = getProfileKey();
      const socket = new WebSocket(wsUrl(`/ws/ai-live?profileKey=${encodeURIComponent(profileKey)}`));
      wsRef.current = socket;

      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            type: 'init',
            sessionMode: 'jarvis',
            lang: isZh ? 'zh' : 'en',
            aiName: '贾维斯',
            voiceName: voiceToUse,
            ownerVerified: voiceprintCheck.verified,
            ownerName: storedVp?.ownerName || user?.displayName || user?.username || (isZh ? '先生' : 'Sir'),
            visionActive: Boolean(screenShareStreamRef.current?.active),
            bridgeToken: getStoredBridgeToken() || undefined,
            ...(opts?.initialCommand ? { initialCommand: opts.initialCommand } : {}),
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
          setPhase(isMutedRef.current ? 'muted' : 'listening');
          setStatusLine(isZh ? '贾维斯在线 · 直说即可' : 'J.A.R.V.I.S. online · Speak naturally');
          touchIdleStandbyTimer();
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          schedulePcm24kChunk(msg.data);
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          const piece = msg.text;
          if (piece.trim()) {
            touchIdleStandbyTimer();
            // Accumulate incremental transcript chunks into the full spoken sentence!
            turnTranscriptRef.current = `${turnTranscriptRef.current}${piece}`.slice(-180);
            const fullUtterance = turnTranscriptRef.current.trim();
            setStatusLine(isZh ? `听到：${fullUtterance}` : `Heard: ${fullUtterance}`);
            if (isJarvisSleepPhrase(fullUtterance)) {
              if (sleepDelayTimerRef.current !== null) window.clearTimeout(sleepDelayTimerRef.current);
              sleepDelayTimerRef.current = window.setTimeout(() => {
                if (activeRef.current) returnToStandby();
              }, 2200);
            } else {
              // Debounced 220ms full-utterance local fast-path so multi-word commands ("打开AI执行", "打开图书馆") fire immediately!
              if (turnDispatchTimerRef.current !== null) window.clearTimeout(turnDispatchTimerRef.current);
              turnDispatchTimerRef.current = window.setTimeout(() => {
                const textNow = turnTranscriptRef.current.trim();
                if (!textNow) return;
                const now = Date.now();
                if (
                  textNow !== lastInstantDispatchedRef.current.text ||
                  now - lastInstantDispatchedRef.current.at > 4000
                ) {
                  const fastPlan = parseInstantJarvisCommand(textNow);
                  if (fastPlan) {
                    lastInstantDispatchedRef.current = { text: textNow, at: now };
                    dispatchJarvisActionsDeduped(fastPlan.actions);
                    setStatusLine(isZh ? fastPlan.ackZh : fastPlan.ackEn);
                  }
                }
              }, 220);
            }
          }
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          // Jarvis began replying -> clear accumulated user utterance buffer for the next turn
          turnTranscriptRef.current = '';
          const chunk = msg.text;
          if (chunk) {
            setAssistantLine((prev) => {
              const next = (prev + chunk).slice(-220);
              return next;
            });
            setShowInlineCard(true);
            scheduleInlineFade(7000);
          }
          return;
        }

        if (msg.type === 'turn_complete') {
          turnTranscriptRef.current = '';
          // Next spoken reply starts a fresh concise subtitle
          scheduleInlineFade(5500);
          return;
        }

        if (msg.type === 'interrupted') {
          flushPlaybackAudio();
          setAssistantLine('');
          setPhase(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        if (msg.type === 'jarvis_tool_event') {
          const label = String(msg.label || '').trim();
          if (msg.status === 'running') {
            setPhase('executing');
            setAssistantLine('');
            if (label) setStatusLine(label);
          } else {
            if (label) setStatusLine(label);
            setPhase((prev) => (prev === 'executing' ? 'listening' : prev));
          }
          return;
        }

        if (msg.type === 'jarvis_client_action' && msg.action) {
          dispatchJarvisActionsDeduped([msg.action]);
          return;
        }

        if (msg.type === 'jarvis_sources' && Array.isArray(msg.sources)) {
          setSources(msg.sources.slice(0, 3));
          return;
        }

        if (msg.type === 'live_unavailable' || msg.type === 'live_error') {
          setStatusLine(isZh ? '实时语音链路暂不可用，请稍后重试' : 'Live voice channel unavailable');
          setPhase('muted');
        }
      };

      socket.onerror = () => {
        setStatusLine(isZh ? '语音连接波动，正在自动重连…' : 'Reconnecting voice link…');
      };

      socket.onclose = () => {
        if (activeRef.current) {
          setPhase('connecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (activeRef.current) {
              void startJarvis({ voiceOverride: voiceToUse });
            }
          }, 1800);
        }
      };
    },
    [
      ensureUnlockedPlaybackContext,
      flushPlaybackAudio,
      isZh,
      returnToStandby,
      scheduleInlineFade,
      schedulePcm24kChunk,
      selectedVoice,
      stopWakeSentinel,
      teardownSession,
      touchIdleStandbyTimer,
      user?.displayName,
      user?.username,
      voiceprintCheck.verified,
    ],
  );

  // Instant Wake-Word Handler: executes deterministic local commands in <50ms AND wakes full-duplex Jarvis in parallel!
  const handleWakeTriggered = useCallback(
    (trailingCommand: string) => {
      if (activeRef.current) return;
      const cleanCmd = trailingCommand.trim();
      let initialCommand: string | undefined = cleanCmd || undefined;
      if (cleanCmd) {
        const fastPlan = parseInstantJarvisCommand(cleanCmd);
        if (fastPlan) {
          lastInstantDispatchedRef.current = { text: cleanCmd, at: Date.now() };
          dispatchJarvisActionsDeduped(fastPlan.actions);
          initialCommand = isZh
            ? `[系统提示：前端已在50毫秒内完成「${fastPlan.ackZh}」，请用极简自然真人语气确认一句即可，不要重复调用跳转工具] 用户原话：${cleanCmd}`
            : `[System note: UI already executed "${fastPlan.ackEn}" immediately. Confirm in 1 crisp natural sentence without calling navigation tools again.] User said: ${cleanCmd}`;
        }
      }
      void startJarvis({ wakeTriggered: true, initialCommand });
    },
    [isZh, startJarvis],
  );

  // Always-On Background Wake-Word Sentinel (listens silently for "贾维斯" / "Jarvis" with zero UI clutter)
  const startWakeSentinel = useCallback(() => {
    if (
      typeof window === 'undefined' ||
      !wakeWordEnabledRef.current ||
      activeRef.current ||
      externalMicBusyRef.current ||
      wakeDeniedRef.current ||
      wakeRunningRef.current ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    const RecCtor = getSpeechRecognitionCtor();
    if (!RecCtor) return;

    try {
      const rec = new RecCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 2;
      rec.lang = isZh ? 'zh-CN' : 'en-US';
      wakeRecRef.current = rec;
      wakeRunningRef.current = true;
      setPhase('standby');

      let pendingTrailing = '';
      // Rolling recent finalized window (6s) so "贾维斯" in segment 0 + "打开AI执行" in segment 1 ALWAYS fuse cleanly!
      const recentFinals: Array<{ text: string; at: number }> = [];
      const scheduleWakeFire = (cmd: string, delayMs: number) => {
        pendingTrailing = cmd;
        if (wakeDebounceTimerRef.current !== null) {
          window.clearTimeout(wakeDebounceTimerRef.current);
        }
        wakeDebounceTimerRef.current = window.setTimeout(() => {
          wakeDebounceTimerRef.current = null;
          if (!activeRef.current && wakeWordEnabledRef.current) {
            handleWakeTriggered(pendingTrailing);
          }
        }, delayMs);
      };

      rec.onresult = (ev: any) => {
        if (activeRef.current || !wakeWordEnabledRef.current) return;
        wakeBackoffMsRef.current = 350;
        const now = Date.now();
        let interimText = '';
        let hasFinal = false;
        for (let i = ev.resultIndex ?? 0; i < (ev.results?.length ?? 0); i++) {
          const r = ev.results[i];
          if (!r) continue;
          const best = String(r[0]?.transcript || '').trim();
          if (!best) continue;
          if (r.isFinal) {
            hasFinal = true;
            recentFinals.push({ text: best, at: now });
          } else {
            interimText += ` ${best}`;
          }
        }
        while (recentFinals.length > 0 && now - recentFinals[0].at > 6000) {
          recentFinals.shift();
        }
        const combined = `${recentFinals.map((f) => f.text).join(' ')} ${interimText}`.trim();
        const match = matchJarvisWakePhrase(combined);
        if (!match.matched) return;
        if (hasFinal) {
          // Finalized utterance -> fire immediately!
          recentFinals.length = 0;
          scheduleWakeFire(match.trailingCommand, 40);
        } else if (match.trailingCommand.length >= 2) {
          // User is speaking a full command right after "贾维斯" -> brief 360ms debounce to capture the full phrase
          scheduleWakeFire(match.trailingCommand, 360);
        } else {
          // User called "贾维斯" -> wait 300ms to see if a command follows, otherwise wake immediately!
          scheduleWakeFire('', 300);
        }
      };

      rec.onerror = (ev: any) => {
        const errCode = String(ev?.error || '');
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          wakeDeniedRef.current = true;
          stopWakeSentinel();
        }
      };

      rec.onend = () => {
        wakeRunningRef.current = false;
        if (wakeRecRef.current === rec) wakeRecRef.current = null;
        if (
          wakeWordEnabledRef.current &&
          !activeRef.current &&
          !externalMicBusyRef.current &&
          !wakeDeniedRef.current &&
          document.visibilityState === 'visible'
        ) {
          const delay = wakeBackoffMsRef.current;
          wakeBackoffMsRef.current = Math.min(1800, Math.round(wakeBackoffMsRef.current * 1.4));
          wakeRestartTimerRef.current = window.setTimeout(() => {
            startWakeSentinel();
          }, delay);
        }
      };

      rec.start();
    } catch {
      wakeRunningRef.current = false;
    }
  }, [handleWakeTriggered, isZh, stopWakeSentinel]);

  // Auto-arm always-on wake-word sentinel on site entry (immediate if mic granted, or silently on very first page interaction)
  useEffect(() => {
    if (!wakeWordEnabled) {
      stopWakeSentinel();
      if (!activeRef.current) setPhase('off');
      return;
    }
    if (active) {
      stopWakeSentinel();
      return;
    }

    setPhase('standby');

    let cancelled = false;
    const tryImmediateStart = async () => {
      try {
        if (navigator.permissions?.query) {
          const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (!cancelled && status.state === 'granted') {
            startWakeSentinel();
            return;
          }
        }
      } catch {
        // Safari/older browsers don't support microphone permissions query -> fall back to passive first-gesture arming
      }
    };
    void tryImmediateStart();

    // Arm seamlessly on the user's very first pointer/key interaction ANYWHERE on the site (zero need to click Jarvis!)
    let audioUnlockedOnce = false;
    const onFirstGesture = () => {
      if (!audioUnlockedOnce) {
        audioUnlockedOnce = true;
        window.dispatchEvent(new Event('eo-audio-unlock'));
      }
      if (!activeRef.current && wakeWordEnabledRef.current && !wakeRunningRef.current && !wakeDeniedRef.current) {
        startWakeSentinel();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (!activeRef.current && wakeWordEnabledRef.current && !wakeRunningRef.current && !wakeDeniedRef.current) {
          startWakeSentinel();
        }
      } else {
        stopWakeSentinel();
      }
    };
    const onExternalMicBusy = (e: Event) => {
      const busy = Boolean((e as CustomEvent<{ busy?: boolean }>).detail?.busy);
      externalMicBusyRef.current = busy;
      if (busy) {
        stopWakeSentinel();
      } else if (!activeRef.current && wakeWordEnabledRef.current) {
        startWakeSentinel();
      }
    };

    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('one-mic-busy', onExternalMicBusy);

    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('one-mic-busy', onExternalMicBusy);
      stopWakeSentinel();
    };
  }, [active, startWakeSentinel, stopWakeSentinel, wakeWordEnabled]);

  // Subscribe to jarvisBus actions dispatched by Navbar / DesktopSidebar / AIHub toggle buttons
  useEffect(() => {
    return jarvisBus.onAction((act) => {
      if (act.type === 'toggle') {
        if (activeRef.current) returnToStandby();
        else void startJarvis({ wakeTriggered: true });
      } else if (act.type === 'enable') {
        if (!activeRef.current) void startJarvis({ wakeTriggered: true, initialCommand: act.initialCommand });
      } else if (act.type === 'standby') {
        returnToStandby();
      } else if (act.type === 'disable') {
        setWakeWordEnabled(false);
        try {
          window.localStorage.setItem(WAKE_DISABLED_KEY, '1');
        } catch {}
        stopWakeSentinel();
        returnToStandby();
        setPhase('off');
      } else if (act.type === 'toggle_settings') {
        setSettingsOpen((v) => !v);
      } else if (act.type === 'toggle_mute') {
        setIsMuted((m) => {
          const next = !m;
          isMutedRef.current = next;
          setPhase(next ? 'muted' : 'listening');
          return next;
        });
      }
    });
  }, [returnToStandby, startJarvis, stopWakeSentinel]);

  // Global keyboard shortcut: Option/Alt + Space wakes Jarvis or returns to standby
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'Space') {
        e.preventDefault();
        if (activeRef.current) returnToStandby();
        else void startJarvis({ wakeTriggered: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [returnToStandby, startJarvis]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopWakeSentinel();
      teardownSession();
    };
  }, [stopWakeSentinel, teardownSession]);

  // Local 3-step owner voiceprint enrollment inside settings popover
  const handleRecordEnrollStep = async () => {
    if (enrollRecording) return;
    setEnrollError(null);
    setEnrollRecording(true);
    try {
      const vec = await recordVoiceprintSample({
        durationMs: 2200,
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
          setEnrollOpen(false);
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

  // When Jarvis is OFF and no music is active, render ZERO DOM clutter on screen!
  if ((!active && !hasActiveMusic) || typeof document === 'undefined') {
    return null;
  }

  const level = Math.max(meter.inLvl, meter.outLvl);
  const b1 = Math.max(4, Math.min(14, 4 + level * 12));
  const b2 = Math.max(5, Math.min(16, 6 + level * 13));
  const b3 = Math.max(4, Math.min(13, 4 + level * 10));
  const b4 = Math.max(4, Math.min(15, 5 + level * 11));
  const musicProgressPct =
    musicTrack && player && player.state.durationSec > 0
      ? Math.min(100, Math.max(0, (player.state.positionSec / player.state.durationSec) * 100))
      : 0;

  return createPortal(
    <>
      {/* Subtle 2px Top Edge Ambient Breathing Line (zero obstruction, pointer-events-none) */}
      {(active || isMusicPlaying) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-[9980] h-[2px] transition-opacity duration-300"
          style={{
            background:
              phase === 'executing' || phase === 'speaking' || isMusicPlaying
                ? 'linear-gradient(90deg, transparent 5%, rgba(184,50,39,0.55) 35%, rgba(20,20,19,0.7) 50%, rgba(184,50,39,0.55) 65%, transparent 95%)'
                : 'linear-gradient(90deg, transparent 15%, rgba(20,20,19,0.28) 50%, transparent 85%)',
            opacity: active && phase === 'muted' && !isMusicPlaying ? 0.25 : 1,
          }}
        />
      )}

      {/* Compact Top Ambient Dynamic Island — Morphs seamlessly into Music Controls when music is playing! */}
      <div
        ref={settingsRef}
        className="fixed left-1/2 top-[calc(var(--one-topbar-h,54px)+0.45rem+var(--one-safe-top,0px))] z-[9985] flex -translate-x-1/2 flex-col items-center max-w-[calc(100vw-1rem)]"
      >
        {hasActiveMusic && musicTrack ? (
          /* ── Morphed J.A.R.V.I.S. Music Control Island ── */
          <div className="relative flex h-[44px] items-center gap-2 rounded-full border border-[#F4F3EE]/16 bg-[#141413]/94 pl-2 pr-2 text-[#F4F3EE] shadow-[0_14px_36px_rgba(20,20,19,0.28)] backdrop-blur-xl transition-all duration-300 overflow-hidden">
            {/* Whisper-thin playback progress hair-line along bottom edge */}
            {musicProgressPct > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-3 right-3 h-[2px] overflow-hidden rounded-full bg-white/10"
              >
                <div
                  className="h-full bg-[#E0523C] transition-[width] duration-300"
                  style={{ width: `${musicProgressPct}%` }}
                />
              </div>
            )}

            {/* Left: Jarvis Voice / Mic Button (stays unified with Jarvis consciousness) */}
            <button
              type="button"
              onClick={() => {
                if (!active) {
                  void startJarvis({ wakeTriggered: true });
                } else if (isSpeakingRef.current) {
                  flushPlaybackAudio();
                  wsRef.current?.send(JSON.stringify({ type: 'interrupt' }));
                  setPhase('listening');
                } else {
                  const next = !isMuted;
                  setIsMuted(next);
                  isMutedRef.current = next;
                  setPhase(next ? 'muted' : 'listening');
                }
              }}
              title={
                !active
                  ? isZh
                    ? '唤醒贾维斯语音'
                    : 'Wake J.A.R.V.I.S.'
                  : isMuted
                    ? isZh
                      ? '取消静音'
                      : 'Unmute mic'
                    : isZh
                      ? '静音贾维斯麦克风'
                      : 'Mute mic'
              }
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                active && !isMuted
                  ? 'bg-[#E0523C]/20 text-[#F4F3EE] hover:bg-[#E0523C]/30'
                  : 'bg-white/8 text-[#F4F3EE]/70 hover:bg-white/16 hover:text-white'
              }`}
            >
              {!active ? (
                <Mic className="h-3.5 w-3.5" />
              ) : isMuted ? (
                <MicOff className="h-3.5 w-3.5 text-[#F4F3EE]/60" />
              ) : (
                <span className="inline-flex items-center gap-[2px] h-3.5" aria-hidden="true">
                  <span className="w-[2px] rounded-full bg-[#E0523C] transition-all duration-75" style={{ height: `${b1}px` }} />
                  <span className="w-[2px] rounded-full bg-[#F4F3EE] transition-all duration-75" style={{ height: `${b2}px` }} />
                  <span className="w-[2px] rounded-full bg-[#F4F3EE] transition-all duration-75" style={{ height: `${b3}px` }} />
                  <span className="w-[2px] rounded-full bg-[#E0523C] transition-all duration-75" style={{ height: `${b4}px` }} />
                </span>
              )}
            </button>

            {/* Mini Cover / Vinyl Indicator + Track Title & Artist */}
            <div className="flex items-center gap-2 min-w-0 pr-0.5">
              <div className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-white/10">
                {musicTrack.coverUrl ? (
                  <img
                    src={musicTrack.coverUrl}
                    alt=""
                    className={`h-full w-full object-cover ${isMusicPlaying ? 'animate-[spin_10s_linear_infinite]' : ''}`}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <Music2 className="h-3.5 w-3.5 text-[#E0523C]" />
                )}
              </div>
              <div className="flex flex-col min-w-0 max-w-[116px] sm:max-w-[185px] select-none">
                <span className="truncate text-[12px] font-medium leading-tight text-[#F4F3EE]">
                  {musicTrack.title || (isZh ? '正在播放音乐' : 'Playing Music')}
                </span>
                <span
                  className={`truncate text-[10px] leading-tight ${
                    musicNeedsTap ? 'text-[#F3A195] font-medium' : 'text-[#F4F3EE]/58'
                  }`}
                >
                  {musicNeedsTap
                    ? isZh
                      ? '轻点播放键开始出声'
                      : 'Tap play to start audio'
                    : musicTrack.artist || musicTrack.source || 'J.A.R.V.I.S. Music'}
                </span>
              </div>
            </div>

            {/* Tactile Transport Controls: Prev / Play-Pause / Next */}
            <div className="flex items-center gap-1 pl-1.5 border-l border-white/12">
              <button
                type="button"
                onClick={() => player?.playPrevious()}
                title={isZh ? '上一首' : 'Previous track'}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#F4F3EE]/78 hover:bg-white/14 hover:text-white transition-colors cursor-pointer"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => player?.togglePlay()}
                title={isMusicPlaying ? (isZh ? '暂停' : 'Pause') : isZh ? '播放' : 'Play'}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-all cursor-pointer ${
                  musicNeedsTap
                    ? 'bg-[#E0523C] text-white ring-2 ring-[#E0523C]/50 animate-pulse'
                    : 'bg-[#F4F3EE] text-[#141413] hover:scale-105'
                }`}
              >
                {isMusicPlaying && !musicNeedsTap ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => player?.playNext()}
                title={isZh ? '下一首' : 'Next track'}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#F4F3EE]/78 hover:bg-white/14 hover:text-white transition-colors cursor-pointer"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Right: Close Music (returns cleanly to Jarvis pill or vanishes if Jarvis is in standby) */}
            <div className="flex items-center gap-0.5 pl-1 border-l border-white/12">
              {active && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen((v) => !v)}
                  title={isZh ? '贾维斯设置' : 'J.A.R.V.I.S. settings'}
                  className={`hidden sm:flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer ${
                    settingsOpen ? 'bg-white/20 text-white' : 'text-[#F4F3EE]/65 hover:bg-white/12 hover:text-white'
                  }`}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => player?.stopPlayback()}
                title={isZh ? '关闭音乐' : 'Stop music'}
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#F4F3EE]/65 hover:bg-[#B83227]/85 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          /* ── Standard J.A.R.V.I.S. Voice Island ── */
          <div className="flex h-[38px] items-center gap-2.5 rounded-full border border-[#F4F3EE]/15 bg-[#141413]/92 pl-3.5 pr-2 text-[#F4F3EE] shadow-[0_12px_32px_rgba(20,20,19,0.22)] backdrop-blur-xl transition-all duration-300">
            {/* Left: Live Acoustic Waveform */}
            <button
              type="button"
              onClick={() => {
                if (isSpeakingRef.current) {
                  flushPlaybackAudio();
                  wsRef.current?.send(JSON.stringify({ type: 'interrupt' }));
                  setPhase('listening');
                } else {
                  const next = !isMuted;
                  setIsMuted(next);
                  isMutedRef.current = next;
                  setPhase(next ? 'muted' : 'listening');
                }
              }}
              title={
                phase === 'speaking'
                  ? isZh
                    ? '点击打断说话'
                    : 'Tap to interrupt'
                  : isMuted
                    ? isZh
                      ? '取消静音'
                      : 'Unmute'
                    : isZh
                      ? '静音麦克风'
                      : 'Mute mic'
              }
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/8 hover:bg-white/15 transition-colors cursor-pointer"
            >
              {isMuted ? (
                <MicOff className="h-3.5 w-3.5 text-[#F4F3EE]/60" />
              ) : (
                <span className="inline-flex items-center gap-[2px] h-3.5" aria-hidden="true">
                  <span className="w-[2px] rounded-full bg-[#E0523C] transition-all duration-75" style={{ height: `${b1}px` }} />
                  <span className="w-[2px] rounded-full bg-[#F4F3EE] transition-all duration-75" style={{ height: `${b2}px` }} />
                  <span className="w-[2px] rounded-full bg-[#F4F3EE] transition-all duration-75" style={{ height: `${b3}px` }} />
                  <span className="w-[2px] rounded-full bg-[#E0523C] transition-all duration-75" style={{ height: `${b4}px` }} />
                </span>
              )}
            </button>

            {/* Center: Single-line crisp live telemetry */}
            <span className="max-w-[210px] sm:max-w-[320px] truncate text-[12px] tracking-[0.03em] text-[#F4F3EE]/92 select-none">
              {statusLine ||
                (isMuted
                  ? isZh
                    ? '贾维斯已静音'
                    : 'J.A.R.V.I.S. muted'
                  : phase === 'executing'
                    ? isZh
                      ? '正在操控全站执行…'
                      : 'Executing across site…'
                    : phase === 'speaking'
                      ? isZh
                        ? '贾维斯回应中…'
                        : 'J.A.R.V.I.S. speaking…'
                      : isZh
                        ? '贾维斯后台倾听中'
                        : 'J.A.R.V.I.S. listening')}
            </span>

            {voiceprintCheck.verified && (
              <span
                className="hidden sm:inline-flex items-center gap-0.5 rounded-full bg-[#E0523C]/20 px-1.5 py-0.5 text-[10px] text-[#F3A195] shrink-0"
                title={isZh ? '已通过本地声纹认主' : 'Owner voiceprint verified'}
              >
                <ShieldCheck className="h-2.5 w-2.5" />
              </span>
            )}

            {/* Right: Live Screen Vision + Settings + Standby */}
            <div className="flex items-center gap-0.5 pl-1 border-l border-white/12">
              <button
                type="button"
                onClick={() => (screenVisionOn ? stopScreenVision(true) : void startScreenVision())}
                aria-label={
                  screenVisionOn
                    ? isZh ? '停止屏幕共享' : 'Stop screen sharing'
                    : isZh ? '开启实时屏幕共享' : 'Start live screen sharing'
                }
                title={
                  screenVisionOn
                    ? isZh
                      ? '电脑屏幕实时共享已开启 · 贾维斯正看见您选择的屏幕（点击停止）'
                      : 'Live screen sharing is on; click to stop'
                    : isZh
                      ? '开启实时屏幕共享 · 若要让贾维斯操控整台 Mac，请选择“整个屏幕”'
                      : 'Start live screen sharing; choose “Entire Screen” to let J.A.R.V.I.S. control the whole Mac'
                }
                className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  screenVisionOn ? 'bg-[#2E7D4F]/30 text-[#7EE2A8]' : 'text-[#F4F3EE]/55 hover:bg-white/12 hover:text-white'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                title={isZh ? '贾维斯设置（音色 · 声纹）' : 'J.A.R.V.I.S. settings'}
                className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  settingsOpen ? 'bg-white/20 text-white' : 'text-[#F4F3EE]/65 hover:bg-white/12 hover:text-white'
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={stopJarvis}
                title={isZh ? '返回后台待命（喊「贾维斯」随时唤醒）' : 'Return to standby (say "Jarvis" anytime)'}
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#F4F3EE]/65 hover:bg-[#B83227]/80 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Compact Inline Spoken Reply Card (ONLY appears when Jarvis speaks; auto-fades out) */}
        {showInlineCard && assistantLine.trim() && !settingsOpen && (
          <div className="mt-2 w-[320px] sm:w-[390px] rounded-2xl border border-[#F4F3EE]/12 bg-[#141413]/92 px-3.5 py-2.5 text-[#F4F3EE] shadow-xl backdrop-blur-xl">
            <p className="text-[12.5px] leading-relaxed text-[#F4F3EE]/92 line-clamp-3">
              {assistantLine}
            </p>
            {sources.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {sources.map((src, i) => (
                  <a
                    key={`${src.url}_${i}`}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-[#F4F3EE]/80 hover:bg-white/20"
                  >
                    <ExternalLink className="h-2.5 w-2.5" />
                    <span className="max-w-[130px] truncate">{src.title || src.domain}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Quiet Anchored Settings Popover (Voice Timbre + Local Voiceprint + Mic Mute) */}
        {settingsOpen && (
          <div className="mt-2 w-[296px] rounded-2xl border border-[#141413]/15 bg-[#FAF9F5]/96 p-4 text-[#141413] shadow-2xl backdrop-blur-xl space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#141413]/10 pb-2.5">
              <div className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B83227]" />
                <span className="text-[12.5px] font-semibold tracking-wide">
                  {isZh ? '贾维斯后台设置' : 'J.A.R.V.I.S. Settings'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !isMuted;
                  setIsMuted(next);
                  isMutedRef.current = next;
                  setPhase(next ? 'muted' : 'listening');
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[#141413]/15 px-2 py-0.5 text-[11px] text-[#5E5C56] hover:border-[#141413] hover:text-[#141413] cursor-pointer"
              >
                {isMuted ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                <span>{isMuted ? (isZh ? '已静音' : 'Muted') : isZh ? '收音中' : 'Mic On'}</span>
              </button>
            </div>

            {/* Device Control Hub: 2 clear buttons ("控制我的电脑" + "控制我的手机") */}
            <div className="rounded-xl border border-[#141413]/10 bg-white/70 px-2.5 py-2.5 text-[11.5px] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#141413]">
                  {isZh ? '设备接管控制' : 'Device Control'}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                    desktopStatus.connected
                      ? 'bg-[#2E7D4F]/12 text-[#2E7D4F]'
                      : 'bg-[#141413]/8 text-[#5E5C56]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      desktopStatus.connected ? 'bg-[#2E7D4F]' : 'bg-[#8E8C84]'
                    }`}
                  />
                  {desktopStatus.connected ? (isZh ? '电脑已接管' : 'Mac Connected') : isZh ? '待安装连接' : 'Not Connected'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    dispatchAgentClientActions([{ type: 'navigate_tab', tab: 'console' }]);
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 px-2 text-[11px] font-medium transition-opacity cursor-pointer ${
                    desktopStatus.connected
                      ? 'border border-[#2E7D4F]/30 bg-[#2E7D4F]/8 text-[#2E7D4F] hover:bg-[#2E7D4F]/15'
                      : 'bg-[#141413] text-[#F4F3EE] hover:opacity-90'
                  }`}
                >
                  <Monitor className="h-3 w-3 shrink-0" />
                  <span>{desktopStatus.connected ? (isZh ? '进入控机台' : 'Mac Console') : isZh ? '连接我的 Mac' : 'Connect Mac'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobilePanelOpen((v) => !v)}
                  className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                    mobilePanelOpen
                      ? 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
                      : 'border-[#141413]/15 bg-white text-[#141413] hover:border-[#141413]'
                  }`}
                >
                  <ExternalLink className="h-3 w-3 shrink-0" />
                  <span>{isZh ? '控制我的手机' : 'Control Phone'}</span>
                </button>
              </div>

              <div className="text-[10.5px] leading-relaxed text-[#5E5C56]">
                {desktopStatus.connected
                  ? isZh
                    ? `本机 Mac 已连接 · 原生引擎 v${desktopStatus.version || '版本待核验'}。进入控机台可查看屏幕并发起操作；OCU 能力以真实链路验收为准。`
                    : `Your Mac is connected · desktop engine ${desktopStatus.version ? `v${desktopStatus.version}` : 'version unverified'}. Open Mac Console to inspect and run actions; OCU must pass its live diagnostic.`
                  : isZh
                    ? '点「连接我的 Mac」进入控机台，生成 10 分钟短期加密配置指令，在终端执行一次即可永久自动接管。'
                    : 'Click "Connect Mac" to generate a short-lived encrypted pairing command.'}
              </div>

              {mobilePanelOpen && (
                <div className="rounded-lg border border-[#141413]/10 bg-[#FAF9F5] p-2 space-y-1.5 text-[10.5px] leading-relaxed text-[#5E5C56]">
                  <div className="font-medium text-[#141413]">
                    {isZh ? '手机端接入方式（安全合规）' : 'Mobile Device Connection'}
                  </div>
                  <div>
                    {isZh
                      ? '1. 在手机浏览器打开本站，贾维斯可直接拉起手机微信、网易云、地图、电话等原生应用；'
                      : '1. Open this site on your phone to launch native mobile apps directly via Jarvis.'}
                  </div>
                  <div>
                    {isZh
                      ? '2. 如需用手机远程语音控制你的 Mac，复制下方配对链接在手机浏览器打开即可：'
                      : '2. Copy your personal pair link below to control your Mac from your phone:'}
                  </div>
                  {getStoredBridgeToken() ? (
                    <button
                      type="button"
                      onClick={() => {
                        const pairUrl = `${window.location.origin}/?jarvis_pair=${encodeURIComponent(getStoredBridgeToken())}`;
                        void navigator.clipboard?.writeText(pairUrl).then(() => {
                          setPairCopied(true);
                          window.setTimeout(() => setPairCopied(false), 2200);
                        });
                      }}
                      className="w-full rounded-md bg-[#141413] py-1 text-[10.5px] font-medium text-[#F4F3EE] cursor-pointer"
                    >
                      {pairCopied ? (isZh ? '已复制手机配对链接！' : 'Copied!') : isZh ? '复制「手机遥控我电脑」专属链接' : 'Copy Phone-to-Mac Link'}
                    </button>
                  ) : (
                    <div className="text-[#8E8C84]">
                      {isZh ? '请先在 Mac 上连接电脑通道，即可生成手机遥控链接。' : 'Connect your Mac first to generate a phone link.'}
                    </div>
                  )}
                  <div className="text-[10px] text-[#8E8C84]">
                    {isZh
                      ? '注：苹果 iOS / 安卓系统均禁止网页静默后台安装控机程序；手机端深层系统控制需通过苹果「快捷指令」或安装原生 App 手动授权。'
                      : 'Note: iOS and Android do not allow silent web background installs; deeper mobile control requires Apple Shortcuts or an explicitly authorized native app.'}
                  </div>
                </div>
              )}
            </div>

            {/* Always-On Wake Word Toggle */}
            <div className="flex items-center justify-between rounded-xl border border-[#141413]/10 bg-white/70 px-2.5 py-2 text-[11.5px]">
              <div className="min-w-0 pr-2">
                <div className="font-medium text-[#141413]">{isZh ? '喊「贾维斯」随时唤醒' : 'Always-On "Jarvis" Wake'}</div>
                <div className="text-[10.5px] text-[#5E5C56]">
                  {isZh ? '进入网站即在线待命，无需手动开关' : 'Always ready on site entry'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={wakeWordEnabled}
                onClick={() => {
                  const next = !wakeWordEnabled;
                  setWakeWordEnabled(next);
                  wakeDeniedRef.current = false;
                  try {
                    if (next) window.localStorage.removeItem(WAKE_DISABLED_KEY);
                    else window.localStorage.setItem(WAKE_DISABLED_KEY, '1');
                  } catch {}
                }}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
                  wakeWordEnabled ? 'bg-[#141413]' : 'bg-[#141413]/20'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#FAF9F5] transition-transform ${
                    wakeWordEnabled ? 'left-[18px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Voice Timbre 4-card selector */}
            <div className="space-y-1.5">
              <div className="text-[11px] text-[#5E5C56]">{isZh ? '播报音色' : 'Voice Timbre'}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {VOICE_OPTIONS.map((v) => {
                  const activeVoice = selectedVoice === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedVoice(v.id);
                        try {
                          window.localStorage.setItem('one_jarvis_voice', v.id);
                        } catch {}
                        void startJarvis({ voiceOverride: v.id });
                      }}
                      className={`rounded-xl border px-2.5 py-1.5 text-left text-[11.5px] transition-colors cursor-pointer ${
                        activeVoice
                          ? 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
                          : 'border-[#141413]/12 bg-white/70 text-[#141413] hover:border-[#141413]/40'
                      }`}
                    >
                      <div className="font-medium">{isZh ? v.zh : v.en}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Local Owner Voiceprint */}
            <div className="border-t border-[#141413]/10 pt-3 space-y-2">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="flex items-center gap-1.5 font-medium">
                  <Fingerprint className="h-3.5 w-3.5 text-[#B83227]" />
                  <span>{isZh ? '本地声纹认主' : 'Owner Voiceprint'}</span>
                </span>
                <span className="text-[10.5px] text-[#5E5C56]">
                  {voiceprintProfile
                    ? isZh
                      ? `已录 · ${voiceprintProfile.ownerName}`
                      : `Enrolled · ${voiceprintProfile.ownerName}`
                    : isZh
                      ? '未录入'
                      : 'Not set'}
                </span>
              </div>

              {!enrollOpen ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEnrollOpen(true)}
                    className="flex-1 rounded-xl border border-[#141413]/20 py-1.5 text-[11.5px] font-medium hover:border-[#141413] transition-colors cursor-pointer"
                  >
                    {voiceprintProfile
                      ? isZh
                        ? '重新校准声纹'
                        : 'Recalibrate'
                      : isZh
                        ? '录入我的声纹（3 句 · 纯本地）'
                        : 'Enroll Voiceprint (3 phrases)'}
                  </button>
                  {voiceprintProfile && (
                    <button
                      type="button"
                      onClick={handleClearVoiceprint}
                      className="rounded-xl border border-[#141413]/15 p-1.5 text-[#5E5C56] hover:border-[#B83227] hover:text-[#B83227] cursor-pointer"
                      title={isZh ? '清除声纹' : 'Clear voiceprint'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[#141413]/12 bg-[#F4F3EE] p-2.5 space-y-2 text-[11.5px]">
                  <input
                    type="text"
                    value={enrollOwnerName}
                    onChange={(e) => setEnrollOwnerName(e.target.value)}
                    maxLength={14}
                    placeholder={isZh ? '主人称呼（如：先生）' : 'Address as (e.g. Sir)'}
                    className="w-full rounded-lg border border-[#141413]/15 bg-white px-2.5 py-1 text-[11.5px] focus:border-[#141413] focus:outline-none"
                  />
                  <div className="text-[10.5px] text-[#5E5C56]">
                    {isZh ? `第 ${Math.min(3, enrollStep + 1)} / 3 句，请朗读：` : `Phrase ${Math.min(3, enrollStep + 1)} / 3:`}
                  </div>
                  <div className="text-[12.5px] font-medium text-[#141413]">
                    “{(isZh ? ENROLL_PHRASES_ZH : ENROLL_PHRASES_EN)[Math.min(2, enrollStep)]}”
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[#141413]/10">
                    <div
                      className="h-full bg-[#B83227] transition-all duration-75"
                      style={{ width: `${Math.round(enrollLevel * 100)}%` }}
                    />
                  </div>
                  {enrollError && <div className="text-[11px] text-[#B83227]">{enrollError}</div>}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={enrollRecording}
                      onClick={() => void handleRecordEnrollStep()}
                      className="flex-1 rounded-lg bg-[#141413] py-1.5 text-[11.5px] font-medium text-[#F4F3EE] disabled:opacity-60 cursor-pointer"
                    >
                      {enrollRecording
                        ? isZh
                          ? '采集中…'
                          : 'Listening…'
                        : isZh
                          ? `录制第 ${Math.min(3, enrollStep + 1)} 句`
                          : `Record ${Math.min(3, enrollStep + 1)}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEnrollOpen(false)}
                      className="rounded-lg border border-[#141413]/15 px-2.5 py-1.5 text-[11px] text-[#5E5C56] cursor-pointer"
                    >
                      {isZh ? '取消' : 'Cancel'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>,
    document.body,
  );
};

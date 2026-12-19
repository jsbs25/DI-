import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  EyeOff,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  ScanEye,
  Send,
  Shield,
  Volume2,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';

type TurnState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'interrupted';

interface HighlightBox {
  id: string;
  label: string;
  ocrText?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CompanionTranscript {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  interrupted?: boolean;
  spokenMs?: number;
}

interface LiveCompanionCoreProps {
  isZh?: boolean;
  isTemporary: boolean;
}

export const LiveCompanionCore: React.FC<LiveCompanionCoreProps> = ({
  isZh = true,
  isTemporary,
}) => {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [transport, setTransport] = useState<'livekit' | 'builtin_ws' | null>(null);
  const [turnState, setTurnState] = useState<TurnState>('idle');
  const [turnEpoch, setTurnEpoch] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [privacyMask, setPrivacyMask] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [utteranceInput, setUtteranceInput] = useState('');
  const [transcripts, setTranscripts] = useState<CompanionTranscript[]>([]);
  const [highlights, setHighlights] = useState<HighlightBox[]>([]);
  const [samplingFrame, setSamplingFrame] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const rtcTokenRef = useRef<string>('');
  const roomIdRef = useRef<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const disconnect = useCallback(() => {
    stopExpressiveSpeech();
    if (wsRef.current) {
      try { wsRef.current.close(); } catch {}
      wsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setConnected(false);
    setCameraEnabled(false);
    setTurnState('idle');
  }, []);

  useEffect(() => () => disconnect(), [disconnect]);

  const connectSession = async () => {
    if (connecting || connected) return;
    setConnecting(true);
    setStatusError('');
    try {
      const res = await authFetch('/api/ai/rtc/token', {
        method: 'POST',
        body: JSON.stringify({
          isTemporary,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setStatusError(
          res.status === 401
            ? isZh
              ? '请先登录以签发短期 RTC 令牌。'
              : 'Please sign in to mint a short-lived RTC token.'
            : String(data?.error || 'RTC token failed'),
        );
        return;
      }

      rtcTokenRef.current = data.token;
      roomIdRef.current = data.room;
      setTransport(data.transport);

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${window.location.host}/ws/ai-companion?token=${encodeURIComponent(data.token)}&room=${encodeURIComponent(data.room)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setTurnState('listening');
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'turn.state') {
            setTurnState(msg.state);
            if (typeof msg.turnEpoch === 'number') setTurnEpoch(msg.turnEpoch);
          } else if (msg.type === 'session.control') {
            if (msg.action === 'barge_in_pause') {
              stopExpressiveSpeech();
            }
          } else if (msg.type === 'history.truncated' && msg.record) {
            setTranscripts((prev) => [
              ...prev,
              {
                id: `trunc_${Date.now()}`,
                role: 'system',
                text: isZh
                  ? `已按播报进度 ${msg.record.spokenMs}ms 截断上一句：${msg.record.truncatedText}`
                  : `Truncated at ${msg.record.spokenMs}ms: ${msg.record.truncatedText}`,
                interrupted: true,
                spokenMs: msg.record.spokenMs,
              },
            ]);
          } else if (msg.type === 'assistant.final' && msg.text) {
            setTranscripts((prev) => [
              ...prev,
              { id: String(msg.utterance_id || Date.now()), role: 'assistant', text: String(msg.text) },
            ]);
            void speakExpressively({
              text: String(msg.text),
              module: 'library',
              emotion: 'gentle',
              onEnd: () => {
                wsRef.current?.send(
                  JSON.stringify({
                    type: 'session.control',
                    action: 'speech_finished',
                    turnEpoch: msg.turn_epoch,
                  }),
                );
              },
            });
          } else if (msg.type === 'error' && msg.error) {
            setStatusError(String(msg.error));
          }
        } catch {}
      };

      ws.onclose = () => {
        setConnected(false);
        setTurnState('idle');
      };
    } catch (err: any) {
      setStatusError(String(err?.message || '连接失败'));
    } finally {
      setConnecting(false);
    }
  };

  const toggleCamera = async () => {
    if (cameraEnabled) {
      mediaStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      setCameraEnabled(false);
      setHighlights([]);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 540 } },
        audio: false,
      });
      mediaStreamRef.current = stream;
      setCameraEnabled(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setStatusError(isZh ? '无法打开摄像头，请检查浏览器权限。' : 'Camera permission unavailable.');
    }
  };

  const captureOnDemandFrame = async (trigger: 'focus_tap' | 'voice_cue', voiceText?: string) => {
    if (!connected || !cameraEnabled || privacyMask || !videoRef.current || samplingFrame) return;
    setSamplingFrame(true);
    setStatusError('');
    try {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(720, video.videoWidth || 640);
      canvas.height = Math.min(480, video.videoHeight || 360);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      const base64 = dataUrl.split(',')[1] || '';

      const res = await authFetch('/api/ai/rtc/frame', {
        method: 'POST',
        body: JSON.stringify({
          roomId: roomIdRef.current,
          rtcToken: rtcTokenRef.current,
          trigger,
          voiceText,
          imageBase64: base64,
          mimeType: 'image/jpeg',
          privacyMaskEnabled: privacyMask,
          isTemporary,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setStatusError(String(data?.error || '抓拍受节流或隐私策略限制'));
        return;
      }
      if (data.event?.highlights) {
        setHighlights(data.event.highlights);
      }
      if (data.event?.summary) {
        setTranscripts((prev) => [
          ...prev,
          { id: data.event.frame_id, role: 'assistant', text: `[镜头伴读 #${data.event.room_seq}] ${data.event.summary}` },
        ]);
      }
    } finally {
      setSamplingFrame(false);
    }
  };

  const sendUtterance = (e: React.FormEvent) => {
    e.preventDefault();
    const text = utteranceInput.trim();
    if (!text || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    // If assistant is currently speaking, emit Stage-1 VAD barge-in signal first!
    if (turnState === 'speaking') {
      wsRef.current.send(JSON.stringify({ type: 'vad.activity', rmsLevel: 0.78, speechDurationMs: 220 }));
    }

    setTranscripts((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text }]);
    wsRef.current.send(
      JSON.stringify({
        type: 'transcript.final',
        utterance_id: `u_${Date.now()}`,
        lang: /[\u4E00-\u9FFF]/.test(text) ? 'zh' : 'en',
        text,
      }),
    );

    // If user mentions "看这里/这句" while camera is active, automatically sample 1 on-demand frame!
    if (cameraEnabled && !privacyMask && /(看这里|这句|这一页|look here|this sentence)/i.test(text)) {
      void captureOnDemandFrame('voice_cue', text);
    }

    setUtteranceInput('');
  };

  const stateBadgeClass =
    turnState === 'speaking'
      ? 'bg-[#16A34A]/10 text-[#16A34A]'
      : turnState === 'interrupted'
        ? 'bg-[#D97706]/10 text-[#D97706]'
        : turnState === 'thinking'
          ? 'bg-[#2563EB]/10 text-[#2563EB]'
          : 'bg-[#6B7280]/10 text-[#6B7280]';

  const stateLabel: Record<TurnState, string> = {
    idle: isZh ? '未连接' : 'Idle',
    listening: isZh ? '倾听中' : 'Listening',
    thinking: isZh ? '思考中' : 'Thinking',
    speaking: isZh ? '播报中' : 'Speaking',
    interrupted: isZh ? '打断暂停校验' : 'Interrupted',
  };

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] text-[#111827] dark:bg-[#0D0E10] dark:text-[#F3F4F6]">
      {/* State Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] px-4 py-2.5 dark:border-[#27272A]">
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${stateBadgeClass}`}>
            <Radio className="h-3.5 w-3.5" />
            <span>{stateLabel[turnState]}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
            epoch #{turnEpoch}
          </span>
          {transport && (
            <span className="rounded border border-[#E5E7EB] px-1.5 py-0.5 font-mono text-[10px] text-[#6B7280] dark:border-[#27272A]">
              {transport === 'livekit' ? 'LiveKit SFU' : 'RTC WS'}
            </span>
          )}
        </div>

        {!connected ? (
          <button
            type="button"
            onClick={() => void connectSession()}
            disabled={connecting}
            className="min-h-[36px] whitespace-nowrap rounded-lg bg-[#111827] px-3 text-xs font-semibold text-white dark:bg-[#F3F4F6] dark:text-[#111827]"
          >
            {connecting ? (isZh ? '签发令牌…' : 'Connecting…') : isZh ? '开启伴读通道' : 'Connect RTC'}
          </button>
        ) : (
          <button
            type="button"
            onClick={disconnect}
            className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg bg-[#DC2626] px-3 text-xs font-semibold text-white"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            <span>{isZh ? '断开' : 'Leave'}</span>
          </button>
        )}
      </div>

      {/* Camera Viewport + Privacy Mask + Coordinate Highlight Overlay */}
      <div className="relative mx-4 mt-3 overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#0F1115] dark:border-[#27272A]">
        <div className="relative aspect-video w-full">
          {cameraEnabled ? (
            <>
              <video ref={videoRef} playsInline muted className={`h-full w-full object-cover ${privacyMask ? 'blur-2xl brightness-50' : ''}`} />
              {!privacyMask &&
                highlights.map((hl) => (
                  <div
                    key={hl.id}
                    style={{
                      left: `${hl.x * 100}%`,
                      top: `${hl.y * 100}%`,
                      width: `${hl.w * 100}%`,
                      height: `${hl.h * 100}%`,
                    }}
                    className="pointer-events-none absolute rounded-lg border-2 border-[#16A34A] bg-[#16A34A]/15"
                  >
                    <span className="absolute -top-5 left-0 rounded bg-[#16A34A] px-1.5 py-0.5 text-[10px] font-medium text-white">
                      {hl.label}
                    </span>
                  </div>
                ))}
              {privacyMask && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
                  <EyeOff className="h-6 w-6 text-[#FBBF24]" />
                  <span className="mt-1.5 text-xs font-medium">{isZh ? '隐私遮罩已开启 · 禁止抽帧' : 'Privacy Mask Active'}</span>
                </div>
              )}
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center text-[#9CA3AF]">
              <Shield className="h-6 w-6 text-[#6B7280]" />
              <p className="mt-2 text-xs">
                {isZh
                  ? '音视频轨道独立 · 镜头默认关闭，仅在聚焦或说“看这里”时单帧抓拍'
                  : 'Audio/video tracks separated · camera samples single frames only on demand'}
              </p>
            </div>
          )}
        </div>

        {/* Camera & Barge-In Control Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#14171F] px-3 py-2 text-white">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMicMuted((m) => !m)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs hover:bg-white/15"
            >
              {micMuted ? <MicOff className="h-3.5 w-3.5 text-[#F87171]" /> : <Mic className="h-3.5 w-3.5 text-[#4ADE80]" />}
              <span>{micMuted ? (isZh ? '已静音' : 'Muted') : isZh ? '麦克风' : 'Mic'}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleCamera()}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white/10 px-2.5 text-xs hover:bg-white/15"
            >
              {cameraEnabled ? <Camera className="h-3.5 w-3.5 text-[#4ADE80]" /> : <CameraOff className="h-3.5 w-3.5" />}
              <span>{cameraEnabled ? (isZh ? '关镜头' : 'Cam Off') : isZh ? '开镜头' : 'Camera'}</span>
            </button>

            <button
              type="button"
              onClick={() => setPrivacyMask((v) => !v)}
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-xs ${
                privacyMask ? 'bg-[#D97706] text-white' : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span>{isZh ? '遮罩' : 'Mask'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!connected || !cameraEnabled || privacyMask || samplingFrame}
            onClick={() => void captureOnDemandFrame('focus_tap')}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#16A34A] px-2.5 text-xs font-medium text-white disabled:opacity-40"
          >
            <ScanEye className="h-3.5 w-3.5" />
            <span>{samplingFrame ? (isZh ? '抽帧中…' : 'Sampling…') : isZh ? '单帧聚焦识图' : 'Sample Frame'}</span>
          </button>
        </div>
      </div>

      {statusError && (
        <p className="mx-4 mt-2 rounded-lg bg-[#DC2626]/10 px-3 py-1.5 text-xs text-[#DC2626]">
          {statusError}
        </p>
      )}

      {/* Real-time Transcripts & Barge-In Truncation Log */}
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {transcripts.map((t) => (
          <div
            key={t.id}
            className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
              t.role === 'user'
                ? 'ml-8 bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                : t.role === 'system'
                  ? 'border border-[#D97706]/30 bg-[#D97706]/10 text-[#92400E] dark:text-[#FCD34D]'
                  : 'mr-8 border border-[#E5E7EB] bg-[#F9FAFB] dark:border-[#27272A] dark:bg-[#141519]'
            }`}
          >
            <div className="flex items-start gap-1.5">
              {t.role === 'assistant' && <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />}
              <span>{t.text}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Live Turn / Barge-In Input */}
      <form onSubmit={sendUtterance} className="border-t border-[#E5E7EB] p-3 dark:border-[#27272A]">
        <div className="flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5 dark:border-[#27272A] dark:bg-[#141519]">
          <input
            type="text"
            value={utteranceInput}
            onChange={(e) => setUtteranceInput(e.target.value)}
            disabled={!connected}
            placeholder={
              connected
                ? isZh
                  ? '输入语音转写测试自然打断、短附和“嗯”或说“看这里”…'
                  : 'Send speech turn or test barge-in…'
                : isZh
                  ? '请先点击右上角「开启伴读通道」…'
                  : 'Connect RTC channel first…'
            }
            className="min-h-[36px] flex-1 bg-transparent text-xs outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!connected || !utteranceInput.trim()}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#111827] text-white disabled:opacity-40 dark:bg-[#F3F4F6] dark:text-[#111827]"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
};

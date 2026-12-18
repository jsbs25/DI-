/**
 * ONE Sovereign AI — Full-Duplex Real-Time Voice Overlay (Gemini 4 Live via /ws/ai-live)
 * Reuses existing AudioLiveClient (16kHz PCM capture, local VAD barge-in, 24kHz gapless playback).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import { wsUrl } from '../../../apiBase.ts';
import { appendAiMemoryTokenParam, getAiProfileKey } from '../../../utils/aiProfile.ts';
import { AudioLiveClient } from '../audioLiveClient.ts';

interface SovereignLiveOverlayProps {
  isDark: boolean;
  open: boolean;
  onClose: () => void;
  onSaveTranscriptTurn?: (userText: string, aiText: string) => void;
}

export const SovereignLiveOverlay: React.FC<SovereignLiveOverlayProps> = ({
  isDark,
  open,
  onClose,
}) => {
  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [errorText, setErrorText] = useState('');
  const [muted, setMuted] = useState(false);
  const [transcript, setTranscript] = useState<Array<{ role: 'user' | 'ai'; text: string }>>([]);
  const [energy, setEnergy] = useState({ input: 0, output: 0 });

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<AudioLiveClient | null>(null);
  const mutedRef = useRef(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStatus('connecting');
    setErrorText('');
    setTranscript([]);

    const audio = new AudioLiveClient();
    audioRef.current = audio;

    const meterTimer = window.setInterval(() => {
      if (audioRef.current) setEnergy(audioRef.current.getEnergies());
    }, 80);

    const start = async () => {
      try {
        await audio.ensureOutputReady();
        const url = appendAiMemoryTokenParam(
          wsUrl(`/ws/ai-live?profileKey=${encodeURIComponent(getAiProfileKey())}`),
        );
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = async () => {
          if (cancelled) return;
          ws.send(
            JSON.stringify({
              type: 'init',
              lang: 'zh',
              aiName: 'ONE',
              voiceName: 'Kore',
              sessionMode: 'companion',
              profileKey: getAiProfileKey(),
            }),
          );
          try {
            await audio.startMic({
              onMicPcmBase64: (base64Pcm) => {
                if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
                ws.send(JSON.stringify({ type: 'audio', data: base64Pcm }));
              },
              onLocalBargeIn: () => {
                audio.flushOutput();
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'interrupt' }));
                }
              },
              onError: (err) => {
                setStatus('error');
                setErrorText(err.message || '麦克风权限未开启');
              },
            });
            setStatus('live');
          } catch (err) {
            setStatus('error');
            setErrorText(err instanceof Error ? err.message : '无法开启麦克风，请检查浏览器权限。');
          }
        };

        ws.onmessage = (ev) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(String(ev.data || '{}'));
            if (msg.type === 'audio' && typeof msg.data === 'string') {
              audio.setAssistantOutputting(true);
              audio.enqueuePcm24k(msg.data);
            } else if (msg.type === 'turn_complete' || msg.type === 'interrupted') {
              audio.setAssistantOutputting(false);
              if (msg.type === 'interrupted') audio.flushOutput();
            } else if (msg.type === 'user_transcript' && typeof msg.text === 'string' && msg.text.trim()) {
              setTranscript((prev) => [...prev.slice(-12), { role: 'user', text: msg.text.trim() }]);
            } else if (
              (msg.type === 'assistant_transcript' || msg.type === 'text') &&
              typeof msg.text === 'string' &&
              msg.text.trim()
            ) {
              setTranscript((prev) => [...prev.slice(-12), { role: 'ai', text: msg.text.trim() }]);
            } else if (msg.type === 'error') {
              setStatus('error');
              setErrorText(String(msg.message || '实时语音连接中断'));
            }
          } catch {
            // ignore non-JSON frame
          }
        };

        ws.onerror = () => {
          if (!cancelled) {
            setStatus('error');
            setErrorText('实时语音通道连接失败，请确认网络或服务端状态。');
          }
        };
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setErrorText(err instanceof Error ? err.message : '语音引擎初始化失败');
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      window.clearInterval(meterTimer);
      try {
        audio.dispose();
      } catch {}
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
      audioRef.current = null;
    };
  }, [open]);

  if (!open) return null;

  const scale = 1 + Math.min(0.28, (energy.input + energy.output) * 0.45);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
      <div
        className={`w-full max-w-[440px] rounded-2xl border p-6 flex flex-col items-center gap-5 ${
          isDark
            ? 'bg-[#121419] border-white/[0.12] text-[#F3F2EC]'
            : 'bg-[#FFFFFF] border-[#E6E4DD] text-[#141413]'
        }`}
      >
        <div className="w-full flex items-center justify-between">
          <div>
            <div className="text-[14px] font-semibold">ONE 实时全双工语音</div>
            <div className="text-[11.5px] font-mono opacity-60">
              {status === 'live' ? '全双工监听中 · 支持随时打断' : status === 'connecting' ? '正在接入实时通道...' : '连接异常'}
            </div>
          </div>
          <Volume2 className="w-4 h-4 text-[#E04A22]" />
        </div>

        {/* Precision Ceramic/Seal Acoustic Ring */}
        <div className="py-6 flex items-center justify-center">
          <div
            style={{ transform: `scale(${scale.toFixed(3)})` }}
            className="w-28 h-28 rounded-full border-2 border-[#E04A22] flex items-center justify-center transition-transform duration-100"
          >
            <div className="w-16 h-16 rounded-full bg-[#E04A22] text-white flex items-center justify-center text-[20px] font-semibold">
              一
            </div>
          </div>
        </div>

        {errorText ? (
          <div className="w-full p-3 rounded-lg bg-[#DC2626]/10 border border-[#DC2626]/25 text-[#DC2626] text-[12.5px] text-center">
            {errorText}
          </div>
        ) : null}

        {transcript.length > 0 ? (
          <div
            className={`w-full max-h-[140px] overflow-y-auto rounded-xl border p-3 space-y-1.5 text-[12.5px] ${
              isDark ? 'border-white/[0.08] bg-[#0E0F12]' : 'border-[#E6E4DD] bg-[#F8F7F3]'
            }`}
          >
            {transcript.map((line, i) => (
              <div key={i} className={line.role === 'user' ? 'opacity-70' : 'font-medium'}>
                <span className="font-mono text-[11px] mr-1.5 text-[#E04A22]">{line.role === 'user' ? '你' : 'ONE'}</span>
                {line.text}
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-[13px] font-medium whitespace-nowrap ${
              isDark ? 'border-white/[0.12] hover:bg-white/[0.06]' : 'border-[#E2E0D8] hover:bg-[#F5F4EF]'
            }`}
          >
            {muted ? <MicOff className="w-4 h-4 text-[#DC2626]" /> : <Mic className="w-4 h-4" />}
            <span>{muted ? '已静音' : '静音'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#DC2626] text-white text-[13px] font-medium whitespace-nowrap"
          >
            <PhoneOff className="w-4 h-4" />
            <span>结束通话</span>
          </button>
        </div>
      </div>
    </div>
  );
};

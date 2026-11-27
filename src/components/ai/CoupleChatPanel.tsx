import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Send } from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';

// 夫妻聊天（AI 中心主界面）：文字直聊 + 像打电话一样的双向语音通话
// 仅固定账号 00001（老公）/ 00002（老婆）之间，走 /api/partner 传话通道
// 语音信令：WebRTC 非 trickle 模式，ICE 收集完后把完整 SDP 通过 voice-offer/voice-answer 送达

interface PartnerDeliveryLike {
  id: string;
  from: string;
  kind: string;
  text?: string;
  signal?: string;
  createdAt?: number;
}

interface ChatMsg {
  id: string;
  fromMe: boolean;
  text: string;
}

type CallPhase = 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
];

function waitIceComplete(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const timer = window.setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }, timeoutMs);
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

export const CoupleChatPanel: React.FC<{ memberNumber?: string; isZh: boolean }> = ({ memberNumber, isZh }) => {
  const mn = (memberNumber || '').trim();
  const isCouple = mn === '00001' || mn === '00002';
  const partnerLabel = mn === '00001' ? '老婆' : '老公';

  const [chatActive, setChatActive] = useState(false);
  const [inviteSent, setInviteSent] = useState(false);
  const [incomingInvite, setIncomingInvite] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [callPhase, setCallPhase] = useState<CallPhase>('idle');
  const [muted, setMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const callPhaseRef = useRef<CallPhase>('idle');
  callPhaseRef.current = callPhase;
  const chatActiveRef = useRef(false);
  chatActiveRef.current = chatActive;
  const listRef = useRef<HTMLDivElement | null>(null);

  const sendPartner = useCallback(
    (kind: string, text?: string, signal?: string) => {
      if (!isCouple) return;
      fetch(apiUrl('/api/partner/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberNumber: mn, kind, text, signal }),
      }).catch(() => {});
    },
    [isCouple, mn]
  );

  const cleanupCall = useCallback(() => {
    try { pcRef.current?.close(); } catch {}
    pcRef.current = null;
    try { localStreamRef.current?.getTracks().forEach((t) => t.stop()); } catch {}
    localStreamRef.current = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    pendingOfferRef.current = null;
    setMuted(false);
    setCallSeconds(0);
    setCallPhase('idle');
  }, []);

  const endVoiceCall = useCallback(
    (notifyPartner: boolean) => {
      if (callPhaseRef.current === 'idle') return;
      if (notifyPartner) sendPartner('voice-end');
      cleanupCall();
      setNote(isZh ? '语音通话结束啦。' : 'Voice call ended.');
    },
    [cleanupCall, isZh, sendPartner]
  );
  const endVoiceCallRef = useRef(endVoiceCall);
  endVoiceCallRef.current = endVoiceCall;

  const setupPeer = useCallback(async (): Promise<RTCPeerConnection> => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    localStreamRef.current = stream;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (ev) => {
      const el = remoteAudioRef.current;
      if (el && ev.streams[0]) {
        el.srcObject = ev.streams[0];
        void el.play().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setCallPhase('connected');
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
        if (callPhaseRef.current !== 'idle') {
          cleanupCall();
          setNote(isZh ? '通话断开啦，可以重新拨一次。' : 'Call disconnected — try again.');
        }
      }
    };
    return pc;
  }, [cleanupCall, isZh]);

  const startVoiceCall = useCallback(async () => {
    if (callPhaseRef.current !== 'idle') return;
    setNote('');
    try {
      const pc = await setupPeer();
      setCallPhase('calling');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIceComplete(pc);
      sendPartner('voice-offer', undefined, JSON.stringify(pc.localDescription));
      setNote(isZh ? `正在呼叫${partnerLabel}…` : 'Calling…');
    } catch {
      cleanupCall();
      setNote(isZh ? '麦克风没打开，检查一下浏览器权限再试。' : 'Microphone unavailable — check permissions.');
    }
  }, [cleanupCall, isZh, partnerLabel, sendPartner, setupPeer]);

  const acceptVoiceCall = useCallback(async () => {
    const offer = pendingOfferRef.current;
    if (!offer) return;
    setNote('');
    try {
      const pc = await setupPeer();
      setCallPhase('connecting');
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitIceComplete(pc);
      sendPartner('voice-answer', undefined, JSON.stringify(pc.localDescription));
      pendingOfferRef.current = null;
    } catch {
      cleanupCall();
      setNote(isZh ? '接听失败，检查一下麦克风权限。' : 'Failed to answer — check microphone.');
    }
  }, [cleanupCall, isZh, sendPartner, setupPeer]);

  const declineVoiceCall = useCallback(() => {
    sendPartner('voice-end');
    pendingOfferRef.current = null;
    setCallPhase('idle');
    setNote(isZh ? '已拒绝通话。' : 'Call declined.');
  }, [isZh, sendPartner]);

  // 通话计时
  useEffect(() => {
    if (callPhase !== 'connected') return;
    const t = window.setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [callPhase]);

  // 消息列表自动滚到底
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // 处理对方传来的消息（聊天 + 语音信令）
  const handleDelivery = useCallback(
    (d: PartnerDeliveryLike) => {
      if (!d?.id || seenIdsRef.current.has(d.id)) return;
      seenIdsRef.current.add(d.id);
      switch (d.kind) {
        case 'chat-invite':
          setIncomingInvite(true);
          try { navigator.vibrate?.([120, 60, 120]); } catch {}
          break;
        case 'chat-accept':
          setInviteSent(false);
          setChatActive(true);
          setNote(isZh ? `${partnerLabel}同意啦，聊天开始。` : 'Chat started.');
          break;
        case 'chat-decline':
          setInviteSent(false);
          setNote(isZh ? `${partnerLabel}说现在不方便，先不聊啦。` : 'Not now.');
          break;
        case 'chat-msg':
          if (d.text) setMessages((prev) => [...prev.slice(-60), { id: d.id, fromMe: false, text: d.text! }]);
          break;
        case 'chat-end':
          setChatActive(false);
          setInviteSent(false);
          setIncomingInvite(false);
          setNote(isZh ? '聊天结束啦。' : 'Chat ended.');
          break;
        case 'voice-offer': {
          if (callPhaseRef.current !== 'idle') {
            sendPartner('voice-end');
            break;
          }
          try {
            pendingOfferRef.current = JSON.parse(d.signal || 'null');
          } catch {
            pendingOfferRef.current = null;
          }
          if (pendingOfferRef.current) {
            setCallPhase('ringing');
            try { navigator.vibrate?.([200, 100, 200, 100, 200]); } catch {}
          }
          break;
        }
        case 'voice-answer': {
          const pc = pcRef.current;
          if (pc && d.signal) {
            try {
              void pc.setRemoteDescription(JSON.parse(d.signal)).catch(() => {});
              setCallPhase('connecting');
            } catch {}
          }
          break;
        }
        case 'voice-end':
          endVoiceCallRef.current(false);
          break;
        default:
          break;
      }
    },
    [isZh, partnerLabel, sendPartner]
  );
  const handleDeliveryRef = useRef(handleDelivery);
  handleDeliveryRef.current = handleDelivery;

  // 轮询 + 事件双通道接收（自己取到的非聊天类消息转发给悬浮伙伴处理）
  useEffect(() => {
    if (!isCouple) return;
    let stopped = false;
    const pull = async () => {
      try {
        const res = await fetch(apiUrl(`/api/partner/pending?memberNumber=${mn}`));
        const data = await res.json();
        if (stopped) return;
        const deliveries = Array.isArray(data?.deliveries) ? data.deliveries : [];
        for (const d of deliveries as PartnerDeliveryLike[]) {
          if (typeof d?.kind === 'string' && (d.kind.startsWith('chat-') || d.kind.startsWith('voice-'))) {
            handleDeliveryRef.current(d);
            // 同步给悬浮伙伴（它自己会按 id 去重）
            window.dispatchEvent(new CustomEvent('one-partner-delivery', { detail: d }));
          } else {
            window.dispatchEvent(new CustomEvent('one-partner-delivery', { detail: d }));
          }
        }
      } catch {}
    };
    void pull();
    const timer = window.setInterval(pull, 1500);
    const onEvent = (e: Event) => handleDeliveryRef.current((e as CustomEvent).detail as PartnerDeliveryLike);
    window.addEventListener('one-partner-delivery', onEvent as EventListener);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('one-partner-delivery', onEvent as EventListener);
    };
  }, [isCouple, mn]);

  // 离开 AI 中心时挂断
  useEffect(() => {
    return () => {
      if (callPhaseRef.current !== 'idle') endVoiceCallRef.current(true);
    };
  }, []);

  if (!isCouple) return null;

  const sendChatMsg = () => {
    const text = draft.trim();
    if (!text || !chatActive) return;
    sendPartner('chat-msg', text);
    setMessages((prev) => [...prev.slice(-60), { id: `me_${Date.now()}`, fromMe: true, text }]);
    setDraft('');
  };

  const mm = String(Math.floor(callSeconds / 60)).padStart(2, '0');
  const ss = String(callSeconds % 60).padStart(2, '0');

  return (
    <div className="mx-auto mb-3 w-full max-w-[620px] shrink-0 px-5">
      <div className="rounded-[22px] bg-[#fdf2f8] p-4 ring-1 ring-pink-200/60">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#9d174d]">
            {isZh ? `夫妻聊天 · ${partnerLabel}` : 'Couple chat'}
          </span>
          <span className="text-[11px] text-[#9ca3af]">
            {callPhase === 'connected'
              ? `${mm}:${ss}`
              : chatActive
                ? isZh ? '聊天中' : 'Chatting'
                : isZh ? '未开始' : 'Idle'}
          </span>
        </div>

        {note && <div className="mb-2 text-[12px] text-[#6b7280]">{note}</div>}

        {/* 来电 */}
        {callPhase === 'ringing' && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2.5 ring-1 ring-pink-200">
            <span className="text-[13px] font-medium text-[#111827]">
              {isZh ? `${partnerLabel}想跟你语音聊天` : 'Incoming voice call'}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                onClick={() => void acceptVoiceCall()}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" /> {isZh ? '接听' : 'Answer'}
              </button>
              <button
                type="button"
                onClick={declineVoiceCall}
                className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <PhoneOff className="h-3.5 w-3.5" /> {isZh ? '拒绝' : 'Decline'}
              </button>
            </span>
          </div>
        )}

        {/* 聊天邀请 */}
        {incomingInvite && !chatActive && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2.5 ring-1 ring-pink-200">
            <span className="text-[13px] font-medium text-[#111827]">
              {isZh ? `${partnerLabel}想跟你聊天，你想聊吗？` : 'Chat invitation'}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  sendPartner('chat-accept');
                  setIncomingInvite(false);
                  setChatActive(true);
                }}
                className="rounded-full bg-emerald-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                {isZh ? '接受' : 'Accept'}
              </button>
              <button
                type="button"
                onClick={() => {
                  sendPartner('chat-decline');
                  setIncomingInvite(false);
                }}
                className="rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                {isZh ? '拒绝' : 'Decline'}
              </button>
            </span>
          </div>
        )}

        {/* 消息列表 */}
        {chatActive && (
          <div ref={listRef} className="mb-2 max-h-44 space-y-1.5 overflow-y-auto pr-1">
            {messages.length === 0 && (
              <div className="py-2 text-center text-[12px] text-[#9ca3af]">
                {isZh ? '直接打字就能聊，或者点语音通话像打电话一样说话。' : 'Type to chat, or tap voice call.'}
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}>
                <span
                  className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-[13px] leading-snug ${
                    m.fromMe ? 'bg-sky-500 text-white' : 'bg-pink-200 text-[#831843]'
                  }`}
                >
                  {m.text}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* 输入框 */}
        {chatActive && (
          <div className="mb-2 flex items-center gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendChatMsg();
              }}
              placeholder={isZh ? `跟${partnerLabel}说点什么…` : 'Type a message…'}
              className="min-w-0 flex-1 rounded-full bg-white px-3 py-2 text-[13px] text-[#111827] ring-1 ring-black/[0.06] outline-none"
            />
            <button
              type="button"
              onClick={sendChatMsg}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500 text-white cursor-pointer"
              aria-label={isZh ? '发送' : 'Send'}
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* 操作按钮 */}
        <div className="flex flex-wrap items-center gap-2">
          {!chatActive && !incomingInvite && (
            <button
              type="button"
              disabled={inviteSent}
              onClick={() => {
                sendPartner('chat-invite');
                setInviteSent(true);
                setNote(isZh ? `已邀请${partnerLabel}，等她同意…` : 'Invitation sent…');
              }}
              className="rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#9d174d] ring-1 ring-pink-200 disabled:opacity-50 cursor-pointer"
            >
              {inviteSent ? (isZh ? '等待同意…' : 'Waiting…') : isZh ? `邀请${partnerLabel}聊天` : 'Invite to chat'}
            </button>
          )}
          {callPhase === 'idle' ? (
            <button
              type="button"
              onClick={() => void startVoiceCall()}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
            >
              <Phone className="h-3.5 w-3.5" /> {isZh ? '语音通话' : 'Voice call'}
            </button>
          ) : callPhase !== 'ringing' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
                }}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#111827] ring-1 ring-black/[0.06] cursor-pointer"
              >
                {muted ? <MicOff className="h-3.5 w-3.5 text-rose-500" /> : <Mic className="h-3.5 w-3.5" />}
                {muted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => endVoiceCall(true)}
                className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <PhoneOff className="h-3.5 w-3.5" /> {isZh ? '挂断' : 'Hang up'}
              </button>
              <span className="text-[11px] text-[#6b7280]">
                {callPhase === 'calling'
                  ? isZh ? '呼叫中…' : 'Calling…'
                  : callPhase === 'connecting'
                    ? isZh ? '接通中…' : 'Connecting…'
                    : isZh ? '通话中' : 'In call'}
              </span>
            </>
          ) : null}
          {chatActive && (
            <button
              type="button"
              onClick={() => {
                sendPartner('chat-end');
                setChatActive(false);
                setNote(isZh ? '聊天结束啦。' : 'Chat ended.');
              }}
              className="rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#6b7280] ring-1 ring-black/[0.06] cursor-pointer"
            >
              {isZh ? '结束聊天' : 'End chat'}
            </button>
          )}
        </div>
      </div>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
    </div>
  );
};

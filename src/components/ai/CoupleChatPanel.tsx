import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Send, Video, VideoOff } from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';
import { getCoupleLocalPreviewStream, getCoupleRemoteStream, useCoupleVoiceCall } from './coupleVoiceCall.ts';

// 夫妻聊天（AI 中心主界面）：文字直聊 + 像打电话一样的双向语音通话
// 仅固定账号 00001（老公）/ 00002（老婆）之间，文字走 /api/partner 传话通道。
// 语音通话走 coupleVoiceCall 全局引擎（状态式信令 /api/partner/call/*），
// 与悬浮伙伴的全局弹框共用同一份状态：在任何页面都能原地接听/挂断，
// 不必跳回 AI 中心。

interface PartnerDeliveryLike {
  id: string;
  from: string;
  kind: string;
  text?: string;
  createdAt?: number;
}

interface ChatMsg {
  id: string;
  fromMe: boolean;
  text: string;
}

export const CoupleChatPanel: React.FC<{ memberNumber?: string; isZh: boolean }> = ({ memberNumber, isZh }) => {
  const mn = (memberNumber || '').trim();
  const isCouple = mn === '00001' || mn === '00002';
  const partnerLabel = mn === '00001' ? '老婆' : '老公';

  const voice = useCoupleVoiceCall(mn);
  const callPhase = voice.phase;

  const [chatActive, setChatActive] = useState(false);
  const [inviteSent, setInviteSent] = useState(false);
  const [incomingInvite, setIncomingInvite] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');

  const seenIdsRef = useRef<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  // 视频画面挂载：对方画面 + 自己小窗（静音，只看画面不回放声音）。
  // 绑完流显式 play()：iOS Safari 在轨道后加入已绑定的流时不会自动起播，不补这一下主窗口会黑屏。
  useEffect(() => {
    const el = remoteVideoRef.current;
    if (el) {
      // 命令式再设一次 muted：React 的 muted 属性在部分浏览器上不落到元素属性，
      // 对方流里带音频轨道时 iOS 会因自动播放策略拒绝 play()，画面就黑屏。
      el.muted = true;
      el.srcObject = getCoupleRemoteStream();
      void el.play().catch(() => {});
    }
  }, [voice.mediaVersion, voice.remoteVideoOn, callPhase]);
  useEffect(() => {
    const el = localVideoRef.current;
    if (el) {
      el.muted = true;
      el.srcObject = getCoupleLocalPreviewStream();
      void el.play().catch(() => {});
    }
  }, [voice.mediaVersion, voice.videoOn, callPhase]);

  const sendPartner = useCallback(
    (kind: string, text?: string) => {
      if (!isCouple) return;
      fetch(apiUrl('/api/partner/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberNumber: mn, kind, text }),
      }).catch(() => {});
    },
    [isCouple, mn]
  );

  // 消息列表自动滚到底
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // 处理对方传来的文字聊天消息（语音信令已改走全局引擎，不再经传话通道）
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
        default:
          break;
      }
    },
    [isZh, partnerLabel]
  );
  const handleDeliveryRef = useRef(handleDelivery);
  handleDeliveryRef.current = handleDelivery;

  // 轮询 + 事件双通道接收文字聊天消息（自己取到的非聊天类消息转发给悬浮伙伴处理）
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
          if (typeof d?.kind === 'string' && d.kind.startsWith('chat-')) {
            handleDeliveryRef.current(d);
          }
          // 同步给悬浮伙伴（它自己会按 id 去重）
          window.dispatchEvent(new CustomEvent('one-partner-delivery', { detail: d }));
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

  if (!isCouple) return null;

  const sendChatMsg = () => {
    const text = draft.trim();
    if (!text || !chatActive) return;
    sendPartner('chat-msg', text);
    setMessages((prev) => [...prev.slice(-60), { id: `me_${Date.now()}`, fromMe: true, text }]);
    setDraft('');
  };

  const mm = String(Math.floor(voice.seconds / 60)).padStart(2, '0');
  const ss = String(voice.seconds % 60).padStart(2, '0');
  const shownNote = voice.note || note;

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

        {shownNote && <div className="mb-2 text-[12px] text-[#6b7280]">{shownNote}</div>}

        {/* 视频画面：对方做主画面，自己右下角小窗（画中画，静音预览）；
            对方未开摄像头时主画面只显示等待提示，不拿自己的画面顶替。 */}
        {callPhase !== 'idle' && callPhase !== 'ringing' && (voice.videoOn || voice.remoteVideoOn) && (
          <div className="relative mb-2 overflow-hidden rounded-2xl bg-black aspect-[16/9]">
            {voice.remoteVideoOn ? (
              <video ref={remoteVideoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#1f2937] px-4 text-center text-[12px] text-white/70">
                {isZh ? `等${partnerLabel}开摄像头…` : 'Waiting for partner video…'}
              </div>
            )}
            {voice.videoOn && (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="absolute bottom-2 right-2 aspect-[3/4] w-[72px] -scale-x-100 rounded-xl border border-white/40 object-cover shadow"
              />
            )}
          </div>
        )}

        {/* 来电（全局弹框也会同时出现，这里接听也一样原地接通） */}
        {callPhase === 'ringing' && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-white px-3 py-2.5 ring-1 ring-pink-200">
            <span className="text-[13px] font-medium text-[#111827]">
              {isZh
                ? voice.incomingVideo ? `${partnerLabel}想跟你视频聊天` : `${partnerLabel}想跟你语音聊天`
                : voice.incomingVideo ? 'Incoming video call' : 'Incoming voice call'}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                onClick={() => void voice.answerCall()}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" /> {isZh ? '接听' : 'Answer'}
              </button>
              <button
                type="button"
                onClick={voice.declineCall}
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
              className="min-w-0 flex-1 rounded-full bg-white px-3 py-2 text-[16px] sm:text-[13px] text-[#111827] ring-1 ring-black/[0.06] outline-none"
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
            <>
              <button
                type="button"
                onClick={() => void voice.startCall(false)}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" /> {isZh ? '语音通话' : 'Voice call'}
              </button>
              <button
                type="button"
                onClick={() => void voice.startCall(true)}
                className="inline-flex items-center gap-1 rounded-full bg-sky-500 px-3 py-1.5 text-[12px] font-medium text-white cursor-pointer"
              >
                <Video className="h-3.5 w-3.5" /> {isZh ? '视频通话' : 'Video call'}
              </button>
            </>
          ) : callPhase !== 'ringing' ? (
            <>
              <button
                type="button"
                onClick={() => void voice.toggleCamera()}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#111827] ring-1 ring-black/[0.06] cursor-pointer"
              >
                {voice.videoOn ? <VideoOff className="h-3.5 w-3.5 text-rose-500" /> : <Video className="h-3.5 w-3.5" />}
                {voice.videoOn ? (isZh ? '关视频' : 'Camera off') : isZh ? '开视频' : 'Camera on'}
              </button>
              <button
                type="button"
                onClick={voice.toggleMute}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#111827] ring-1 ring-black/[0.06] cursor-pointer"
              >
                {voice.muted ? <MicOff className="h-3.5 w-3.5 text-rose-500" /> : <Mic className="h-3.5 w-3.5" />}
                {voice.muted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={voice.hangup}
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
    </div>
  );
};

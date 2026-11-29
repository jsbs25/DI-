import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { getCoupleLocalPreviewStream, getCoupleRemoteStream, useCoupleVoiceCall } from './coupleVoiceCall.ts';
import { getCompanionEdition } from './companionEditions.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';

// 夫妻语音/视频通话全局弹框：挂在 App 顶层，仅固定账号 00001/00002 渲染，
// 任何页面都能原地接听/挂断，不用跳去 AI 中心。通话状态来自 coupleVoiceCall
// 全局引擎，与 AI 中心的夫妻聊天面板完全同步。自己小窗永远静音（只看画面），
// 声音只播对方的，本地麦克风绝不在本机回放。

export const CoupleCallOverlay: React.FC<{ memberNumber?: string; lang?: string }> = ({ memberNumber, lang }) => {
  const call = useCoupleVoiceCall(memberNumber);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const { phase, partnerLabel, seconds, muted, note, videoOn, remoteVideoOn, incomingVideo, mediaVersion } = call;

  // 绑完流显式 play()：iOS Safari 在轨道后加入已绑定的流时不会自动起播，不补这一下主窗口会黑屏
  useEffect(() => {
    const el = remoteVideoRef.current;
    if (el) {
      // 命令式再设一次 muted：React 的 muted 属性在部分浏览器上不落到元素属性，
      // 对方流里带音频轨道时 iOS 会因自动播放策略拒绝 play()，画面就黑屏。
      el.muted = true;
      el.srcObject = getCoupleRemoteStream();
      void el.play().catch(() => {});
    }
  }, [mediaVersion, remoteVideoOn, phase]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (el) {
      el.muted = true;
      el.srcObject = getCoupleLocalPreviewStream();
      void el.play().catch(() => {});
    }
  }, [mediaVersion, videoOn, phase]);

  if (!call.isCouple) return null;
  const isZh = (lang || 'zh').startsWith('zh');
  if (phase === 'idle' && !note) return null;

  const edition = getCompanionEdition(memberNumber);
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const partner = partnerLabel || (isZh ? '对方' : 'Partner');
  const showVideo = phase !== 'idle' && phase !== 'ringing' && (videoOn || remoteVideoOn);

  const title =
    phase === 'ringing'
      ? isZh
        ? incomingVideo ? `${partner}想跟你视频聊天` : `${partner}想跟你语音聊天`
        : `${partner} is calling`
      : phase === 'calling'
        ? isZh ? `正在呼叫${partner}…` : 'Calling…'
        : phase === 'connecting'
          ? isZh ? '接通中…' : 'Connecting…'
          : phase === 'connected'
            ? isZh ? `通话中 ${mm}:${ss}` : `In call ${mm}:${ss}`
            : note;

  return (
    <div
      className="eo-partner-pop fixed left-1/2 z-[80] w-[min(92vw,380px)] max-w-[calc(100vw-24px)]"
      style={{ top: 'calc(var(--one-safe-top, 0px) + 10px)' }}
      role="alert"
    >
      <div className="i2-glass-strong rounded-3xl px-3.5 py-3 shadow-[var(--i2-shadow-lg)]">
        {showVideo && (
          <div className="relative mb-2.5 overflow-hidden rounded-2xl bg-black aspect-[16/9]">
            {remoteVideoOn ? (
              <video ref={remoteVideoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#14110c] px-4 text-center text-[12px] text-white/70">
                {isZh ? `等${partner}开摄像头…` : 'Waiting for partner video…'}
              </div>
            )}
            {videoOn && (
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
        <div className="flex items-center gap-2.5">
          {edition && !showVideo && (
            <span className="shrink-0 overflow-hidden rounded-full bg-[var(--i2-glass-bg-strong)]">
              {/* 通话中伙伴本身没在出声，不许假装说话（不说话一律闭嘴，2026-11-27 定版） */}
              <CompanionAvatar edition={edition} size={36} phase="idle" />
            </span>
          )}
          <div className="min-w-0 flex-1 text-left">
            <div className="truncate text-[13.5px] font-semibold text-[var(--i2-text)]">{title}</div>
            {phase !== 'idle' && note && <div className="truncate text-[11.5px] text-[var(--i2-text-secondary)]">{note}</div>}
          </div>
          {phase === 'ringing' && (
            <span className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={() => void call.answerCall()}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-emerald-600 cursor-pointer"
              >
                <Phone className="h-4 w-4" /> {isZh ? '接' : 'Answer'}
              </button>
              <button
                type="button"
                onClick={call.declineCall}
                className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-rose-600 cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" /> {isZh ? '不接' : 'Decline'}
              </button>
            </span>
          )}
          {(phase === 'calling' || phase === 'connecting' || phase === 'connected') && (
            <span className="flex shrink-0 gap-1.5">
              <button
                type="button"
                onClick={() => void call.toggleCamera()}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--i2-surface-elevated)] px-2.5 py-2 text-[12px] font-medium text-[var(--i2-text)] ring-1 ring-[var(--i2-border)] cursor-pointer"
                aria-label={videoOn ? (isZh ? '关摄像头' : 'Camera off') : isZh ? '开摄像头' : 'Camera on'}
              >
                {videoOn ? <VideoOff className="h-4 w-4 text-rose-500" /> : <Video className="h-4 w-4" />}
                {isZh ? (videoOn ? '关视频' : '开视频') : videoOn ? 'Off' : 'Video'}
              </button>
              {phase === 'connected' && (
                <button
                  type="button"
                  onClick={call.toggleMute}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--i2-surface-elevated)] px-2.5 py-2 text-[12px] font-medium text-[var(--i2-text)] ring-1 ring-[var(--i2-border)] cursor-pointer"
                  aria-label={muted ? (isZh ? '取消静音' : 'Unmute') : isZh ? '静音' : 'Mute'}
                >
                  {muted ? <MicOff className="h-4 w-4 text-rose-500" /> : <Mic className="h-4 w-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={call.hangup}
                className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-3 py-2 text-[12.5px] font-semibold text-white shadow-sm transition hover:bg-rose-600 cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" /> {isZh ? '挂断' : 'Hang up'}
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

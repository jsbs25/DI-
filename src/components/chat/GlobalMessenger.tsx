import { getApiBase, wsUrl } from '../../apiBase.ts';
import { StoriesRing } from '../ui/interactions.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Conversation, ChatMessage, User, Language, ChannelIntegration } from '../../types/index.ts';
import {
  Send, Languages, Sparkles, MessageCircle, Smile, Globe, Search, Plug, ShieldAlert,
  Users, UserPlus, Check, X, ImagePlus, Paperclip, Reply, Trash2, Undo2,
  Wifi, WifiOff, RefreshCw, Info, Crown, Shield, LogOut, UserMinus,
  Download, ChevronLeft, ChevronRight, FileText, AlertTriangle, Eye, Copy,
  Bell, CheckCheck, User as UserIcon, Settings, Volume2, Phone, PhoneOff, Video, Mic, MicOff, VideoOff, Monitor, MonitorOff,
  Minimize2, Maximize2, ShieldCheck, Play, Pause, SlidersHorizontal, PictureInPicture2, Camera, ArrowLeftRight,
  RotateCcw, ChevronDown
} from 'lucide-react';
import { callApi } from '../../services/calls/api.ts';
import {
  createCallMediaSession,
  type ICallMediaSession,
  type CallMediaState,
  type CallVideoQuality,
  type CallClarityMode,
  VIDEO_QUALITY_PRESETS,
  getPreferredVideoQuality,
  setPreferredVideoQuality,
  getPreferredCallFps,
  setPreferredCallFps,
  getPreferredClarityMode,
  setPreferredClarityMode,
  friendlyMediaError,
  unlockCallAudioContext,
} from '../../services/calls/media.ts';
import { startIncomingRingtone, startOutgoingRingback, stopCallTones } from '../../services/calls/ringtone.ts';
import { CallCenterPanel, type CallLogEntry, type CallCapabilitiesSummary } from './CallCenterPanel.tsx';
import { startClearVoiceRecorder, type VoiceRecorderSession } from '../../utils/voiceMessageAudio.ts';
import { showBackgroundLocalNotification, updateAppBadge } from '../../utils/pushNotifications.ts';

/** 按消息 id 去重（保留首次出现），防 WS 广播与 HTTP 响应竞态产生重复条目 */
function dedupeMessagesById(list: ChatMessage[]): ChatMessage[] {
  const seen = new Set<string>();
  const out: ChatMessage[] = [];
  for (const m of list) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
}

/** 把乐观消息（tmp_ 条目）替换为服务端消息并去重；WS 广播若已先到并替换过，这里不会产生第二条 */
function replaceOptimisticMessage(prev: ChatMessage[], clientId: string, message: ChatMessage): ChatMessage[] {
  return dedupeMessagesById(prev.map(m => (m.id === clientId ? message : m)));
}

const VoiceAudioPlayer: React.FC<{ src: string; durationSec?: number; isMe?: boolean }> = ({ src, durationSec, isMe }) => {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const ctxRef = React.useRef<AudioContext | null>(null);
  const wiredRef = React.useRef(false);
  const [playing, setPlaying] = React.useState(false);
  const [curTime, setCurTime] = React.useState(0);
  const [totalTime, setTotalTime] = React.useState(durationSec || 0);
  const [rate, setRate] = React.useState<1 | 1.25 | 1.5 | 2>(1);
  const [peaks, setPeaks] = React.useState<number[] | null>(null);

  // 波形条（2026-12-03 语音清晰度升级）：解码出振幅峰值画成波形，点哪播哪；
  // 解码失败（格式不支持等）自动回落原来的进度条，不影响播放。
  React.useEffect(() => {
    let cancelled = false;
    setPeaks(null);
    (async () => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const res = await fetch(src);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        const ctx = new AudioCtx();
        try {
          const audioBuf = await ctx.decodeAudioData(buf);
          const ch = audioBuf.getChannelData(0);
          const bars = 42;
          const block = Math.max(1, Math.floor(ch.length / bars));
          const out: number[] = [];
          for (let i = 0; i < bars; i++) {
            let peak = 0;
            const start = i * block;
            const end = Math.min(ch.length, start + block);
            for (let j = start; j < end; j += 8) {
              const v = Math.abs(ch[j]);
              if (v > peak) peak = v;
            }
            out.push(Math.max(0.08, Math.min(1, peak)));
          }
          if (!cancelled) setPeaks(out);
        } finally {
          try { await ctx.close(); } catch {}
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [src]);

  React.useEffect(() => {
    setPlaying(false);
    setCurTime(0);
    setTotalTime(durationSec || 0);
  }, [src, durationSec]);

  React.useEffect(() => {
    const el = audioRef.current;
    if (el) el.playbackRate = rate;
  }, [rate]);

  React.useEffect(() => {
    return () => {
      try { void ctxRef.current?.close(); } catch {}
    };
  }, []);

  const ensureClarityChain = () => {
    const el = audioRef.current;
    if (!el || wiredRef.current || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(el);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 85;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2800;
      presence.Q.value = 1.1;
      presence.gain.value = 3.5;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24;
      comp.knee.value = 18;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.14;
      const boost = ctx.createGain();
      boost.gain.value = 1.25;
      source.connect(hp);
      hp.connect(presence);
      presence.connect(comp);
      comp.connect(boost);
      boost.connect(ctx.destination);
      ctxRef.current = ctx;
      wiredRef.current = true;
    } catch {
      // Fallback safely to direct <audio> output
    }
  };

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      return;
    }
    ensureClarityChain();
    if (ctxRef.current?.state === 'suspended') {
      try { await ctxRef.current.resume(); } catch {}
    }
    try {
      await el.play();
    } catch {}
  };

  const fmt = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  const dur = Number.isFinite(totalTime) && totalTime > 0 ? totalTime : (durationSec || 0);
  const progressPct = dur > 0 ? Math.min(100, Math.max(0, (curTime / dur) * 100)) : 0;

  return (
    <div className="flex items-center gap-2.5 pt-0.5">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        playsInline
        onLoadedMetadata={(e) => {
          const d = (e.currentTarget as HTMLAudioElement).duration;
          if (Number.isFinite(d) && d > 0) setTotalTime(d);
        }}
        onTimeUpdate={(e) => setCurTime((e.currentTarget as HTMLAudioElement).currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurTime(0); }}
      />
      <button
        type="button"
        onClick={() => void togglePlay()}
        className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 transition ${
          isMe
            ? 'bg-white text-sky-700 hover:bg-sky-50'
            : 'bg-sky-600 text-white hover:bg-sky-500'
        }`}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <div className="flex-1 min-w-0 space-y-1">
        <div
          role="slider"
          aria-label="Voice progress"
          aria-valuemin={0}
          aria-valuemax={dur || 1}
          aria-valuenow={curTime}
          tabIndex={0}
          onClick={(e) => {
            const el = audioRef.current;
            if (!el || !dur) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
            el.currentTime = frac * dur;
            setCurTime(el.currentTime);
          }}
          className={`rounded-full bg-current/20 overflow-hidden cursor-pointer flex items-center px-1 ${peaks ? 'h-6 py-1' : 'h-2.5'}`}
        >
          {peaks ? (
            <div className="flex items-center gap-[2px] w-full h-full">
              {peaks.map((p, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-full bg-current"
                  style={{ height: `${Math.round(p * 100)}%`, opacity: (i + 1) / peaks.length <= progressPct / 100 ? 1 : 0.3 }}
                />
              ))}
            </div>
          ) : (
            <div className="h-full rounded-full bg-current transition-[width] duration-75" style={{ width: `${progressPct}%` }} />
          )}
        </div>
        <div className="flex items-center justify-between text-[10px] opacity-80 tabular-nums">
          <span>{playing || curTime > 0 ? `${fmt(curTime)} / ${fmt(dur)}` : fmt(dur)}</span>
          <button
            type="button"
            onClick={() => setRate(r => (r === 1 ? 1.25 : r === 1.25 ? 1.5 : r === 1.5 ? 2 : 1))}
            className="rounded px-1.5 py-0.5 bg-current/15 hover:bg-current/25 font-semibold cursor-pointer"
            title="切换倍速"
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
};

const CallTrackView: React.FC<{
  track?: MediaStreamTrack | null;
  // LiveKit 轨对象（仅 LiveKit 会话）：有值时必须走 track.attach()/detach() 渲染。
  // adaptiveStream 靠 attach 注册的元素判断可见性与尺寸，只塞 srcObject 时 SDK
  // 认为轨不可见会暂停上行，表现为对方视频黑屏/看不到（2026-12-03 通话质量修复）。
  lkTrack?: any | null;
  kind: 'video' | 'audio';
  muted?: boolean;
  sinkId?: string;
  className?: string;
  mirror?: boolean;
  playbackRetryTick?: number;
  onPlaybackBlocked?: (blocked: boolean) => void;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
}> = React.memo(({ track, lkTrack, kind, muted, sinkId, className, mirror, playbackRetryTick = 0, onPlaybackBlocked, onVideoRef }) => {
  const ref = React.useRef<HTMLVideoElement & HTMLAudioElement | null>(null);
  const attachedTrackRef = React.useRef<MediaStreamTrack | null>(null);
  const onPlaybackBlockedRef = React.useRef(onPlaybackBlocked);
  onPlaybackBlockedRef.current = onPlaybackBlocked;

  React.useEffect(() => {
    if (kind === 'video' && onVideoRef) {
      onVideoRef(ref.current as HTMLVideoElement | null);
      return () => onVideoRef(null);
    }
  }, [kind, onVideoRef, track]);

  React.useEffect(() => {
    const el = ref.current as any;
    if (!el || kind !== 'audio' || !sinkId) return;
    try {
      if (typeof el.setSinkId === 'function') {
        void el.setSinkId(sinkId).catch(() => {});
      }
    } catch {}
  }, [sinkId, kind, track]);

  React.useEffect(() => {
    const el = ref.current as any;
    if (!el) return;
    if (!track && !lkTrack) {
      attachedTrackRef.current = null;
      try { el.srcObject = null; } catch {}
      return;
    }
    try {
      el.muted = !!muted;
      if (!muted) el.volume = 1;
      if (lkTrack && typeof lkTrack.attach === 'function') {
        // LiveKit 轨：走 SDK attach 注册元素（adaptiveStream 可见性/尺寸判断依赖它），
        // 否则远端视频会被判定不可见而暂停，表现为黑屏/看不到。
        if (attachedTrackRef.current !== lkTrack) {
          attachedTrackRef.current = lkTrack;
          try { lkTrack.attach(el); } catch { if (track) el.srcObject = new MediaStream([track]); }
        }
      } else if (track && (attachedTrackRef.current !== track || !el.srcObject)) {
        attachedTrackRef.current = track;
        el.srcObject = new MediaStream([track]);
      }
      if (kind === 'audio' && sinkId && typeof el.setSinkId === 'function') {
        void el.setSinkId(sinkId).catch(() => {});
      }
    } catch {}
    const tryPlay = () => {
      try {
        el.muted = !!muted;
        if (!muted) el.volume = 1;
        const p = el.play?.();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (kind === 'audio' && !muted) onPlaybackBlockedRef.current?.(false);
          }).catch((err: any) => {
            if (kind === 'audio' && !muted && (err?.name === 'NotAllowedError' || /NotAllowed/i.test(String(err)))) {
              onPlaybackBlockedRef.current?.(true);
            }
          });
        }
      } catch {}
    };
    tryPlay();
    const handleUnmute = () => tryPlay();
    track?.addEventListener?.('unmute', handleUnmute);
    el.addEventListener?.('canplay', handleUnmute);
    el.addEventListener?.('loadedmetadata', handleUnmute);
    return () => {
      track?.removeEventListener?.('unmute', handleUnmute);
      el.removeEventListener?.('canplay', handleUnmute);
      el.removeEventListener?.('loadedmetadata', handleUnmute);
      if (lkTrack && attachedTrackRef.current === lkTrack) {
        attachedTrackRef.current = null;
        try { lkTrack.detach?.(el); } catch {}
        try { if (el) el.srcObject = null; } catch {}
      } else if (attachedTrackRef.current === track) {
        attachedTrackRef.current = null;
        try { if (el) el.srcObject = null; } catch {}
      }
    };
  }, [track, lkTrack, kind, muted, sinkId, playbackRetryTick]);

  if (kind === 'audio') return <audio ref={ref as any} autoPlay playsInline muted={!!muted} />;
  return <video ref={ref as any} autoPlay playsInline muted={!!muted} className={className} style={mirror ? { transform: 'scaleX(-1)' } : undefined} />;
});

export interface IncomingMessengerAlert {
  id: string;
  conversationId: string;
  senderId?: string;
  senderName: string;
  senderAvatar?: string;
  conversationName: string;
  preview: string;
  createdAt: string;
  kind: 'message' | 'notification' | 'call';
}

export interface MessengerUnreadSummary {
  totalUnreadMessages: number;
  notifUnread: number;
  missedCalls: number;
  totalBadge: number;
}

export interface MessengerQuickAction {
  seq: number;
  kind: 'audio' | 'video' | 'open_calls' | 'open_chat';
  targetUserId?: string;
  conversationId?: string;
  startMinimized?: boolean;
}

interface GlobalMessengerProps {
  conversations: Conversation[];
  activeConversationId: string;
  onSelectConversation: (id: string) => void;
  currentUser: User | null;
  lang: Language;
  integrations?: ChannelIntegration[];
  onRefreshIntegrations?: () => Promise<void> | void;
  onRefreshConversations?: () => Promise<void> | void;
  onUserUpdate?: (user: User) => void;
  directOpenSeq?: number;
  isVisible?: boolean;
  drawerMode?: boolean;
  workspaceClassName?: string;
  quickAction?: MessengerQuickAction | null;
  onBackToHome?: () => void;
  onOpenInterpreter?: () => void;
  onMobileChatChange?: (open: boolean) => void;
  onIncomingAlert?: (alert: IncomingMessengerAlert) => void;
  onUnreadSummaryChange?: (summary: MessengerUnreadSummary) => void;
}

type FriendUser = { id: string; earthId?: string; username: string; displayName: string; avatar: string; isOnline?: boolean; bio?: string; lastActiveAt?: string };

// 夫妻固定账号（00001/00002）对普通会员完全不可见（前端兜底，服务端已过滤）。
const FIXED_COUPLE_NUMBERS = new Set(['00001', '00002']);
const isFixedCoupleEntry = (u: any) => FIXED_COUPLE_NUMBERS.has(String(u?.earthId || u?.memberNumber || ''));
type FriendRequest = { id: string; fromUserId: string; toUserId: string; status: string; fromUser?: FriendUser; toUser?: FriendUser };

export const GlobalMessenger: React.FC<GlobalMessengerProps> = ({
  conversations,
  activeConversationId,
  onSelectConversation,
  currentUser,
  lang,
  integrations = [],
  onRefreshIntegrations,
  onRefreshConversations,
  onUserUpdate,
  directOpenSeq = 0,
  isVisible = true,
  drawerMode = false,
  workspaceClassName,
  quickAction = null,
  onBackToHome,
  onOpenInterpreter,
  onMobileChatChange,
  onIncomingAlert,
  onUnreadSummaryChange,
}) => {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const inFlightRef = useRef(false);
  const pendingClientIds = useRef<Set<string>>(new Set());

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [videoQuality, setVideoQuality] = useState<CallVideoQuality>(() => getPreferredVideoQuality());
  const [targetFps, setTargetFps] = useState<30 | 60>(() => getPreferredCallFps());
  const [clarityMode, setClarityMode] = useState<CallClarityMode>(() => getPreferredClarityMode());
  // 人物正常比例定版（2026-12-01）：默认完整无裁切，人物不放大撑满、不变形；用户可手动切充满屏幕
  const [videoFit, setVideoFit] = useState<'cover' | 'contain'>('contain');
  const [swapStageView, setSwapStageView] = useState(false);
  const [showHdMenu, setShowHdMenu] = useState(false);
  const [localMirror, setLocalMirror] = useState(true);
  const [isStageFullscreen, setIsStageFullscreen] = useState(false);
  const callStageContainerRef = useRef<HTMLDivElement | null>(null);
  const primaryVideoElRef = useRef<HTMLVideoElement | null>(null);
  const handlePrimaryVideoRef = useCallback((el: HTMLVideoElement | null) => {
    primaryVideoElRef.current = el;
  }, []);
  const [autoTranslate, setAutoTranslate] = useState(true);
  const [targetTranslateLang, setTargetTranslateLang] = useState('English');
  const [translateRegister, setTranslateRegister] = useState<'natural' | 'formal' | 'colloquial'>('natural');
  const [translatingMsgIds, setTranslatingMsgIds] = useState<Record<string, boolean>>({});
  const [bubbleTranslateErrors, setBubbleTranslateErrors] = useState<Record<string, string>>({});
  const [dialectDetailMap, setDialectDetailMap] = useState<Record<string, boolean>>({});
  const [isSending, setIsSending] = useState(false);
  const [showOriginalMap, setShowOriginalMap] = useState<Record<string, boolean>>({});
  const [convQuery, setConvQuery] = useState('');
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [showIntegrations, setShowIntegrations] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<'off' | 'connecting' | 'open' | 'closed'>('off');
  const [tab, setTab] = useState<'chats' | 'calls' | 'friends' | 'requests' | 'search' | 'msgsearch' | 'notifs' | 'privacy'>('chats');
  const [userSearch, setUserSearch] = useState('');
  const [searchResults, setSearchResults] = useState<FriendUser[]>([]);
  const [suggestedLoading, setSuggestedLoading] = useState(false);
  const [copiedSelfId, setCopiedSelfId] = useState(false);
  const [showTranslateBar, setShowTranslateBar] = useState(false);
  const [msgQuery, setMsgQuery] = useState('');
  const [msgSender, setMsgSender] = useState('');
  const [msgConvId, setMsgConvId] = useState('');
  const [msgResults, setMsgResults] = useState<(ChatMessage & { conversationName?: string; conversationType?: string })[]>([]);
  const [msgSearching, setMsgSearching] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notifUnread, setNotifUnread] = useState(0);
  const [notifHasMore, setNotifHasMore] = useState(false);
  const [notifNextBefore, setNotifNextBefore] = useState<string | null>(null);
  const [notifLoading, setNotifLoading] = useState(false);
  const [showNotifSettings, setShowNotifSettings] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<any>(null);
  const [notifPrefsDraft, setNotifPrefsDraft] = useState<any>(null);
  const [notifPrefsLoading, setNotifPrefsLoading] = useState(false);
  const [notifPrefsSaving, setNotifPrefsSaving] = useState(false);
  const [notifPrefsStatus, setNotifPrefsStatus] = useState<'idle'|'saving'|'saved'|'error'>('idle');
  const [notifPrefsError, setNotifPrefsError] = useState<string | null>(null);
  const notifPrefsSaveSeq = useRef(0);
  const notifAlertSeenRef = useRef<Map<string, number>>(new Map());
  const activeConvIdRef = useRef<string>(activeConversationId);
  const isVisibleRef = useRef<boolean>(isVisible);
  const drawerModeRef = useRef<boolean>(drawerMode);
  const mobileShowChatRef = useRef<boolean>(mobileShowChat);
  const tabRef = useRef<string>(tab);
  const notifPrefsRef = useRef<any>(null);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const onIncomingAlertRef = useRef(onIncomingAlert);
  const onUnreadSummaryChangeRef = useRef(onUnreadSummaryChange);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const notifSoundRef = useRef<HTMLAudioElement | null>(null);
  const recentIncomingAlertKeysRef = useRef<Map<string, number>>(new Map());
  useEffect(() => { activeConvIdRef.current = activeConversationId; }, [activeConversationId]);
  useEffect(() => { isVisibleRef.current = isVisible; }, [isVisible]);
  useEffect(() => { drawerModeRef.current = drawerMode; }, [drawerMode]);
  useEffect(() => { mobileShowChatRef.current = mobileShowChat; }, [mobileShowChat]);
  useEffect(() => { tabRef.current = tab; }, [tab]);
  useEffect(() => { notifPrefsRef.current = notifPrefs; }, [notifPrefs]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);
  useEffect(() => { onIncomingAlertRef.current = onIncomingAlert; }, [onIncomingAlert]);
  useEffect(() => { onUnreadSummaryChangeRef.current = onUnreadSummaryChange; }, [onUnreadSummaryChange]);
  const isDesktopViewport = () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true);
  const getViewedConversationId = () => {
    if (!currentUser) return null;
    if (!isVisibleRef.current) return null;
    if (tabRef.current !== 'chats') return null;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
    const convId = activeConvIdRef.current;
    if (!convId) return null;
    if (isDesktopViewport() && !drawerModeRef.current) return convId;
    return mobileShowChatRef.current ? convId : null;
  };
  const dispatchIncomingBanner = (alert: IncomingMessengerAlert, dedupKey?: string) => {
    const key = dedupKey || alert.id;
    const now = Date.now();
    const seen = recentIncomingAlertKeysRef.current;
    if (seen.has(key)) return;
    for (const [k, ts] of seen) if (now - ts > 120000) seen.delete(k);
    seen.set(key, now);
    onIncomingAlertRef.current?.(alert);
  };
  const clearConvNotifsLocal = (convId?: string | null) => {
    if (!convId) return;
    setNotifications(prev => {
      let cleared = 0;
      const next = prev.map(n => {
        if (n.conversationId === convId && n.type === 'message_new' && !n.read) {
          cleared++;
          return { ...n, read: true, readAt: n.readAt || new Date().toISOString() };
        }
        return n;
      });
      if (cleared > 0) setNotifUnread(u => Math.max(0, u - cleared));
      return cleared > 0 ? next : prev;
    });
  };
  const [friends, setFriends] = useState<FriendUser[]>([]);
  const [incomingReqs, setIncomingReqs] = useState<FriendRequest[]>([]);
  const [outgoingReqs, setOutgoingReqs] = useState<FriendRequest[]>([]);
  const [blocked, setBlocked] = useState<FriendUser[]>([]);
  const [privacy, setPrivacy] = useState<any>(null);
  const [privacyDraft, setPrivacyDraft] = useState<any>(null);
  const [privacyLoading, setPrivacyLoading] = useState(false);
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyStatus, setPrivacyStatus] = useState<'idle'|'saving'|'saved'|'error'>('idle');
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const privacySaveSeq = useRef(0);
  const privacyRef = useRef<any>(null);
  useEffect(() => { privacyRef.current = privacy; }, [privacy]);
  const [typingUsers, setTypingUsers] = useState<Record<string, number>>({});
  const [selectedProfile, setSelectedProfile] = useState<any>(null);
  const [profileMode, setProfileMode] = useState<'view'|'edit'>('view');
  const [profileDraft, setProfileDraft] = useState<{ displayName: string; username: string; bio: string }>({ displayName: '', username: '', bio: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaveState, setProfileSaveState] = useState<'idle'|'saving'|'saved'|'error'>('idle');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const profileAvatarInputRef = useRef<HTMLInputElement>(null);
  const [recentConvs, setRecentConvs] = useState<Conversation[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRequestIds, setPendingRequestIds] = useState<Set<string>>(new Set());
  const [showGroupPanel, setShowGroupPanel] = useState(false);
  const [groupDetail, setGroupDetail] = useState<any>(null);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMembers, setNewGroupMembers] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const typingSentRef = useRef(0);
  const lastSyncRef = useRef<string>(new Date().toISOString());
  const lastSyncCursorRef = useRef<{ since?: string; sinceId?: string } | null>(null);

  // Calls (EARTH ONE signaling + LiveKit/WebRTC media transport)
  const [activeCall, setActiveCall] = useState<any>(null);
  const [incomingCall, setIncomingCall] = useState<any>(null);
  const [callAction, setCallAction] = useState<string | null>(null);
  const [callMediaNote, setCallMediaNote] = useState<string | null>(null);
  const [callDevices, setCallDevices] = useState<{ micEnabled: boolean; cameraEnabled: boolean; screenSharing: boolean }>({ micEnabled: true, cameraEnabled: true, screenSharing: false });
  const [callMinimized, setCallMinimized] = useState(false);
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const activeCallRef = useRef<any>(null);
  useEffect(() => { activeCallRef.current = activeCall; }, [activeCall]);
  const incomingCallRef = useRef<any>(null);
  useEffect(() => { incomingCallRef.current = incomingCall; }, [incomingCall]);
  const mediaSessionRef = useRef<ICallMediaSession | null>(null);
  const mediaJoinedCallIdRef = useRef<string | null>(null);
  const mediaTokenRef = useRef<string | null>(null);
  // 弱网看门狗 + 引擎自动切换：当前引擎、连接/重连计时、切换次数与冷却
  const mediaProviderRef = useRef<string>('');
  const mediaWatchdogRef = useRef<{ timer: ReturnType<typeof setInterval> | null; connectingSince: number; reconnectingSince: number; lastPhase: string }>({ timer: null, connectingSince: 0, reconnectingSince: 0, lastPhase: '' });
  const mediaSwitchRef = useRef<{ count: number; lastAt: number; switching: boolean }>({ count: 0, lastAt: 0, switching: false });
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [playbackRetryTick, setPlaybackRetryTick] = useState(0);
  const [mediaState, setMediaState] = useState<CallMediaState>({ phase: 'idle', canPlaybackAudio: false, participants: {} });
  const [callLogs, setCallLogs] = useState<CallLogEntry[]>([]);
  const [missedUnreadCount, setMissedUnreadCount] = useState(0);
  const [callCapabilities, setCallCapabilities] = useState<CallCapabilitiesSummary | null>(null);
  const [callsLoading, setCallsLoading] = useState(false);
  const [speakerMode, setSpeakerMode] = useState<'speaker' | 'earpiece'>('speaker');

  // Enhanced communication states: voice messages, reactions, quoted jump, in-chat search
  const QUICK_REACTIONS = ['👍', '❤️', '🔥', '👏', '✨', '😂'] as const;
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [highlightMsgId, setHighlightMsgId] = useState<string | null>(null);
  const msgElRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [inChatResults, setInChatResults] = useState<ChatMessage[]>([]);
  const [inChatSearching, setInChatSearching] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceSending, setVoiceSending] = useState(false);
  const voiceSessionRef = useRef<VoiceRecorderSession | null>(null);
  // 语音发送防重入锁（同步 ref，不等 React 重渲染），防双击/双触发发两次
  const voiceSendInFlightRef = useRef(false);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastQuickActionSeqRef = useRef(0);

  useEffect(() => {
    onMobileChatChange?.(mobileShowChat);
  }, [mobileShowChat, onMobileChatChange]);

  useEffect(() => {
    const onCloseChat = () => setMobileShowChat(false);
    window.addEventListener('one-messenger-close-chat', onCloseChat);
    return () => window.removeEventListener('one-messenger-close-chat', onCloseChat);
  }, []);

  useEffect(() => {
    if (directOpenSeq > 0) {
      setTab('chats');
      setMobileShowChat(true);
    }
  }, [directOpenSeq]);

  type PendingUpload = { id: string; file: File; name: string; size: number; mimeType: string; kind: 'image' | 'file' | 'audio'; previewUrl?: string; progress: number; status: 'queued' | 'uploading' | 'sending' | 'error' | 'done'; error?: string; uploadedAttachment?: any };
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [lightbox, setLightbox] = useState<{ items: { url: string; name: string }[]; index: number } | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [dlState, setDlState] = useState<Record<string, 'downloading' | 'error' | 'done'>>({});
  const pendingUploadsRef = useRef<PendingUpload[]>([]);
  useEffect(() => { pendingUploadsRef.current = pendingUploads; }, [pendingUploads]);
  useEffect(() => () => { for (const p of pendingUploadsRef.current) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl); }, []);

  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  const ALLOWED_MIME = new Set(['image/png','image/jpeg','image/gif','image/webp','audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','application/pdf','text/plain','application/zip','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
  const BLOCKED_EXTS = new Set(['.html','.htm','.svg','.xml','.js','.mjs','.cjs','.sh','.bat','.cmd','.ps1','.exe','.msi','.apk','.php','.jsp','.asp','.aspx']);
  const formatBytes = (n?: number) => {
    if (!n && n !== 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };
  const fileExt = (name: string) => { const m = /\.([a-zA-Z0-9]{1,10})$/.exec(name || ''); return m ? `.${m[1].toLowerCase()}` : ''; };
  const validateLocalFile = (file: File): string | null => {
    const ext = fileExt(file.name);
    if (ext && BLOCKED_EXTS.has(ext)) return '文件类型不允许';
    const mime = (file.type || '').toLowerCase().split(';')[0].trim();
    const allowedByMime = ALLOWED_MIME.has(mime) || (ext === '.docx' && mime === 'application/zip');
    const allowedByExt = ['.png','.jpg','.jpeg','.gif','.webp','.webm','.ogg','.oga','.m4a','.mp3','.wav','.pdf','.txt','.zip','.doc','.docx'].includes(ext);
    if (!allowedByMime && !allowedByExt) return '文件类型不允许';
    if (file.size > MAX_UPLOAD_BYTES) return '文件过大（最大 10MB）';
    if (file.size <= 0) return '空文件';
    return null;
  };
  const authFileUrl = (url: string) => {
    if (!url) return url;
    try {
      const base = getApiBase();
      const absolute = base && url.startsWith('/') ? (base + url) : url;
      return new URL(absolute, base || window.location.origin).toString();
    } catch { return url; }
  };
  const downloadAttachment = async (a: any) => {
    if (!a?.url) return;
    setDlState(s => ({ ...s, [a.id]: 'downloading' }));
    try {
      const res = await fetch(authFileUrl(`${a.url}?download=1`), { credentials: 'include' });
      if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error || '下载失败');
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href; link.download = a.name || 'file'; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setDlState(s => ({ ...s, [a.id]: 'done' }));
    } catch {
      setDlState(s => ({ ...s, [a.id]: 'error' }));
      setConnError('下载失败，可重试');
    }
  };

  const token = () => {
    try { return localStorage.getItem('earth_one_token') || ''; } catch { return ''; }
  };
  const authed = !!currentUser;

  const sorted = useMemo(() => {
    const q = convQuery.trim().toLowerCase();
    const filtered = [...conversations].filter(
      c => !q || c.name.toLowerCase().includes(q) || (c.lastMessage || '').toLowerCase().includes(q)
    );
    const pinned = (c: Conversation) => (c.id === 'conv_global' || c.type === 'global_channel' ? 1 : 0);
    return filtered.sort((a, b) => {
      const pa = pinned(a), pb = pinned(b);
      if (pa !== pb) return pb - pa; // keep main/global chat fixed at top
      return new Date(b.lastMessageAt || b.updatedAt || 0).getTime() - new Date(a.lastMessageAt || a.updatedAt || 0).getTime();
    });
  }, [conversations, convQuery]);

  const activeConv =
    conversations.find(c => c.id === activeConversationId) ||
    sorted.find(c => c.id === activeConversationId) ||
    conversations.find(c => c.id === 'conv_global' || c.type === 'global_channel') ||
    sorted[0] ||
    conversations[0];

  const api = async (path: string, init?: RequestInit) => {
    const headers: Record<string, string> = { ...(init?.headers as any || {}) };
    const tkn = token();
    if (tkn) headers.Authorization = `Bearer ${tkn}`;
    if (init?.body && !(init.body instanceof FormData) && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, { ...init, headers, credentials: 'include' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status, data });
    return data;
  };

  const fetchMessages = async (quiet = false, before?: string) => {
    if (!activeConv || !authed || inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (before) qs.set('before', before);
      const data = await api(`/api/conversations/${activeConv.id}/messages?${qs.toString()}`, { signal: controller.signal as any });
      const incoming: ChatMessage[] = data.messages || [];
      setHasMore(!!data.hasMore);
      setMessages(prev => {
        const byId = new Map<string, ChatMessage>();
        if (before) {
          for (const m of prev) byId.set(m.id, m);
          for (const m of incoming) byId.set(m.id, m); // server authoritative
        } else {
          for (const m of incoming) byId.set(m.id, m);
          // keep optimistic sending ones not yet acknowledged
          for (const m of prev) if ((m.status === 'sending' || pendingClientIds.current.has(m.id)) && !byId.has(m.id)) byId.set(m.id, m);
        }
        return Array.from(byId.values()).sort((a,b)=> {
          const ta = new Date(a.createdAt).getTime(), tb = new Date(b.createdAt).getTime();
          if (ta !== tb) return ta - tb; return String(a.id).localeCompare(String(b.id));
        });
      });
      setConnError(null);
      lastSyncRef.current = new Date().toISOString();
      if (getViewedConversationId() === activeConv.id) {
        clearConvNotifsLocal(activeConv.id);
        api(`/api/conversations/${activeConv.id}/read`, { method: 'POST' })
          .then((d: any) => { if (typeof d?.unreadNotificationCount === 'number') setNotifUnread(d.unreadNotificationCount); })
          .catch(() => {});
      }
    } catch (err: any) {
      if (!quiet) setConnError(err?.status === 401 ? '登录状态已失效。' : (err?.message || '消息加载失败'));
    } finally {
      clearTimeout(timeout);
      inFlightRef.current = false;
    }
  };

  const syncSince = async (notifyDelta = true) => {
    if (!authed) return;
    try {
      let cursor = lastSyncCursorRef.current || { since: lastSyncRef.current };
      let guard = 0;
      const viewed = getViewedConversationId();
      while (guard++ < 10) {
        const qs = new URLSearchParams({ limit: '100' });
        if (cursor.since) qs.set('since', cursor.since);
        if (cursor.sinceId) qs.set('sinceId', cursor.sinceId);
        const data = await api(`/api/messenger/sync?${qs.toString()}`);
        if (Array.isArray(data.conversations)) await onRefreshConversations?.();
        if (Array.isArray(data.messages) && data.messages.length) {
          setMessages(prev => {
            const map = new Map(prev.map(m => [m.id, m]));
            for (const m of data.messages as ChatMessage[]) {
              if (!activeConv?.id || m.conversationId === activeConv.id) map.set(m.id, m);
            }
            return Array.from(map.values()).sort((a,b)=> {
              const ta = new Date(a.createdAt).getTime(), tb = new Date(b.createdAt).getTime();
              if (ta !== tb) return ta - tb; return String(a.id).localeCompare(String(b.id));
            });
          });
          if (notifyDelta) {
            const convList = Array.isArray(data.conversations) ? data.conversations : conversationsRef.current;
            for (const m of data.messages as ChatMessage[]) {
              if (!m?.id || m.senderId === currentUser?.id || m.recalled) continue;
              if (viewed && m.conversationId === viewed) continue;
              const convMatch = convList.find((c: any) => c.id === m.conversationId);
              const previewText = m.content?.trim() || (m.attachments?.length ? '[附件消息]' : '新消息');
              dispatchIncomingBanner(
                {
                  id: m.id,
                  conversationId: m.conversationId,
                  senderId: m.senderId,
                  senderName: m.senderName || convMatch?.name || '联系人',
                  senderAvatar: m.senderAvatar || convMatch?.otherUser?.avatar || convMatch?.avatar,
                  conversationName: convMatch?.name || m.senderName || '会话',
                  preview: previewText.slice(0, 90),
                  createdAt: m.createdAt || new Date().toISOString(),
                  kind: 'message',
                },
                `msg:${m.id}`
              );
            }
          }
        }
        if (data.cursor) { cursor = { since: data.cursor.since || cursor.since, sinceId: data.cursor.sinceId }; lastSyncCursorRef.current = cursor; if (data.cursor.since) lastSyncRef.current = data.cursor.since; }
        else if (data.serverTime) { lastSyncRef.current = data.serverTime; lastSyncCursorRef.current = { since: data.serverTime }; }
        if (!data.hasMore) break;
      }
    } catch {}
  };

  const hideFixedCouple = (list: any[]) => {
    const meFixed = FIXED_COUPLE_NUMBERS.has(String((currentUser as any)?.memberNumber || (currentUser as any)?.earthId || ''));
    return meFixed ? list : list.filter(u => !isFixedCoupleEntry(u));
  };
  const loadFriends = async () => { try { const d = await api('/api/messenger/friends'); setFriends(hideFixedCouple(d.friends || [])); } catch {} };
  const loadRequests = async () => { try { const d = await api('/api/messenger/friend-requests'); setIncomingReqs(d.incoming||[]); setOutgoingReqs(d.outgoing||[]); } catch {} };
  const loadBlocked = async () => { try { const d = await api('/api/messenger/blocked'); setBlocked(d.blocked || []); } catch {} };

  const defaultPrivacy = () => ({
    profileVisibility: 'everyone',
    searchableByUsername: true,
    searchableById: true,
    searchableByDisplayName: true,
    friendRequestPolicy: 'everyone',
    showOnlineStatus: true,
    showLastActive: true,
    strangerMessagePolicy: 'everyone',
    readReceipts: true,
  });
  const normalizePrivacy = (p: any) => {
    const base = defaultPrivacy();
    const cur = p && typeof p === 'object' ? p : {};
    const out: any = { ...base, ...cur };
    const pv = ['everyone','friends','self'];
    const fr = ['everyone','mutual_group','none'];
    const sm = ['everyone','friends','mutual_group'];
    if (!pv.includes(out.profileVisibility)) out.profileVisibility = base.profileVisibility;
    if (!fr.includes(out.friendRequestPolicy)) out.friendRequestPolicy = base.friendRequestPolicy;
    if (!sm.includes(out.strangerMessagePolicy)) out.strangerMessagePolicy = base.strangerMessagePolicy;
    for (const k of ['searchableByUsername','searchableById','searchableByDisplayName','showOnlineStatus','showLastActive','readReceipts'] as const) out[k] = typeof out[k] === 'boolean' ? out[k] : (base as any)[k];
    return out;
  };
  const loadPrivacy = async () => {
    if (!authed) return;
    setPrivacyLoading(true);
    try {
      const d = await api('/api/messenger/privacy');
      const p = normalizePrivacy(d.privacy || d);
      setPrivacy(p);
      if (!privacySaving) setPrivacyDraft(p);
      setPrivacyError(null);
    } catch (e: any) {
      setPrivacyError(e?.message || 'Failed to load privacy settings');
    } finally { setPrivacyLoading(false); }
  };
  const savePrivacy = async (nextDraft?: any) => {
    const draft = normalizePrivacy(nextDraft || privacyDraft || privacy || defaultPrivacy());
    const seq = ++privacySaveSeq.current;
    setPrivacySaving(true); setPrivacyStatus('saving'); setPrivacyError(null);
    try {
      const d = await api('/api/messenger/privacy', { method: 'PUT', body: JSON.stringify(draft) });
      const saved = normalizePrivacy(d.privacy || d);
      if (seq !== privacySaveSeq.current) return;
      setPrivacy(saved); setPrivacyDraft(saved); setPrivacyStatus('saved');
      setTimeout(() => { if (privacySaveSeq.current === seq) setPrivacyStatus('idle'); }, 1500);
      void loadFriends(); void loadRequests(); void onRefreshConversations?.();
    } catch (e: any) {
      if (seq !== privacySaveSeq.current) return;
      setPrivacyStatus('error'); setPrivacyError(e?.message || 'Save failed');
    } finally { if (seq === privacySaveSeq.current) setPrivacySaving(false); }
  };
  const updatePrivacy = (patch: any) => {
    setPrivacyDraft((prev: any) => normalizePrivacy({ ...(prev || privacy || defaultPrivacy()), ...patch }));
    setPrivacyStatus('idle');
  };

  const loadRecent = async () => { try { const d = await api('/api/messenger/recent'); setRecentConvs(d.conversations || []); } catch {} };
  const defaultNotifPrefs = () => ({
    friendRequests: true,
    friendAccepted: true,
    groupEvents: true,
    messages: true,
    desktop: true,
    sound: false,
    dndEnabled: false,
    dndStart: '22:00',
    dndEnd: '08:00',
  });

  const normalizeNotifPrefs = (p: any) => {
    const base = defaultNotifPrefs();
    const cur = p && typeof p === 'object' ? p : {};
    const out: any = { ...base, ...cur };
    if (typeof out.friendAccepted !== 'boolean') out.friendAccepted = typeof cur.friendRequests === 'boolean' ? cur.friendRequests : base.friendAccepted;
    const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
    out.dndStart = typeof out.dndStart === 'string' && timeRe.test(out.dndStart.slice(0,5)) ? out.dndStart.slice(0,5) : base.dndStart;
    out.dndEnd = typeof out.dndEnd === 'string' && timeRe.test(out.dndEnd.slice(0,5)) ? out.dndEnd.slice(0,5) : base.dndEnd;
    return out;
  };

  const isDndActiveLocal = (prefs: any, now = new Date()) => {
    if (!prefs?.dndEnabled) return false;
    const parse = (v: string) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const start = parse(String(prefs.dndStart || '22:00'));
    const end = parse(String(prefs.dndEnd || '08:00'));
    if (start == null || end == null || start === end) return false;
    const cur = now.getHours() * 60 + now.getMinutes();
    return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
  };

  const ensureAudioUnlocked = async () => {
    try {
      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === 'suspended') await ctx.resume();
    } catch {}
  };

  const playNotifSound = async () => {
    try {
      if (!notifSoundRef.current) {
        const a = new Audio('/assets/notification.wav');
        a.preload = 'auto';
        a.volume = 0.6;
        notifSoundRef.current = a;
      }
      await notifSoundRef.current.play();
      return;
    } catch {}
    try {
      await ensureAudioUnlocked();
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      const now = ctx.currentTime;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      o.connect(g); g.connect(ctx.destination);
      o.start(now); o.stop(now + 0.19);
    } catch {}
  };

  const maybeAlertNotification = (n: any, alert?: any) => {
    if (!n || n.read) return;
    const prefs = notifPrefsRef.current || defaultNotifPrefs();
    // Server decides category enablement/push; client enforces local DND/timezone for alerts.
    if (alert && alert.categoryEnabled === false) return;
    const dndActive = isDndActiveLocal(prefs);
    const desktopAllowed = !!prefs.desktop && !dndActive && (alert ? alert.desktop !== false : true);
    const soundAllowed = !!prefs.sound && !dndActive && (alert ? alert.sound !== false : true);
    if (!desktopAllowed && !soundAllowed) return;
    // dedupe by notification id (prevents HTTP/WS or multi-path double alerts)
    const now = Date.now();
    const seen = notifAlertSeenRef.current;
    if (seen.has(n.id)) return;
    for (const [k, ts] of seen) if (now - ts > 120000) seen.delete(k);
    seen.set(n.id, now);
    // avoid duplicate reminder when user is actively viewing current conversation
    if (n.conversationId && n.conversationId === activeConvIdRef.current && document?.hasFocus?.() && !document.hidden) return;
    if (desktopAllowed) {
      try {
        const bridge = (window as any).earthOneDesktop;
        if (bridge?.showNotification) {
          const r = bridge.showNotification({ id: n.id, title: n.title || 'ONE', body: n.body || '', conversationId: n.conversationId || null, type: n.type || '' });
          if (r && typeof r.then === 'function') r.then((res: any) => { if (res && res.ok === false && (res.error === 'unsupported' || res.error === 'denied')) setNotice(lang==='ar'?'إذن إشعارات سطح المكتب غير متاح.':lang==='en'?'Desktop notification permission unavailable.':'桌面通知权限不可用。'); }).catch(()=>{});
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const isCall = n.type === 'call_invite';
          void showBackgroundLocalNotification({
            title: n.title || (isCall ? 'ONE 来电' : 'ONE 新消息'),
            body: n.body || '',
            tag: isCall && n.callId ? `call:${n.callId}` : n.conversationId ? `conv:${n.conversationId}` : `ntf:${n.id}`,
            isCall,
            requireInteraction: isCall,
            conversationId: n.conversationId || undefined,
            callId: n.callId || undefined,
            url: isCall
              ? `/?module=chat&incomingCall=1&callId=${encodeURIComponent(n.callId || '')}${n.conversationId ? `&conv=${encodeURIComponent(n.conversationId)}` : ''}`
              : `/?module=chat${n.conversationId ? `&conv=${encodeURIComponent(n.conversationId)}` : ''}`,
          });
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
          Notification.requestPermission().then(p => { if (p === 'denied') setNotice(lang==='ar'?'تم رفض إذن إشعارات سطح المكتب.':lang==='en'?'Desktop notification permission denied.':'桌面通知权限被拒绝。'); }).catch(()=>{});
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
          setNotice(lang==='ar'?'إذن إشعارات سطح المكتب غير متاح.':lang==='en'?'Desktop notification permission unavailable.':'桌面通知权限不可用。');
        }
      } catch {}
    }
    if (soundAllowed) void playNotifSound();
  };

  const loadNotifPrefs = async () => {
    if (!authed) return;
    setNotifPrefsLoading(true);
    try {
      const d = await api('/api/notifications/preferences');
      const p = normalizeNotifPrefs(d.preferences || d);
      setNotifPrefs(p);
      setNotifPrefsDraft((prev: any) => notifPrefsSaving ? prev : p);
      setNotifPrefsError(null);
    } catch (e: any) {
      setNotifPrefsError(e?.message || 'Failed to load preferences');
    } finally {
      setNotifPrefsLoading(false);
    }
  };

  const saveNotifPrefs = async (nextDraft?: any) => {
    const draft = normalizeNotifPrefs(nextDraft || notifPrefsDraft || notifPrefs || defaultNotifPrefs());
    const seq = ++notifPrefsSaveSeq.current;
    setNotifPrefsSaving(true);
    setNotifPrefsStatus('saving');
    setNotifPrefsError(null);
    try {
      const d = await api('/api/notifications/preferences', { method: 'PUT', body: JSON.stringify(draft) });
      const saved = normalizeNotifPrefs(d.preferences || d);
      // ignore stale responses
      if (seq !== notifPrefsSaveSeq.current) return;
      setNotifPrefs(saved);
      setNotifPrefsDraft(saved);
      setNotifPrefsStatus('saved');
      setTimeout(() => { if (notifPrefsSaveSeq.current === seq) setNotifPrefsStatus('idle'); }, 1500);
    } catch (e: any) {
      if (seq !== notifPrefsSaveSeq.current) return;
      setNotifPrefsStatus('error');
      setNotifPrefsError(e?.message || 'Save failed');
    } finally {
      if (seq === notifPrefsSaveSeq.current) setNotifPrefsSaving(false);
    }
  };

  const updateNotifPref = (patch: any) => {
    setNotifPrefsDraft((prev: any) => normalizeNotifPrefs({ ...(prev || notifPrefs || defaultNotifPrefs()), ...patch }));
    setNotifPrefsStatus('idle');
  };

  const loadNotifications = async (opts?: { append?: boolean; before?: string }) => {
    if (notifLoading) return;
    setNotifLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '20' });
      const before = opts?.before;
      if (before) qs.set('before', before);
      const d = await api(`/api/notifications?${qs.toString()}`);
      const list = Array.isArray(d.notifications) ? d.notifications : [];
      setNotifications(prev => opts?.append ? [...prev, ...list.filter((n:any)=>!prev.some(p=>p.id===n.id))] : list);
      setNotifUnread(typeof d.unreadCount === 'number' ? d.unreadCount : 0);
      setNotifHasMore(!!d.hasMore);
      setNotifNextBefore(d.nextBefore || null);
    } catch {}
    finally { setNotifLoading(false); }
  };

  const loadCallLogs = async () => {
    if (!authed) return;
    setCallsLoading(true);
    try {
      const d = await callApi.list();
      if (Array.isArray(d?.calls)) setCallLogs(d.calls);
      if (typeof d?.missedUnreadCount === 'number') setMissedUnreadCount(d.missedUnreadCount);
    } catch {}
    finally { setCallsLoading(false); }
  };

  const loadCallCapabilities = async () => {
    if (!authed) return;
    try {
      const d = await callApi.capabilities();
      if (d?.capabilities) setCallCapabilities(d.capabilities);
    } catch {}
  };

  const markMissedCallsSeen = async () => {
    if (!authed) return;
    try {
      await callApi.markMissedSeen();
      setMissedUnreadCount(0);
      setCallLogs((prev) => prev.map((c) => (c.unreadMissed ? { ...c, unreadMissed: false } : c)));
    } catch {}
  };

  useEffect(() => { if (authed) { void onRefreshConversations?.(); void loadFriends(); void loadRequests(); void loadBlocked(); void loadRecent(); void loadNotifications(); void loadNotifPrefs(); void loadPrivacy(); void loadCallLogs(); void loadCallCapabilities(); } }, [authed, currentUser?.id]);

  // Report combined live unread counters upward to Main Screen bottom nav & top navbar
  useEffect(() => {
    if (!authed) {
      onUnreadSummaryChangeRef.current?.({ totalUnreadMessages: 0, notifUnread: 0, missedCalls: 0, totalBadge: 0 });
      return;
    }
    const totalUnreadMessages = conversations.reduce((sum, c) => sum + Number((c as any).unreadCount || 0), 0);
    const nonMessageNotifs = notifications.filter((n) => !n.read && n.type !== 'message_new' && n.type !== 'call_missed').length;
    const totalBadge = Math.max(totalUnreadMessages + nonMessageNotifs, notifUnread) + missedUnreadCount;
    onUnreadSummaryChangeRef.current?.({
      totalUnreadMessages,
      notifUnread,
      missedCalls: missedUnreadCount,
      totalBadge,
    });
  }, [authed, conversations, notifications, notifUnread, missedUnreadCount]);

  // Real-time WebSocket (/ws) + resilient fallback sync & call polling
  useEffect(() => {
    if (!authed) { setWsStatus('off'); return; }
    let stopped = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    void syncSince(false);

    const pollCalls = async () => {
      if (stopped) return;
      try {
        const d = await callApi.list();
        const calls: any[] = Array.isArray(d?.calls) ? d.calls : [];
        setCallLogs(calls);
        if (typeof d?.missedUnreadCount === 'number') setMissedUnreadCount(d.missedUnreadCount);
        const curActive = activeCallRef.current;
        const curIncoming = incomingCallRef.current;
        if (curActive) {
          const updated = calls.find((c: any) => c.id === curActive.id);
          if (updated) {
            setActiveCall(updated);
            if (['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(updated.status)) {
              void cleanupCallMedia(updated.status);
              setTimeout(() => {
                setActiveCall((prev: any) => prev?.id === updated.id && ['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(prev.status) ? null : prev);
              }, 1500);
            }
          }
        } else {
          const resumable = calls.find(
            (c: any) =>
              !dismissedCallIdsRef.current.has(c.id) &&
              ((c.status === 'ringing' && c.initiatorId === currentUser?.id) ||
                (['connecting', 'active', 'reconnecting'].includes(c.status) && c.participants?.[currentUser?.id || '']?.status === 'joined'))
          );
          if (resumable) setActiveCall(resumable);
        }
        const ringingForMe = calls.find(
          (c: any) =>
            (c.status === 'ringing' || c.status === 'connecting') &&
            c.initiatorId !== currentUser?.id &&
            c.participants?.[currentUser?.id || '']?.status !== 'joined'
        );
        if (ringingForMe && (!curActive || curActive.id !== ringingForMe.id)) {
          setIncomingCall(ringingForMe);
        } else if (curIncoming) {
          const matched = calls.find((c: any) => c.id === curIncoming.id);
          if (!matched || ['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(matched.status)) {
            setIncomingCall(null);
          }
        }
      } catch {}
    };

    const connect = () => {
      if (stopped) return;
      if (wsRef.current && (wsRef.current.readyState === 0 || wsRef.current.readyState === 1)) return;
      if (reconnectRef.current) {
        clearTimeout(reconnectRef.current);
        reconnectRef.current = null;
      }
      setWsStatus('connecting');
      const tkn = token();
      const base = wsUrl('/ws');
      const url = tkn ? `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(tkn)}` : base;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setWsStatus('closed');
        return;
      }
      wsRef.current = ws;
      let lastPongAt = Date.now();

      ws.onopen = () => {
        if (stopped) { try { ws.close(); } catch {} return; }
        lastPongAt = Date.now();
        const wasReconnecting = reconnectAttemptRef.current > 0;
        reconnectAttemptRef.current = 0;
        setWsStatus('open');
        setConnError(null);
        if (wasReconnecting) {
          setNotice('网络已恢复，实时连接已重建');
          setTimeout(() => setNotice(n => n === '网络已恢复，实时连接已重建' ? null : n), 2500);
        }
        void syncSince();
        void onRefreshConversations?.();
        void loadNotifications();
        void loadFriends();
        void loadRequests();
        void pollCalls();
        try {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'active_conversation', conversationId: getViewedConversationId() }));
          }
        } catch {}
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (stopped || wsRef.current !== ws) return;
          if (Date.now() - lastPongAt > 42000) {
            try { ws.close(); } catch {}
            return;
          }
          if (ws.readyState === 1) {
            try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
          }
        }, 18000);
      };

      ws.onmessage = (ev) => {
        if (stopped) return;
        lastPongAt = Date.now();
        let msg: any;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        const type = msg?.type;
        if (!type || type === 'pong' || type === 'hello') return;

        if (type === 'presence') {
          setFriends(prev => prev.map(f => f.id === msg.userId ? { ...f, isOnline: !!msg.online, lastActiveAt: msg.lastActiveAt || f.lastActiveAt } : f));
          return;
        }
        if (type === 'typing') {
          if (msg.conversationId === activeConvIdRef.current && msg.userId && msg.userId !== currentUser?.id) {
            setTypingUsers(prev => ({ ...prev, [msg.userId]: msg.on ? Date.now() : 0 }));
          }
          return;
        }
        if (type === 'read') {
          if (msg.conversationId === activeConvIdRef.current && msg.userId) {
            setMessages(prev => prev.map(m => {
              const rb = Array.isArray(m.readBy) ? m.readBy : [];
              if (rb.includes(msg.userId)) return m;
              return { ...m, readBy: [...rb, msg.userId], status: m.senderId === currentUser?.id ? 'read' : m.status };
            }));
          }
          return;
        }
        if (type === 'message' && msg.message) {
          const incomingMsg: ChatMessage = msg.message;
          const targetCid = msg.conversationId || incomingMsg.conversationId;
          const viewed = getViewedConversationId();
          if (targetCid === activeConvIdRef.current) {
            setMessages(prev => {
              // 自己刚发的消息：广播可能抢在 HTTP 响应前到达。用 clientMsgId 命中乐观条目直接替换，
              // 而不是新增一条（否则响应回来再替换 tmp_ 条目就会出现两条一模一样的消息）
              const cid = incomingMsg.clientMsgId;
              let next: ChatMessage[];
              if (cid && prev.some(m => m.id === cid)) {
                pendingClientIds.current.delete(cid);
                next = prev.map(m => (m.id === cid ? incomingMsg : m));
              } else {
                const map = new Map(prev.map(m => [m.id, m]));
                map.set(incomingMsg.id, incomingMsg);
                next = Array.from(map.values());
              }
              return dedupeMessagesById(next).sort((a, b) => {
                const ta = new Date(a.createdAt).getTime(), tb = new Date(b.createdAt).getTime();
                if (ta !== tb) return ta - tb;
                return String(a.id).localeCompare(String(b.id));
              });
            });
            if (ws.readyState === 1 && incomingMsg.senderId !== currentUser?.id && viewed === targetCid) {
              clearConvNotifsLocal(targetCid);
              try { ws.send(JSON.stringify({ type: 'read', conversationId: targetCid })); } catch {}
            }
          }
          if (incomingMsg.senderId !== currentUser?.id && viewed !== targetCid) {
            const convMatch = conversationsRef.current.find(c => c.id === targetCid);
            const previewText = incomingMsg.content?.trim() || (incomingMsg.attachments?.length ? '[附件消息]' : '新消息');
            dispatchIncomingBanner(
              {
                id: incomingMsg.id,
                conversationId: targetCid,
                senderId: incomingMsg.senderId,
                senderName: incomingMsg.senderName || convMatch?.name || '联系人',
                senderAvatar: incomingMsg.senderAvatar || convMatch?.otherUser?.avatar || convMatch?.avatar,
                conversationName: msg.conversationName || convMatch?.name || incomingMsg.senderName || '会话',
                preview: previewText.slice(0, 90),
                createdAt: incomingMsg.createdAt || new Date().toISOString(),
                kind: 'message',
              },
              `msg:${incomingMsg.id}`
            );
            const prefs = notifPrefsRef.current;
            if (prefs?.sound && !isDndActiveLocal(prefs)) {
              void playNotifSound();
            }
          }
          void onRefreshConversations?.();
          return;
        }
        if (type === 'send_ack') {
          const cid = msg.clientMsgId;
          if (cid) pendingClientIds.current.delete(cid);
          if (msg.ok && msg.message) {
            setMessages(prev => {
              const replaced = prev.map(m => m.id === cid ? msg.message : m);
              const seen = new Set<string>();
              const deduped: ChatMessage[] = [];
              for (const m of replaced) {
                if (seen.has(m.id)) continue;
                seen.add(m.id);
                deduped.push(m);
              }
              return deduped;
            });
            void onRefreshConversations?.();
          } else if (!msg.ok && cid) {
            setMessages(prev => prev.map(m => m.id === cid ? { ...m, status: 'failed' } : m));
          }
          return;
        }
        if ((type === 'recall' || type === 'message_recalled') && (msg.messageId || msg.message?.id)) {
          const mid = msg.messageId || msg.message?.id;
          setMessages(prev => prev.map(m => m.id === mid ? { ...m, recalled: true, content: '消息已撤回', translatedContent: undefined, attachments: [], reactions: undefined } : m));
          void onRefreshConversations?.();
          return;
        }
        if (type === 'message_translated' && msg.message && (msg.messageId || msg.message.id)) {
          const mid = msg.messageId || msg.message.id;
          setMessages(prev => prev.map(m => (m.id === mid ? { ...m, ...msg.message } : m)));
          setTranslatingMsgIds(prev => { const n = { ...prev }; delete n[mid]; return n; });
          setBubbleTranslateErrors(prev => { const n = { ...prev }; delete n[mid]; return n; });
          return;
        }
        if (type === 'message_reaction' && msg.messageId) {
          setMessages(prev => prev.map(m => m.id === msg.messageId ? { ...m, reactions: msg.reactions && Object.keys(msg.reactions).length ? msg.reactions : undefined } : m));
          return;
        }
        if (type === 'conversation_updated' || type === 'conversation_created') {
          void onRefreshConversations?.();
          void loadRecent();
          return;
        }
        if (type === 'friend_request' || type === 'friend_request_updated') {
          void loadRequests();
          void loadFriends();
          void onRefreshConversations?.();
          return;
        }
        if (type === 'notification' && msg.notification) {
          const viewed = getViewedConversationId();
          const n = msg.notification;
          if (n.type === 'message_new' && n.conversationId && n.conversationId === viewed) {
            clearConvNotifsLocal(viewed);
            if (ws.readyState === 1) {
              try { ws.send(JSON.stringify({ type: 'read', conversationId: viewed })); } catch {}
            }
            return;
          }
          setNotifications(prev => [n, ...prev.filter(x => x.id !== n.id)]);
          if (typeof msg.unreadCount === 'number') {
            setNotifUnread(msg.unreadCount);
            void updateAppBadge(msg.unreadCount);
          }
          if (n.conversationId && n.type === 'message_new') {
            const msgKey = n.data?.messageId ? `msg:${n.data.messageId}` : `ntf:${n.id}`;
            dispatchIncomingBanner(
              {
                id: n.id,
                conversationId: n.conversationId,
                senderId: n.actorId,
                senderName: n.actorName || n.title || '联系人',
                senderAvatar: n.actorAvatar,
                conversationName: n.title || '会话',
                preview: (n.body || '发来了一条新消息').slice(0, 90),
                createdAt: n.createdAt || new Date().toISOString(),
                kind: 'message',
              },
              msgKey
            );
            void onRefreshConversations?.();
          } else if (n.type !== 'call_invite') {
            dispatchIncomingBanner(
              {
                id: n.id,
                conversationId: n.conversationId || 'conv_global',
                senderId: n.actorId,
                senderName: n.actorName || n.title || 'ONE',
                senderAvatar: n.actorAvatar,
                conversationName: n.title || '系统通知',
                preview: (n.body || '收到新通知').slice(0, 90),
                createdAt: n.createdAt || new Date().toISOString(),
                kind: 'notification',
              },
              `ntf:${n.id}`
            );
          }
          maybeAlertNotification(n, msg.alert);
          return;
        }
        if (type === 'notification_sync') {
          if (typeof msg.unreadCount === 'number') {
            setNotifUnread(msg.unreadCount);
            void updateAppBadge(msg.unreadCount);
          }
          if (msg.conversationId) clearConvNotifsLocal(msg.conversationId);
          void loadNotifications();
          return;
        }
        if (type === 'notification_prefs_sync' && msg.preferences) {
          setNotifPrefs(normalizeNotifPrefs(msg.preferences));
          return;
        }
        if (type === 'call_invite' && msg.call) {
          if (msg.call.initiatorId !== currentUser?.id) {
            setIncomingCall(msg.call);
            void ensureAudioUnlocked();
            if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) {
              const callerName = msg.call.initiatorName || '好友来电';
              const isVideo = msg.call.kind === 'video';
              void showBackgroundLocalNotification({
                title: isVideo ? `${callerName} 邀请你视频通话` : `${callerName} 邀请你语音通话`,
                body: '点击立即返回 ONE 接听通话',
                tag: `call:${msg.call.id}`,
                isCall: true,
                requireInteraction: true,
                conversationId: msg.call.conversationId || undefined,
                callId: msg.call.id,
                url: `/?module=chat&incomingCall=1&callId=${encodeURIComponent(msg.call.id)}${msg.call.conversationId ? `&conv=${encodeURIComponent(msg.call.conversationId)}` : ''}`,
              });
            }
          }
          void loadCallLogs();
          return;
        }
        if (type === 'call_accept' || type === 'call_state' || type === 'call_leave') {
          if (msg.call) {
            if (activeCallRef.current?.id === msg.call.id) setActiveCall(msg.call);
            if (incomingCallRef.current?.id === msg.call.id && msg.call.participants?.[currentUser?.id || '']?.status === 'joined') {
              setIncomingCall(null);
            }
          }
          if (type === 'call_leave') void loadCallLogs();
          return;
        }
        if (type === 'call_reject' || type === 'call_cancel' || type === 'call_end' || type === 'call_missed') {
          if (msg.call) {
            if (incomingCallRef.current?.id === msg.call.id) setIncomingCall(null);
            if (activeCallRef.current?.id === msg.call.id) {
              setActiveCall(msg.call);
              if (['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(msg.call.status)) {
                void cleanupCallMedia(msg.call.status);
                setTimeout(() => {
                  setActiveCall((prev: any) => prev?.id === msg.call.id && ['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(prev.status) ? null : prev);
                }, 1500);
              }
            }
          }
          void loadCallLogs();
          return;
        }
        if (type === 'call_signal' && msg.callId && msg.fromUserId && msg.signal) {
          // 对方弱网触发引擎切换：本端跟随切到同一引擎（双方必须在同一引擎才能互通）
          if (msg.signal.type === 'engine_switch' && (msg.signal.provider === 'livekit' || msg.signal.provider === 'webrtc') && activeCallRef.current?.id === msg.callId) {
            void performEngineSwitch(activeCallRef.current, msg.signal.provider);
            return;
          }
          if (mediaJoinedCallIdRef.current === msg.callId && mediaSessionRef.current?.handleRemoteSignal) {
            void mediaSessionRef.current.handleRemoteSignal(msg.fromUserId, msg.signal, msg.seq);
          }
          return;
        }
        if (type === 'call_audio' && msg.callId && msg.fromUserId && msg.pcm) {
          if (mediaJoinedCallIdRef.current === msg.callId && mediaSessionRef.current?.handleRemoteAudioFrame) {
            mediaSessionRef.current.handleRemoteAudioFrame(msg.fromUserId, msg.pcm, Number(msg.sampleRate) || 16000);
          }
          return;
        }
      };

      ws.onerror = () => {};
      ws.onclose = () => {
        if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
        if (wsRef.current === ws) wsRef.current = null;
        if (stopped) return;
        setWsStatus('closed');
        const delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectRef.current = setTimeout(connect, delay);
      };
    };

    connect();
    const syncTimer = setInterval(() => {
      if (stopped) return;
      if (wsRef.current?.readyState !== 1) void syncSince();
    }, 4500);
    const safetySyncTimer = setInterval(() => {
      if (stopped) return;
      void syncSince();
      void loadNotifications();
    }, 20000);
    const callTimer = setInterval(() => {
      if (stopped) return;
      if (wsRef.current?.readyState !== 1 || activeCallRef.current || incomingCallRef.current) {
        void pollCalls();
      }
    }, 3500);
    const resumeConnection = () => {
      if (stopped) return;
      void syncSince();
      void pollCalls();
      const cur = wsRef.current;
      if (!cur || cur.readyState >= 2) {
        reconnectAttemptRef.current = 0;
        connect();
      } else if (cur.readyState === 1) {
        try { cur.send(JSON.stringify({ type: 'ping' })); } catch {
          try { cur.close(); } catch {}
        }
      }
    };
    const onOnline = () => resumeConnection();
    const onVisibilityResume = () => {
      if (document.visibilityState === 'visible') resumeConnection();
    };
    const onPageShow = () => resumeConnection();
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onOnline);
    document.addEventListener('visibilitychange', onVisibilityResume);
    return () => {
      stopped = true;
      if (pingTimer) clearInterval(pingTimer);
      clearInterval(syncTimer);
      clearInterval(safetySyncTimer);
      clearInterval(callTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityResume);
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      try { wsRef.current?.close(); } catch {}
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, currentUser?.id]);


  // Desktop (Electron) notification click -> navigate to conversation
  useEffect(() => {
    const bridge = (window as any).earthOneDesktop;
    if (!bridge?.onNotificationClick) return;
    const off = bridge.onNotificationClick((data: any) => {
      try {
        if (data?.conversationId) {
          onSelectConversation(String(data.conversationId));
          setTab('chats');
        } else {
          setTab('notifs');
          void loadNotifications();
        }
      } catch {}
    });
    return () => { try { off && off(); } catch {} };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSelectConversation]);

  useEffect(() => {
    if (!authed) return;
    const syncActiveView = () => {
      const viewed = getViewedConversationId();
      if (wsRef.current?.readyState === 1) {
        try { wsRef.current.send(JSON.stringify({ type: 'active_conversation', conversationId: viewed })); } catch {}
      }
      if (viewed) {
        clearConvNotifsLocal(viewed);
        api(`/api/conversations/${viewed}/read`, { method: 'POST' })
          .then((d: any) => { if (typeof d?.unreadNotificationCount === 'number') setNotifUnread(d.unreadNotificationCount); })
          .catch(() => {});
      }
    };
    syncActiveView();
    const onVis = () => syncActiveView();
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, isVisible, drawerMode, activeConv?.id, mobileShowChat, tab]);

  useEffect(() => { if (activeConv?.id && authed) { setMessages([]); setHasMore(false); void fetchMessages(); } }, [activeConv?.id, authed]);
  const prevMsgLenRef = useRef(0);
  const prevActiveConvRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const convChanged = prevActiveConvRef.current !== activeConv?.id;
    const grew = messages.length > prevMsgLenRef.current;
    prevActiveConvRef.current = activeConv?.id;
    prevMsgLenRef.current = messages.length;
    if (convChanged) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
    } else if (grew) {
      // scroll to bottom for newly appended messages (keeps main chat view stable on refetch/sync without growth)
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeConv?.id]);

  const loadGroupDetail = async (id: string) => {
    try { const d = await api(`/api/conversations/${id}`); setGroupDetail(d.conversation || null); } catch { setGroupDetail(null); }
  };
  useEffect(() => { if (showGroupPanel && activeConv?.type === 'group') void loadGroupDetail(activeConv.id); }, [showGroupPanel, activeConv?.id]);

  // clear stale typing indicators
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      setTypingUsers(prev => {
        const next: any = {}; let changed = false;
        for (const [k,v] of Object.entries(prev)) { if (v && now - v < 5000) next[k]=v; else changed = true; }
        return changed ? next : prev;
      });
    }, 2000);
    return () => clearInterval(t);
  }, []);

  const sendTyping = (on: boolean) => {
    if (!activeConv || wsRef.current?.readyState !== 1) return;
    const now = Date.now();
    if (on && now - typingSentRef.current < 1500) return;
    typingSentRef.current = now;
    try { wsRef.current.send(JSON.stringify({ type: 'typing', conversationId: activeConv.id, on })); } catch {}
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv || !authed) return;
    if (!inputText.trim() && pendingUploads.length > 0) {
      await sendPendingUploads();
      return;
    }
    if (!inputText.trim() || isSending) return;
    const text = inputText.trim();
    const clientId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
    const optimistic: ChatMessage = {
      id: clientId, conversationId: activeConv.id, senderId: currentUser?.id || '', senderName: currentUser?.displayName || 'Me',
      senderAvatar: currentUser?.avatar || '', senderCountry: currentUser?.location?.countryCode || 'UN', content: text,
      createdAt: new Date().toISOString(), status: 'sending', readBy: [currentUser?.id || ''], deliveredTo: [], replyToId: replyTo?.id
    } as any;
    pendingClientIds.current.add(clientId);
    setMessages(prev => [...prev, optimistic]);
    setInputText('');
    setReplyTo(null);
    setIsSending(true);
    sendTyping(false);
    try {
      if (wsRef.current?.readyState === 1) {
        wsRef.current.send(JSON.stringify({
          type: 'send',
          conversationId: activeConv.id,
          content: text,
          clientMsgId: clientId,
          replyToId: optimistic.replyToId,
          autoTranslate,
          targetLanguage: targetTranslateLang,
          dialectProfile: targetTranslateLang,
          register: translateRegister,
        }));
        // ack handled by ws; fallback timeout
        setTimeout(() => {
          if (pendingClientIds.current.has(clientId)) {
            // fallback to HTTP if no ack
            (async () => {
              try {
                const data = await api(`/api/conversations/${activeConv.id}/messages`, {
                  method: 'POST',
                  body: JSON.stringify({
                    content: text,
                    replyToId: optimistic.replyToId,
                    targetLanguage: targetTranslateLang,
                    dialectProfile: targetTranslateLang,
                    register: translateRegister,
                    autoTranslate,
                    clientMsgId: clientId,
                  }),
                });
                pendingClientIds.current.delete(clientId);
                if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
              } catch { pendingClientIds.current.delete(clientId); setMessages(prev => prev.map(m => m.id === clientId ? { ...m, status: 'failed' } : m)); }
            })();
          }
        }, 5000);
      } else {
        const data = await api(`/api/conversations/${activeConv.id}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            content: text,
            replyToId: optimistic.replyToId,
            targetLanguage: targetTranslateLang,
            dialectProfile: targetTranslateLang,
            register: translateRegister,
            autoTranslate,
            clientMsgId: clientId,
          }),
        });
        pendingClientIds.current.delete(clientId);
        if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
        await onRefreshConversations?.();
      }
    } catch (err: any) {
      pendingClientIds.current.delete(clientId);
      setMessages(prev => prev.map(m => m.id === clientId ? { ...m, status: 'failed' } : m));
      setConnError(err?.message || '发送失败，请重试。');
      setInputText(text);
    } finally {
      setIsSending(false);
    }
    if (pendingUploads.length > 0) void sendPendingUploads();
  };

  const translateSingleMessage = async (msg: ChatMessage, overrideTarget?: string, overrideRegister?: 'natural' | 'formal' | 'colloquial') => {
    if (!activeConv || !msg?.id || !msg.content?.trim()) return;
    const target = overrideTarget || targetTranslateLang;
    const reg = overrideRegister || translateRegister;
    setTranslatingMsgIds(prev => ({ ...prev, [msg.id]: true }));
    setBubbleTranslateErrors(prev => { const n = { ...prev }; delete n[msg.id]; return n; });
    try {
      const data = await api(`/api/conversations/${activeConv.id}/messages/${msg.id}/translate`, {
        method: 'POST',
        body: JSON.stringify({ targetLanguage: target, dialectProfile: target, register: reg }),
      });
      if (data.success && data.message) {
        setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, ...data.message } : m)));
        setShowOriginalMap(prev => ({ ...prev, [msg.id]: false }));
      } else {
        setBubbleTranslateErrors(prev => ({ ...prev, [msg.id]: data.error || '翻译暂不可用，请重试。' }));
      }
    } catch (err: any) {
      setBubbleTranslateErrors(prev => ({ ...prev, [msg.id]: err?.message || '翻译请求失败，请检查网络或引擎密钥。' }));
    } finally {
      setTranslatingMsgIds(prev => { const n = { ...prev }; delete n[msg.id]; return n; });
    }
  };

  const speakBubbleText = (text: string, hint?: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const clean = text.trim();
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(clean);
      const lower = (hint || '').toLowerCase();
      if (/[\u0600-\u06FF]/.test(clean) || lower.includes('ar') || lower.includes('arabic')) {
        utt.lang = lower.includes('egypt') ? 'ar-EG' : lower.includes('gulf') ? 'ar-AE' : lower.includes('msa') ? 'ar-SA' : 'ar-JO';
      } else if (/[\u3040-\u30ff]/.test(clean) || lower.includes('ja')) {
        utt.lang = 'ja-JP';
      } else if (/[\u4e00-\u9fff]/.test(clean)) {
        utt.lang = lower.includes('yue') ? 'zh-HK' : 'zh-CN';
      } else if (lower.includes('fr')) {
        utt.lang = 'fr-FR';
      } else if (lower.includes('es')) {
        utt.lang = 'es-ES';
      } else if (lower.includes('ru')) {
        utt.lang = 'ru-RU';
      } else {
        utt.lang = 'en-US';
      }
      utt.rate = 0.96;
      window.speechSynthesis.speak(utt);
    } catch {}
  };

  const uploadOne = (file: File, convId: string, onProgress: (p: number) => void): Promise<any> => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/messenger/upload/stream');
    xhr.withCredentials = true;
    const tkn = token();
    if (tkn) xhr.setRequestHeader('Authorization', `Bearer ${tkn}`);
    xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
    xhr.setRequestHeader('x-mime-type', encodeURIComponent(file.type || 'application/octet-stream'));
    xhr.setRequestHeader('x-conversation-id', encodeURIComponent(convId));
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.max(1, Math.round((e.loaded / e.total) * 100))); };
    xhr.onerror = () => reject(new Error('上传失败，请检查网络'));
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && data.success && data.attachment) resolve(data.attachment);
        else reject(new Error(data.error || '上传失败'));
      } catch { reject(new Error('上传失败')); }
    };
    xhr.send(file);
  });

  const queueFiles = (files: FileList | File[]) => {
    if (!activeConv) return;
    const list = Array.from(files);
    const next: PendingUpload[] = [];
    for (const file of list) {
      const err = validateLocalFile(file);
      const mime = (file.type || '').toLowerCase();
      const isImg = mime.startsWith('image/') || ['.png','.jpg','.jpeg','.gif','.webp'].includes(fileExt(file.name));
      next.push({
        id: `pend_${Date.now()}_${Math.random().toString(36).slice(2,7)}`,
        file, name: file.name, size: file.size, mimeType: file.type || 'application/octet-stream',
        kind: isImg ? 'image' : 'file',
        previewUrl: isImg ? URL.createObjectURL(file) : undefined,
        progress: 0,
        status: err ? 'error' : 'queued',
        error: err || undefined,
      });
    }
    if (next.length) setPendingUploads(prev => [...prev, ...next]);
  };

  const removePending = (id: string) => {
    setPendingUploads(prev => {
      const p = prev.find(x => x.id === id);
      if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
      return prev.filter(x => x.id !== id);
    });
  };

  const sendPendingUploads = async () => {
    if (!activeConv || !authed || isUploading) return;
    const items = pendingUploads.filter(p => p.status !== 'done');
    if (!items.length) return;
    setIsUploading(true);
    try {
      for (const item of items) {
        if (item.status === 'error' && !item.uploadedAttachment) continue;
        try {
          let att = item.uploadedAttachment;
          if (!att) {
            setPendingUploads(prev => prev.map(p => p.id === item.id ? { ...p, status: 'uploading', progress: 1, error: undefined } : p));
            att = await uploadOne(item.file, activeConv.id, (p) => setPendingUploads(prev => prev.map(x => x.id === item.id ? { ...x, progress: p } : x)));
            setPendingUploads(prev => prev.map(p => p.id === item.id ? { ...p, uploadedAttachment: att, progress: 100 } : p));
          }
          setPendingUploads(prev => prev.map(p => p.id === item.id ? { ...p, status: 'sending', error: undefined } : p));
          const clientId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
          const optimistic: ChatMessage = {
            id: clientId, conversationId: activeConv.id, senderId: currentUser?.id || '', senderName: currentUser?.displayName || 'Me',
            senderAvatar: currentUser?.avatar || '', senderCountry: currentUser?.location?.countryCode || 'UN', content: '',
            createdAt: new Date().toISOString(), status: 'sending', readBy: [currentUser?.id || ''], deliveredTo: [], attachments: [att]
          } as any;
          pendingClientIds.current.add(clientId);
          setMessages(prev => [...prev, optimistic].sort((a,b)=>{ const ta=new Date(a.createdAt).getTime(), tb=new Date(b.createdAt).getTime(); if(ta!==tb) return ta-tb; return String(a.id).localeCompare(String(b.id)); }));
          const data = await api(`/api/conversations/${activeConv.id}/messages`, { method: 'POST', body: JSON.stringify({ content: '', attachments: [att], clientMsgId: clientId }) });
          pendingClientIds.current.delete(clientId);
          if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
          await onRefreshConversations?.();
          setPendingUploads(prev => prev.map(p => p.id === item.id ? { ...p, status: 'done', progress: 100 } : p));
        } catch (e: any) {
          setPendingUploads(prev => prev.map(p => p.id === item.id ? { ...p, status: 'error', error: e?.message || '发送失败' } : p));
          setConnError(e?.message || '上传/发送失败');
        }
      }
    } finally {
      setIsUploading(false);
      setPendingUploads(prev => {
        const keep = prev.filter(p => p.status !== 'done');
        const done = prev.filter(p => p.status === 'done');
        for (const p of done) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
        return keep;
      });
    }
  };

  const retryPending = (id: string) => {
    setPendingUploads(prev => prev.map(p => {
      if (p.id !== id) return p;
      // if upload already succeeded, retry only message send
      if (p.uploadedAttachment) return { ...p, status: 'queued', error: undefined };
      return { ...p, status: 'queued', error: undefined, progress: 0 };
    }));
    setTimeout(() => { void sendPendingUploads(); }, 0);
  };

  const doSearchUsers = async (queryOverride?: string) => {
    const q = (queryOverride !== undefined ? queryOverride : userSearch).trim();
    setSuggestedLoading(true);
    try {
      const url = q
        ? `/api/messenger/users/search?q=${encodeURIComponent(q)}`
        : `/api/messenger/users/search?suggested=1`;
      const d = await api(url);
      setSearchResults(hideFixedCouple(d.users || []));
    } catch (e: any) {
      setConnError(e?.message || '搜索失败');
    } finally {
      setSuggestedLoading(false);
    }
  };

  useEffect(() => {
    if (!authed || tab !== 'search') return;
    const t = setTimeout(() => { void doSearchUsers(); }, userSearch.trim() ? 220 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, userSearch, authed]);

  const doSearchMessages = async () => {
    if (!msgQuery.trim() && !msgSender && !msgConvId) { setMsgResults([]); return; }
    setMsgSearching(true);
    try {
      const qs = new URLSearchParams();
      if (msgQuery.trim()) qs.set('q', msgQuery.trim());
      if (msgSender) qs.set('senderId', msgSender);
      if (msgConvId) qs.set('conversationId', msgConvId);
      qs.set('limit', '50');
      const d = await api(`/api/messenger/messages/search?${qs.toString()}`);
      setMsgResults(d.messages || []);
    } catch (e: any) {
      setConnError(e?.message || '消息搜索失败');
    } finally {
      setMsgSearching(false);
    }
  };

  const sendFriendRequest = async (toUserId: string) => {
    if (pendingRequestIds.has(toUserId)) return;
    setPendingRequestIds(s=>new Set(s).add(toUserId));
    try {
      const res = await api('/api/messenger/friend-requests', { method: 'POST', body: JSON.stringify({ toUserId }) });
      if (res?.autoAccepted || res?.alreadyFriends) {
        setNotice(lang==='ar'?'أصبحتما أصدقاء الآن ويمكنكما الدردشة!':lang==='en'?'You are now friends — chat is ready!':'已是好友，可以聊天了');
        await Promise.all([loadRequests(), loadFriends(), onRefreshConversations?.(), loadRecent()]);
        if (res?.conversationId) {
          onSelectConversation(res.conversationId);
          setTab('chats');
          setMobileShowChat(true);
        }
      } else {
        setNotice(lang==='ar'?'تم إرسال طلب الصداقة':lang==='en'?'Friend request sent':'好友申请已发送，等待对方通过');
        await loadRequests();
      }
    } catch (e:any) {
      setConnError(e?.message || '发送失败');
    } finally {
      setPendingRequestIds(s=>{const n=new Set(s); n.delete(toUserId); return n;});
    }
  };
  const respondRequest = async (id: string, accept: boolean, openChatOnAccept = false) => {
    if (pendingRequestIds.has(id)) return;
    setPendingRequestIds(s=>new Set(s).add(id));
    try {
      const res = await api(`/api/messenger/friend-requests/${id}/respond`, { method: 'POST', body: JSON.stringify({ accept }) });
      setNotice(accept ? (lang==='ar'?'تم قبول طلب الصداقة ويمكنكم الدردشة الآن':lang==='en'?'Friend request accepted — start chatting!':'已同意好友申请，已自动创建私聊会话') : (lang==='ar'?'تم رفض طلب الصداقة':lang==='en'?'Friend request declined':'已拒绝好友申请'));
      await Promise.all([loadRequests(), loadFriends(), onRefreshConversations?.(), loadRecent()]);
      if (accept && res?.conversationId && (openChatOnAccept || incomingReqs.length <= 1)) {
        onSelectConversation(res.conversationId);
        setTab('chats');
        setMobileShowChat(true);
      }
    } catch (e:any) {
      setConnError(e?.message || '操作失败');
    } finally {
      setPendingRequestIds(s=>{const n=new Set(s); n.delete(id); return n;});
    }
  };
  const removeFriend = async (id: string) => { if(!window.confirm('确认删除好友？')) return; try { await api(`/api/messenger/friends/${id}`, { method: 'DELETE' }); setNotice('已删除好友'); await loadFriends(); await loadBlocked(); await loadRecent(); } catch (e:any) { setConnError(e?.message || '操作失败'); } };
  const blockUser = async (id: string) => { try { await api('/api/messenger/block', { method: 'POST', body: JSON.stringify({ userId: id }) }); await loadFriends(); await loadBlocked(); await onRefreshConversations?.(); } catch (e:any) { setConnError(e?.message || '操作失败'); } };
  const unblockUser = async (id: string) => { try { await api('/api/messenger/unblock', { method: 'POST', body: JSON.stringify({ userId: id }) }); await loadBlocked(); } catch (e:any) { setConnError(e?.message || '操作失败'); } };
  const openDirect = async (uid: string) => { try { const d = await api('/api/conversations/direct', { method: 'POST', body: JSON.stringify({ targetUserId: uid }) }); await onRefreshConversations?.(); await loadRecent(); if (d.conversation?.id) onSelectConversation(d.conversation.id); setTab('chats'); setMobileShowChat(true); } catch (e:any) { setConnError(e?.message || '无法创建会话'); } };
  const openProfile = async (uid: string) => {
    try {
      const d = await api(`/api/messenger/profile/${uid}`);
      setSelectedProfile(d);
      const u = d.user || {};
      setProfileDraft({ displayName: u.displayName || '', username: u.username || '', bio: u.bio || '' });
      setProfileMode('view');
      setProfileSaveState('idle'); setProfileError(null); setAvatarPreview(null);
    } catch (e:any) { setConnError(e?.message || '无法加载资料'); }
  };

  const openMyProfile = async () => {
    try {
      const d = await api('/api/messenger/profile/me');
      const profile = { user: d.user, isSelf: true, isFriend: false, blocked: false, pendingRequest: null };
      setSelectedProfile(profile);
      setProfileDraft({ displayName: d.user?.displayName || '', username: d.user?.username || '', bio: d.user?.bio || '' });
      setProfileMode('view');
      setProfileSaveState('idle'); setProfileError(null); setAvatarPreview(null);
    } catch (e:any) { setConnError(e?.message || '无法加载资料'); }
  };

  const saveMyProfile = async () => {
    if (!selectedProfile?.isSelf) return;
    setProfileSaving(true); setProfileSaveState('saving'); setProfileError(null);
    try {
      const payload = { displayName: profileDraft.displayName.trim(), username: profileDraft.username.trim(), bio: profileDraft.bio };
      const d = await api('/api/messenger/profile/update', { method: 'POST', body: JSON.stringify(payload) });
      const u = d.user;
      setSelectedProfile((p:any)=> p ? ({...p, user: u, isSelf: true}) : p);
      setProfileDraft({ displayName: u?.displayName || '', username: u?.username || '', bio: u?.bio || '' });
      setProfileMode('view');
      setProfileSaveState('saved');
      if (onUserUpdate && u) onUserUpdate(u);
      setNotice(lang==='ar'?'تم حفظ الملف الشخصي':lang==='en'?'Profile saved':'资料已保存');
      void onRefreshConversations?.(); void loadFriends(); void loadRecent();
      // update local message sender snapshots for self
      if (currentUser?.id) setMessages(prev => prev.map(m => m.senderId === currentUser.id ? { ...m, senderName: u?.displayName || m.senderName, senderAvatar: u?.avatar || m.senderAvatar } : m));
      setTimeout(()=>setProfileSaveState('idle'), 1500);
    } catch (e:any) {
      setProfileSaveState('error'); setProfileError(e?.message || 'Save failed');
    } finally { setProfileSaving(false); }
  };

  const onPickAvatar = async (file?: File | null) => {
    if (!file || !selectedProfile?.isSelf) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) { setProfileError(lang==='ar'?'يسمح فقط JPG/PNG/WebP':lang==='en'?'Only JPG, PNG, WebP allowed':'仅支持 JPG/PNG/WebP'); setProfileSaveState('error'); return; }
    if (file.size > 2*1024*1024) { setProfileError(lang==='ar'?'الحد الأقصى للصورة 2MB':lang==='en'?'Avatar max 2MB':'头像最大 2MB'); setProfileSaveState('error'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      setAvatarPreview(dataUrl);
      setAvatarUploading(true); setProfileError(null);
      try {
        const b64 = dataUrl.split(',')[1] || '';
        const d = await api('/api/messenger/profile/avatar', { method: 'POST', body: JSON.stringify({ name: file.name, mimeType: file.type, dataBase64: b64 }) });
        const u = d.user;
        setSelectedProfile((p:any)=> p ? ({...p, user: u, isSelf: true}) : p);
        if (onUserUpdate && u) onUserUpdate(u);
        setNotice(lang==='ar'?'تم تحديث الصورة':lang==='en'?'Avatar updated':'头像已更新');
        void onRefreshConversations?.(); void loadFriends();
        if (currentUser?.id) setMessages(prev => prev.map(m => m.senderId === currentUser.id ? { ...m, senderAvatar: u?.avatar || m.senderAvatar, senderName: u?.displayName || m.senderName } : m));
      } catch (e:any) {
        setProfileError(e?.message || 'Upload failed'); setProfileSaveState('error');
      } finally { setAvatarUploading(false); }
    };
    reader.onerror = () => { setProfileError('Failed to read image'); setProfileSaveState('error'); };
    reader.readAsDataURL(file);
  };

  const resetAvatar = async () => {
    if (!selectedProfile?.isSelf) return;
    setAvatarUploading(true); setProfileError(null);
    try {
      const d = await api('/api/messenger/profile/avatar', { method: 'DELETE' });
      const u = d.user;
      setSelectedProfile((p:any)=> p ? ({...p, user: u, isSelf: true}) : p);
      setAvatarPreview(null);
      if (onUserUpdate && u) onUserUpdate(u);
      void onRefreshConversations?.(); void loadFriends();
      if (currentUser?.id) setMessages(prev => prev.map(m => m.senderId === currentUser.id ? { ...m, senderAvatar: u?.avatar || m.senderAvatar } : m));
    } catch (e:any) { setProfileError(e?.message || 'Failed'); setProfileSaveState('error'); }
    finally { setAvatarUploading(false); }
  };

  const retrySend = async (msg: ChatMessage) => {
    if (!activeConv || !authed) return;
    const text = msg.content || '';
    const attachments = msg.attachments;
    const replyToId = msg.replyToId;
    // remove failed bubble and resend
    setMessages(prev => prev.filter(m => m.id !== msg.id));
    const clientId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
    const optimistic: ChatMessage = {
      id: clientId, conversationId: activeConv.id, senderId: currentUser?.id || '', senderName: currentUser?.displayName || 'Me',
      senderAvatar: currentUser?.avatar || '', senderCountry: currentUser?.location?.countryCode || 'UN', content: text,
      createdAt: new Date().toISOString(), status: 'sending', readBy: [currentUser?.id || ''], deliveredTo: [], replyToId, attachments
    } as any;
    pendingClientIds.current.add(clientId);
    setMessages(prev => [...prev, optimistic].sort((a,b)=> new Date(a.createdAt).getTime()-new Date(b.createdAt).getTime()));
    try {
      if (wsRef.current?.readyState === 1) {
        wsRef.current.send(JSON.stringify({ type: 'send', conversationId: activeConv.id, content: text, clientMsgId: clientId, replyToId, attachments }));
        setTimeout(async () => {
          if (pendingClientIds.current.has(clientId)) {
            try {
              const data = await api(`/api/conversations/${activeConv.id}/messages`, { method: 'POST', body: JSON.stringify({ content: text, replyToId, attachments, clientMsgId: clientId }) });
              pendingClientIds.current.delete(clientId);
              if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
              await onRefreshConversations?.();
            } catch {
              pendingClientIds.current.delete(clientId);
              setMessages(prev => prev.map(m => m.id === clientId ? { ...m, status: 'failed' } : m));
              setConnError('重试失败，请检查网络后再试。');
            }
          }
        }, 5000);
      } else {
        const data = await api(`/api/conversations/${activeConv.id}/messages`, { method: 'POST', body: JSON.stringify({ content: text, replyToId, attachments, clientMsgId: clientId }) });
        pendingClientIds.current.delete(clientId);
        if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
        await onRefreshConversations?.();
      }
    } catch {
      pendingClientIds.current.delete(clientId);
      setMessages(prev => prev.map(m => m.id === clientId ? { ...m, status: 'failed' } : m));
      setConnError('重试失败，请检查网络后再试。');
    }
  };

  const recallMessage = async (msg: ChatMessage) => { try { await api(`/api/conversations/${msg.conversationId}/messages/${msg.id}/recall`, { method: 'POST' }); } catch (e:any) { setConnError(e?.message || '撤回失败'); } };
  const deleteForMe = async (msg: ChatMessage) => { try { await api(`/api/conversations/${msg.conversationId}/messages/${msg.id}/delete`, { method: 'POST' }); setMessages(prev => prev.filter(m => m.id !== msg.id)); } catch (e:any) { setConnError(e?.message || '删除失败'); } };

  const toggleReaction = async (msg: ChatMessage, emoji: string) => {
    setReactionPickerMsgId(null);
    const uid = currentUser?.id;
    if (!uid || !msg?.id) return;
    // Optimistic reaction update
    setMessages(prev => prev.map(m => {
      if (m.id !== msg.id) return m;
      const cur: Record<string, string[]> = { ...(m.reactions || {}) };
      const list = Array.isArray(cur[emoji]) ? [...cur[emoji]] : [];
      const i = list.indexOf(uid);
      if (i >= 0) list.splice(i, 1);
      else list.push(uid);
      if (list.length) cur[emoji] = list;
      else delete cur[emoji];
      return { ...m, reactions: Object.keys(cur).length ? cur : undefined };
    }));
    if (wsRef.current?.readyState === 1) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'react', conversationId: msg.conversationId, messageId: msg.id, emoji }));
        return;
      } catch {}
    }
    try {
      const d = await api(`/api/conversations/${msg.conversationId}/messages/${msg.id}/react`, { method: 'POST', body: JSON.stringify({ emoji }) });
      if (d?.reactions) {
        setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, reactions: Object.keys(d.reactions).length ? d.reactions : undefined } : m));
      }
    } catch (e: any) {
      setConnError(e?.message || '回应失败');
    }
  };

  const scrollToMessage = (messageId: string) => {
    const el = msgElRefs.current[messageId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightMsgId(messageId);
    setTimeout(() => setHighlightMsgId(cur => cur === messageId ? null : cur), 1800);
  };

  const runInChatSearch = async (queryText: string) => {
    const q = queryText.trim();
    if (!activeConv?.id || !q) { setInChatResults([]); return; }
    setInChatSearching(true);
    try {
      const d = await api(`/api/conversations/${activeConv.id}/search?q=${encodeURIComponent(q)}`);
      setInChatResults(Array.isArray(d.messages) ? d.messages : []);
    } catch {
      setInChatResults([]);
    } finally {
      setInChatSearching(false);
    }
  };

  const stopVoiceRecordingCleanup = () => {
    if (voiceTimerRef.current) { clearInterval(voiceTimerRef.current); voiceTimerRef.current = null; }
    try { voiceSessionRef.current?.cancel(); } catch {}
    voiceSessionRef.current = null;
    setIsRecordingVoice(false);
    setVoiceSeconds(0);
    setVoiceLevel(0);
  };

  const startVoiceRecording = async () => {
    if (!activeConv || !authed || isRecordingVoice || voiceSending) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setConnError('当前浏览器不支持语音录制');
      return;
    }
    try {
      const session = await startClearVoiceRecorder({
        onLevel: (lvl) => setVoiceLevel(lvl),
      });
      voiceSessionRef.current = session;
      setIsRecordingVoice(true);
      setVoiceSeconds(0);
      setVoiceLevel(0);
      voiceTimerRef.current = setInterval(() => {
        setVoiceSeconds(s => s + 1);
      }, 1000);
    } catch (e: any) {
      setConnError(friendlyMediaError(e));
      stopVoiceRecordingCleanup();
    }
  };

  const sendVoiceRecording = async () => {
    // 防重入：双击/双触发时第二次直接返回，避免同一段语音上传两次、发两条消息
    if (voiceSendInFlightRef.current) return;
    const session = voiceSessionRef.current;
    const conv = activeConv;
    if (!session || !conv) { stopVoiceRecordingCleanup(); return; }
    voiceSendInFlightRef.current = true;
    // 先把 session ref 置空再 await，防止等待期间再次进入拿到同一个 session
    voiceSessionRef.current = null;
    const fallbackDuration = Math.max(1, voiceSeconds);
    if (voiceTimerRef.current) { clearInterval(voiceTimerRef.current); voiceTimerRef.current = null; }
    setVoiceSending(true);
    try {
      const recorded = await session.stopAndFinalize();
      setIsRecordingVoice(false);
      setVoiceSeconds(0);
      setVoiceLevel(0);
      if (!recorded || !recorded.file.size) { setVoiceSending(false); return; }
      const att = await uploadOne(recorded.file, conv.id, () => {});
      att.durationSec = Math.max(fallbackDuration, recorded.durationSec);
      const clientId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
      const optimistic: ChatMessage = {
        id: clientId, conversationId: conv.id, senderId: currentUser?.id || '', senderName: currentUser?.displayName || 'Me',
        senderAvatar: currentUser?.avatar || '', senderCountry: currentUser?.location?.countryCode || 'UN', content: '',
        createdAt: new Date().toISOString(), status: 'sending', readBy: [currentUser?.id || ''], deliveredTo: [], attachments: [att]
      } as any;
      pendingClientIds.current.add(clientId);
      setMessages(prev => [...prev, optimistic]);
      const data = await api(`/api/conversations/${conv.id}/messages`, { method: 'POST', body: JSON.stringify({ content: '', attachments: [att], clientMsgId: clientId }) });
      pendingClientIds.current.delete(clientId);
      if (data.success && data.message) setMessages(prev => replaceOptimisticMessage(prev, clientId, data.message));
      await onRefreshConversations?.();
    } catch (e: any) {
      setConnError(e?.message || '语音发送失败');
      stopVoiceRecordingCleanup();
    } finally {
      voiceSendInFlightRef.current = false;
      setVoiceSending(false);
    }
  };
  const clearConversationForMe = async () => {
    if (!activeConv) return;
    if (!window.confirm(lang==='ar'?'سيؤدي هذا إلى إزالة سجل هذه المحادثة من عرضك فقط (وليس للطرف الآخر). هل تريد المتابعة؟':lang==='en'?'This will remove this conversation history from your view only (not for others). Continue?':'这将仅从你的视图中清除此会话记录（不会删除对方记录）。继续吗？')) return;
    try {
      await api(`/api/conversations/${activeConv.id}/clear`, { method: 'POST' });
      setMessages([]);
      setNotice(lang==='ar'?'تم مسح سجلك لهذه المحادثة':lang==='en'?'Cleared your view of this conversation':'已清除你对此会话的记录');
      void onRefreshConversations?.();
    } catch (e:any) { setConnError(e?.message || '清除失败'); }
  };
  const createGroup = async () => {
    if (!newGroupName.trim() || newGroupMembers.length === 0) { setConnError('请填写群名称并选择至少1位成员'); return; }
    try {
      const d = await api('/api/conversations/group', { method: 'POST', body: JSON.stringify({ name: newGroupName.trim(), memberIds: newGroupMembers }) });
      await onRefreshConversations?.();
      if (d.conversation?.id) { onSelectConversation(d.conversation.id); setTab('chats'); setMobileShowChat(true); }
      setShowCreateGroup(false); setNewGroupName(''); setNewGroupMembers([]); setNotice('群聊已创建');
    } catch (e:any) { setConnError(e?.message || '创建群聊失败'); }
  };

  const typingNames = useMemo(() => {
    if (!activeConv) return '';
    const ids = Object.entries(typingUsers).filter(([,v]) => v).map(([k]) => k);
    if (!ids.length) return '';
    return ids.map(id => storeNameFor(id)).join(', ');
  }, [typingUsers, activeConv, friends, conversations]);
  function storeNameFor(id: string) {
    const f = friends.find(x=>x.id===id) || searchResults.find(x=>x.id===id);
    if (f) return f.displayName;
    const c = conversations.find(c => c.otherUser?.id === id);
    return c?.otherUser?.displayName || c?.name || 'Someone';
  }


  const renameGroupAction = async () => {
    if (!activeConv || activeConv.type !== 'group') return;
    const name = window.prompt('新群名称 / New group name', activeConv.name);
    if (!name || !name.trim()) return;
    try { const d = await api(`/api/conversations/${activeConv.id}/rename`, { method: 'POST', body: JSON.stringify({ name: name.trim() }) }); await onRefreshConversations?.(); await loadGroupDetail(activeConv.id); setNotice('群名称已更新'); } catch (e:any) { setConnError(e?.message || '修改失败'); }
  };
  const changeGroupAvatar = async () => {
    if (!activeConv || activeConv.type !== 'group') return;
    const avatar = window.prompt('群头像 URL', (activeConv as any).avatar || '');
    if (avatar === null) return;
    try { await api(`/api/conversations/${activeConv.id}/rename`, { method: 'POST', body: JSON.stringify({ avatar }) }); await onRefreshConversations?.(); await loadGroupDetail(activeConv.id); setNotice('群头像已更新'); } catch (e:any) { setConnError(e?.message || '修改失败'); }
  };
  const inviteMembers = async () => {
    if (!activeConv || activeConv.type !== 'group') return;
    const ids = window.prompt('邀请成员用户ID（逗号分隔）');
    const addIds = (ids||'').split(',').map(s=>s.trim()).filter(Boolean);
    if (!addIds.length) return;
    try { await api(`/api/conversations/${activeConv.id}/members`, { method: 'POST', body: JSON.stringify({ addIds }) }); await onRefreshConversations?.(); await loadGroupDetail(activeConv.id); setNotice('已邀请成员'); } catch (e:any) { setConnError(e?.message || '邀请失败'); }
  };
  const removeMember = async (uid: string) => {
    if (!activeConv || activeConv.type !== 'group') return;
    if (!window.confirm('移除该成员？')) return;
    try { await api(`/api/conversations/${activeConv.id}/members`, { method: 'POST', body: JSON.stringify({ removeIds: [uid] }) }); await onRefreshConversations?.(); await loadGroupDetail(activeConv.id); setNotice('成员已移除'); } catch (e:any) { setConnError(e?.message || '移除失败'); }
  };
  const toggleAdmin = async (uid: string, makeAdmin: boolean) => {
    if (!activeConv || activeConv.type !== 'group' || !groupDetail) return;
    const current: string[] = groupDetail.adminIds || [];
    const next = makeAdmin ? Array.from(new Set([...current, uid])) : current.filter(x => x !== uid);
    try { await api(`/api/conversations/${activeConv.id}/admins`, { method: 'POST', body: JSON.stringify({ adminIds: next }) }); await loadGroupDetail(activeConv.id); await onRefreshConversations?.(); setNotice('管理员权限已更新'); } catch (e:any) { setConnError(e?.message || '更新失败'); }
  };
  const transferOwner = async (uid: string) => {
    if (!activeConv || activeConv.type !== 'group') return;
    if (!window.confirm('确认转让群主？此操作将变更管理权限。')) return;
    try { await api(`/api/conversations/${activeConv.id}/transfer-owner`, { method: 'POST', body: JSON.stringify({ newOwnerId: uid }) }); await loadGroupDetail(activeConv.id); await onRefreshConversations?.(); setNotice('群主已转让'); } catch (e:any) { setConnError(e?.message || '转让失败'); }
  };
  const leaveGroupAction = async () => {
    if (!activeConv || activeConv.type !== 'group') return;
    if (!window.confirm('确认退出该群聊？')) return;
    try { await api(`/api/conversations/${activeConv.id}/leave`, { method: 'POST' }); setShowGroupPanel(false); setGroupDetail(null); await onRefreshConversations?.(); setNotice('已退出群聊'); } catch (e:any) { setConnError(e?.message || '退出失败'); }
  };


  const markNotifRead = async (id: string) => {
    try {
      const d = await api(`/api/notifications/${id}/read`, { method: 'POST' });
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true, readAt: d.notification?.readAt || new Date().toISOString() } : n));
      if (typeof d.unreadCount === 'number') setNotifUnread(d.unreadCount);
    } catch {}
  };
  const markAllNotifsRead = async () => {
    try { const d = await api('/api/notifications/read-all', { method: 'POST' }); setNotifications(prev => prev.map(n => ({ ...n, read: true, readAt: n.readAt || new Date().toISOString() }))); if (typeof d.unreadCount === 'number') setNotifUnread(d.unreadCount); } catch {}
  };
  const deleteNotif = async (id: string) => {
    try { const d = await api(`/api/notifications/${id}`, { method: 'DELETE' }); setNotifications(prev => prev.filter(n => n.id !== id)); if (typeof d.unreadCount === 'number') setNotifUnread(d.unreadCount); } catch {}
  };
  const openNotification = async (n: any) => {
    if (!n.read) void markNotifRead(n.id);
    if (n.type === 'call_missed') {
      setTab('calls');
      setMobileShowChat(false);
      void loadCallLogs();
      return;
    }
    if (n.type === 'call_invite') {
      const cid = n.data?.callId;
      if (cid) { try { const d = await callApi.get(cid); if (d?.call) setIncomingCall(d.call); } catch { setIncomingCall({ id: cid, kind: n.data?.kind, scope: n.data?.scope, status: 'ringing', conversationId: n.conversationId || n.data?.conversationId }); } }
      else if (n.conversationId) {
        clearConvNotifsLocal(n.conversationId);
        onSelectConversation(n.conversationId);
        setTab('chats');
        setMobileShowChat(true);
      }
      return;
    }
    if (n.conversationId) {
      clearConvNotifsLocal(n.conversationId);
      api(`/api/conversations/${n.conversationId}/read`, { method: 'POST' })
        .then((d: any) => { if (typeof d?.unreadNotificationCount === 'number') setNotifUnread(d.unreadNotificationCount); })
        .catch(() => {});
      onSelectConversation(n.conversationId);
      setTab('chats');
      setMobileShowChat(true);
      return;
    }
    if (n.type === 'friend_request') { setTab('requests'); void loadRequests(); return; }
    if (n.type === 'friend_accepted' || n.type === 'account_security') {
      if (n.actorId || n.targetUserId) { await openProfile(n.actorId || n.targetUserId); }
      return;
    }
    if (n.type === 'group_invite' || n.type === 'group_member_joined' || n.type === 'group_member_left' || n.type === 'group_admin_changed' || n.type === 'group_owner_transferred') {
      if (n.conversationId) { onSelectConversation(n.conversationId); setTab('chats'); setMobileShowChat(true); }
      return;
    }
    if (n.actorId) { await openProfile(n.actorId); }
  };

  // ---- Calls (EARTH ONE signaling + LiveKit / WebRTC media) ----
  const formatDuration = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  useEffect(() => {
    if (!activeCall || ['ended', 'rejected', 'missed', 'busy', 'failed', 'canceled'].includes(activeCall.status)) {
      setCallElapsedSec(0);
      return;
    }
    if (activeCall.status !== 'active' && mediaState.phase !== 'connected') {
      setCallElapsedSec(0);
      return;
    }
    const baseMs = activeCall.startedAt ? new Date(activeCall.startedAt).getTime() : Date.now();
    const tick = () => setCallElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [activeCall?.id, activeCall?.status, activeCall?.startedAt, mediaState.phase]);

  const callErrorText = (e: any) => {
    const msg = String(e?.body?.error || e?.message || e || '');
    if (msg === 'BUSY') return lang==='ar'?'أنت في مكالمة حالياً':lang==='en'?'You are already in a call':'你当前正在通话中';
    if (msg === 'TARGET_BUSY') return lang==='ar'?'المستخدم مشغول':lang==='en'?'User is busy':'对方正在通话中';
    if (msg === 'MEDIA_NOT_CONFIGURED') return lang==='ar'?'خادم الوسائط غير مُعد (محظور)':lang==='en'?'Media server not configured (blocked)':'媒体服务未配置（BLOCKED）';
    if (msg === 'MEDIA_SDK_UNAVAILABLE') return lang==='ar'?'حزمة وسائط الخادم غير متوفرة (محظور)':lang==='en'?'Media SDK unavailable (blocked)':'媒体 SDK 不可用（BLOCKED）';
    return msg || (lang==='ar'?'فشل إجراء المكالمة':lang==='en'?'Call action failed':'通话操作失败');
  };
  const callStatusLabel = (st?: string) => {
    const m: Record<string,string> = { ringing: lang==='ar'?'يرن…':lang==='en'?'Ringing…':'呼叫中…', connecting: lang==='ar'?'جارٍ الاتصال…':lang==='en'?'Connecting…':'连接中…', active: lang==='ar'?'نشطة':lang==='en'?'Active':'通话中', reconnecting: lang==='ar'?'إعادة الاتصال…':lang==='en'?'Reconnecting…':'重连中…', ended: lang==='ar'?'انتهت':lang==='en'?'Ended':'已结束', rejected: lang==='ar'?'مرفوضة':lang==='en'?'Rejected':'已拒绝', missed: lang==='ar'?'فائتة':lang==='en'?'Missed':'未接', busy: lang==='ar'?'مشغول':lang==='en'?'Busy':'忙线', failed: lang==='ar'?'فشلت':lang==='en'?'Failed':'失败', canceled: lang==='ar'?'أُلغيت':lang==='en'?'Canceled':'已取消' };
    return m[st || ''] || (st || '');
  };
  const canStartCallHere = !!activeConv && authed && (activeConv.type === 'direct' || activeConv.type === 'group') && !!activeConv.id && activeConv.id !== 'conv_global';

  const reportCallError = (msg: string) => {
    setConnError(msg);
    setNotice(msg);
  };

  const stopMediaWatchdog = () => {
    if (mediaWatchdogRef.current.timer) { clearInterval(mediaWatchdogRef.current.timer); mediaWatchdogRef.current.timer = null; }
    mediaWatchdogRef.current.connectingSince = 0;
    mediaWatchdogRef.current.reconnectingSince = 0;
    mediaWatchdogRef.current.lastPhase = '';
  };

  const cleanupCallMedia = async (reason = 'ended') => {
    stopMediaWatchdog();
    mediaJoinedCallIdRef.current = null;
    mediaTokenRef.current = null;
    mediaProviderRef.current = '';
    const s = mediaSessionRef.current;
    mediaSessionRef.current = null;
    try { await s?.disconnect(reason); } catch {}
    setAudioPlaybackBlocked(false);
    setMediaState({ phase: 'idle', canPlaybackAudio: false, participants: {} });
  };

  /**
   * 弱网引擎自动切换：当前引擎连接超时/重连太久/失败时，断开并用另一引擎重连同一通话。
   * 切换前通过信令通知对方一起切（双方必须在同一引擎才能互通）；每通话最多切 2 次、间隔至少 15 秒，防乒乓。
   */
  const performEngineSwitch = async (call: any, target: 'livekit' | 'webrtc') => {
    if (!call?.id) return;
    const sw = mediaSwitchRef.current;
    if (sw.switching || sw.count >= 2) return;
    if (Date.now() - sw.lastAt < 15000) return;
    if (mediaProviderRef.current === target && mediaSessionRef.current) return;
    if (activeCallRef.current?.id !== call.id) return;
    sw.switching = true;
    sw.count += 1;
    sw.lastAt = Date.now();
    setCallMediaNote(lang==='ar'?'الشبكة ضعيفة، تم التبديل إلى قناة احتياطية…':lang==='en'?'Weak network, switched to backup channel…':'网络较差，已切换备用通道…');
    try {
      const info = await callApi.token(call.id, target);
      await cleanupCallMedia('replace');
      await joinCallMedia(call, info, undefined, true, true);
    } catch {
      // 切换失败保持现状（旧会话已断开时界面会显示失败，用户可手动重连）
    } finally {
      sw.switching = false;
    }
  };

  const requestEngineSwitch = (reason: string) => {
    const call = activeCallRef.current;
    if (!call?.id || mediaJoinedCallIdRef.current !== call.id) return;
    const sw = mediaSwitchRef.current;
    if (sw.switching || sw.count >= 2 || Date.now() - sw.lastAt < 15000) return;
    const target: 'livekit' | 'webrtc' = mediaProviderRef.current === 'livekit' ? 'webrtc' : 'livekit';
    // 通知对方一起切到同一引擎（信令走 WS 优先、HTTP 兜底）
    const signal = { type: 'engine_switch', provider: target, reason };
    if (wsRef.current?.readyState === 1) {
      try { wsRef.current.send(JSON.stringify({ type: 'call_signal', callId: call.id, signal })); } catch { void callApi.signal(call.id, { signal }).catch(() => {}); }
    } else {
      void callApi.signal(call.id, { signal }).catch(() => {});
    }
    void performEngineSwitch(call, target);
  };

  const startMediaWatchdog = (callId: string) => {
    stopMediaWatchdog();
    mediaWatchdogRef.current.timer = setInterval(() => {
      if (mediaJoinedCallIdRef.current !== callId) return;
      const wd = mediaWatchdogRef.current;
      const now = Date.now();
      const phase = wd.lastPhase;
      if (phase === 'connected') { wd.connectingSince = 0; wd.reconnectingSince = 0; return; }
      if (phase === 'connecting' || phase === 'acquiring') {
        if (!wd.connectingSince) wd.connectingSince = now;
        else if (now - wd.connectingSince > 12000) requestEngineSwitch('connect-timeout');
      } else if (phase === 'reconnecting') {
        if (!wd.reconnectingSince) wd.reconnectingSince = now;
        else if (now - wd.reconnectingSince > 20000) requestEngineSwitch('reconnect-timeout');
      } else if (phase === 'failed') {
        requestEngineSwitch('failed');
      }
    }, 2000);
  };

  const syncCallStateToServer = async (callId: string, patch: any) => {
    try { await callApi.state(callId, patch); } catch {}
  };

  const joinCallMedia = async (
    call: any,
    media?: any,
    deviceOverrides?: { micEnabled?: boolean; cameraEnabled?: boolean; screenSharing?: boolean },
    reconnect = false,
    fromSwitch = false
  ) => {
    if (!call?.id) return;
    const isTerminal = ['ended','rejected','missed','busy','failed','canceled'].includes(call.status);
    if (isTerminal) return;
    if (mediaJoinedCallIdRef.current === call.id && mediaSessionRef.current) return;
    if (!fromSwitch) {
      // 新通话（非引擎切换重连）：重置切换计数与看门狗计时
      mediaSwitchRef.current = { count: 0, lastAt: 0, switching: false };
      stopMediaWatchdog();
    }
    let info = media;
    if (!info || (!info.ok && info.provider !== 'webrtc' && !info.token)) {
      try { info = await callApi.token(call.id); } catch (e:any) { info = e?.body || { ok:false, reason: e?.message || 'MEDIA_ERROR' }; }
    }
    const isWebRtc = info?.provider === 'webrtc';
    const hasLiveKit = !!info?.token && !!info?.url;
    if (!info || info.ok === false || info.blocked || (!isWebRtc && !hasLiveKit)) {
      const reason = info?.reason || (info?.blocked ? 'MEDIA_NOT_CONFIGURED' : 'MEDIA_UNAVAILABLE');
      setCallMediaNote(reason === 'MEDIA_NOT_CONFIGURED' || reason === 'MEDIA_SDK_UNAVAILABLE'
        ? (lang==='ar'?'وسائط الصوت/الفيديو الحقيقية غير متاحة: الخادم غير مُعد (تم الاحتفاظ بالإشارة فقط).':lang==='en'?'Real audio/video media unavailable: server not configured (signaling only).':'真实音视频不可用：媒体服务未配置（仅保留信令）。')
        : (lang==='ar'?`تعذر الانضمام للوسائط: ${String(reason)}`:lang==='en'?`Cannot join media: ${String(reason)}`:`无法加入媒体：${String(reason)}`));
      setMediaState(s => ({ ...s, phase: 'blocked', reason: String(reason) }));
      return;
    }
    if (mediaSessionRef.current && mediaJoinedCallIdRef.current && mediaJoinedCallIdRef.current !== call.id) {
      await cleanupCallMedia('replace');
    }
    mediaTokenRef.current = info.token || `webrtc_${call.id}`;
    mediaJoinedCallIdRef.current = call.id;
    mediaProviderRef.current = info.provider === 'livekit' ? 'livekit' : 'webrtc';
    const session = createCallMediaSession(info.provider);
    mediaSessionRef.current = session;
    startMediaWatchdog(call.id);
    const initMic = deviceOverrides?.micEnabled !== undefined ? deviceOverrides.micEnabled : callDevices.micEnabled !== false;
    const initCam = call.kind === 'video'
      ? (deviceOverrides?.cameraEnabled !== undefined ? deviceOverrides.cameraEnabled : callDevices.cameraEnabled !== false)
      : !!deviceOverrides?.cameraEnabled;
    const preferredQuality = getPreferredVideoQuality();
    const preferredFps = getPreferredCallFps();
    const preferredClarity = getPreferredClarityMode();
    setVideoQuality(preferredQuality);
    setTargetFps(preferredFps);
    setClarityMode(preferredClarity);
    setSwapStageView(false);
    setShowHdMenu(false);
    setCallMediaNote(lang==='ar'?'جارٍ الاتصال بوسائط المكالمة…':lang==='en'?'Connecting to call media…':'正在建立超清音视频通道…');
    let lastReportedPhase: string | null = null;
    let lastActiveSyncAt = 0;
    try {
      await session.connect({
        url: info.url,
        token: info.token,
        tokenExpiresInSec: info.expiresInSec,
        refreshToken: async () => {
          try {
            const t = await callApi.token(call.id);
            return t?.token ? { token: t.token, url: t.url, expiresInSec: t.expiresInSec } : null;
          } catch { return null; }
        },
        roomName: info.roomName || call.roomName,
        callId: call.id,
        selfUserId: currentUser?.id,
        selfName: currentUser?.displayName,
        participantIds: call.participantIds || [],
        iceServers: info.iceServers,
        kind: call.kind || 'audio',
        initialMicEnabled: initMic,
        initialCameraEnabled: initCam,
        initialVideoQuality: preferredQuality,
        initialTargetFps: preferredFps,
        initialClarityMode: preferredClarity,
        reconnect,
        sendSignal: async (toUserId, signal) => {
          // Send once: prefer open WebSocket for low latency, fallback to HTTP signaling API
          if (wsRef.current?.readyState === 1) {
            try {
              wsRef.current.send(JSON.stringify({ type: 'call_signal', callId: call.id, toUserId, signal }));
              return;
            } catch {}
          }
          try { await callApi.signal(call.id, { toUserId, signal }); } catch {}
        },
        sendAudioFrame: (pcm, sampleRate) => {
          if (wsRef.current?.readyState === 1) {
            try {
              wsRef.current.send(JSON.stringify({ type: 'call_audio', callId: call.id, pcm, sampleRate }));
            } catch {}
          }
        },
        pollSignals: (afterSeq) => callApi.signals(call.id, afterSeq),
        onState: (st) => {
          setMediaState(st);
          mediaWatchdogRef.current.lastPhase = st.phase;
          const curServerStatus = activeCallRef.current?.status;
          const phaseChanged = st.phase !== lastReportedPhase;
          if (st.phase === 'connected') {
            lastReportedPhase = st.phase;
            setCallMediaNote(st.error || (st.audioStats?.usingRelay ? '已通过加密语音中继接通（P2P 受限网络自动切换）' : null));
            const needActiveSync =
              (phaseChanged && curServerStatus !== 'ringing') ||
              (curServerStatus === 'connecting' && Date.now() - lastActiveSyncAt > 2500);
            if (needActiveSync) {
              lastActiveSyncAt = Date.now();
              void syncCallStateToServer(call.id, {
                status: 'active',
                micEnabled: initMic,
                cameraEnabled: initCam,
                screenSharing: deviceOverrides?.screenSharing ?? callDevices.screenSharing,
              });
            }
          } else if (st.phase === 'reconnecting') {
            setCallMediaNote(lang==='ar'?'جارٍ إعادة الاتصال بالوسائط…':lang==='en'?'Reconnecting media…':'媒体重连中…');
            if (phaseChanged) {
              lastReportedPhase = st.phase;
              void syncCallStateToServer(call.id, { status: 'reconnecting' });
            }
          } else if (st.phase === 'failed') {
            lastReportedPhase = st.phase;
            setCallMediaNote(st.error || (lang==='ar'?'فشل اتصال الوسائط':lang==='en'?'Media connection failed':'媒体连接失败'));
          } else {
            lastReportedPhase = st.phase;
          }
          if (st.error) setCallMediaNote(st.error);
        }
      });
    } catch (e: any) {
      const msg = friendlyMediaError(e);
      setCallMediaNote(msg);
      setMediaState(s => ({ ...s, phase: 'failed', error: msg }));
    }
  };

  const startCall = async (kind: 'audio'|'video', overrideTarget?: { targetUserId?: string; conversationId?: string }) => {
    if (!authed || callAction) return;
    if (!overrideTarget && !activeConv) return;
    if (!overrideTarget && activeConv?.type === 'direct' && !activeConv.otherUser?.id) {
      reportCallError('未找到通话对象用户信息');
      return;
    }
    if (activeCall && ['ringing','connecting','active','reconnecting'].includes(activeCall.status)) { reportCallError(callErrorText({ message: 'BUSY' })); return; }
    void unlockCallAudioContext();
    setCallAction('start'); setCallMediaNote(null); setCallMinimized(false); await cleanupCallMedia('replace');
    try {
      const payload: any = overrideTarget?.targetUserId
        ? { scope: 'direct', kind, targetUserId: overrideTarget.targetUserId, ...(overrideTarget.conversationId ? { conversationId: overrideTarget.conversationId } : {}) }
        : overrideTarget?.conversationId
          ? { scope: 'group', kind, conversationId: overrideTarget.conversationId }
          : activeConv?.type === 'direct'
            ? { scope: 'direct', kind, targetUserId: activeConv.otherUser?.id, conversationId: activeConv.id }
            : { scope: 'group', kind, conversationId: activeConv?.id };
      const d = await callApi.invite(payload);
      if (d?.call) {
        const nextDevices = { micEnabled: true, cameraEnabled: kind === 'video', screenSharing: false };
        setActiveCall(d.call);
        setCallDevices(nextDevices);
        await joinCallMedia(d.call, d.media, nextDevices);
        void loadCallLogs();
      }
      if (d?.media?.blocked || d?.media?.ok === false) {
        setCallMediaNote(d.media.reason === 'MEDIA_NOT_CONFIGURED' || d.media.reason === 'MEDIA_SDK_UNAVAILABLE'
          ? (lang==='ar'?'تم إنشاء إشارة المكالمة. وسائط الصوت/الفيديو الحقيقية غير متاحة.':lang==='en'?'Call signaling created. Real audio/video media unavailable.':'已创建通话信令，真实音视频暂不可用。')
          : (d.media.reason || ''));
      }
      setNotice(kind==='video' ? (lang==='ar'?'بدء مكالمة فيديو':lang==='en'?'Video call started':'已发起视频通话') : (lang==='ar'?'بدء مكالمة صوتية':lang==='en'?'Audio call started':'已发起语音通话'));
    } catch (e: any) { reportCallError(callErrorText(e)); }
    finally { setCallAction(null); }
  };
  const acceptIncomingCall = async (voiceOnly = false) => {
    if (!incomingCall?.id || callAction) return;
    void unlockCallAudioContext();
    setCallAction('accept'); setCallMediaNote(null); setCallMinimized(false);
    try {
      const d = await callApi.accept(incomingCall.id);
      if (d?.call) {
        const nextDevices = {
          micEnabled: d.call.self?.micEnabled ?? true,
          cameraEnabled: voiceOnly ? false : (d.call.self?.cameraEnabled ?? (d.call.kind === 'video')),
          screenSharing: !!d.call.self?.screenSharing,
        };
        setActiveCall(d.call); setIncomingCall(null);
        setCallDevices(nextDevices);
        await joinCallMedia(d.call, d.media, nextDevices);
        if (voiceOnly && d.call.kind === 'video') {
          void syncCallStateToServer(d.call.id, nextDevices);
        }
      }
      if (d?.media?.blocked || d?.media?.ok === false) setCallMediaNote(lang==='ar'?'تم قبول المكالمة (إشارة). وسائط حقيقية غير متاحة.':lang==='en'?'Call accepted (signaling). Real media unavailable.':'已接听（信令），真实媒体不可用。');
    } catch (e: any) { reportCallError(callErrorText(e)); }
    finally { setCallAction(null); }
  };
  const rejectIncomingCall = async () => {
    if (!incomingCall?.id || callAction) return;
    setCallAction('reject');
    try { dismissedCallIdsRef.current.add(incomingCall.id); await callApi.reject(incomingCall.id); setIncomingCall(null); setNotice(lang==='ar'?'تم رفض المكالمة':lang==='en'?'Call rejected':'已拒绝通话'); }
    catch (e: any) { reportCallError(callErrorText(e)); }
    finally { setCallAction(null); }
  };
  const endOrCancelActiveCall = async () => {
    const c = activeCall; if (!c?.id || callAction) return;
    setCallAction('end');
    dismissedCallIdsRef.current.add(c.id);
    try {
      await cleanupCallMedia('hangup');
      if (c.status === 'ringing' && c.initiatorId === currentUser?.id) await callApi.cancel(c.id);
      else await callApi.end(c.id);
      setActiveCall((prev: any) => prev?.id === c.id ? { ...prev, status: 'ended' } : prev);
      setNotice(lang==='ar'?'انتهت المكالمة':lang==='en'?'Call ended':'通话已结束');
      setTimeout(()=>setActiveCall((prev: any) => (prev?.id === c.id && ['ended','rejected','missed','busy','failed','canceled'].includes(prev.status)) ? null : prev), 1500);
    } catch (e: any) { reportCallError(callErrorText(e)); setActiveCall(null); }
    finally { setCallAction(null); }
  };
  const leaveActiveGroupCall = async () => {
    const c = activeCall; if (!c?.id || c.scope !== 'group' || callAction) return;
    setCallAction('leave');
    dismissedCallIdsRef.current.add(c.id);
    try { await cleanupCallMedia('leave'); await callApi.leave(c.id); setActiveCall(null); setNotice(lang==='ar'?'غادرت المكالمة':lang==='en'?'Left call':'已离开通话'); }
    catch (e: any) { reportCallError(callErrorText(e)); }
    finally { setCallAction(null); }
  };
  const toggleCallDevice = async (field: 'micEnabled'|'cameraEnabled'|'screenSharing') => {
    const c = activeCall; if (!c?.id) return;
    const next = { ...callDevices, [field]: !callDevices[field] };
    // 共享屏幕：不支持发起的设备（如 iPhone）直接友好提示，不翻状态、不报错
    if (field === 'screenSharing' && next.screenSharing && !(navigator.mediaDevices as any)?.getDisplayMedia) {
      setCallMediaNote(lang==='ar'?'هذا الجهاز لا يدعم بدء مشاركة الشاشة، يمكنك مشاهدة مشاركة الآخرين.':lang==='en'?'This device cannot start screen sharing, but you can watch others share.':'此设备不支持发起共享，可观看他人共享。');
      return;
    }
    setCallDevices(next);
    let effective = next;
    try {
      const session = mediaSessionRef.current;
      if (session && ['connecting','connected','reconnecting','acquiring'].includes(mediaState.phase)) {
        if (field === 'micEnabled') await session.setMicrophoneEnabled(next.micEnabled);
        if (field === 'cameraEnabled') await session.setCameraEnabled(next.cameraEnabled);
        if (field === 'screenSharing') {
          await session.setScreenShareEnabled(next.screenSharing);
          // 用户在系统选屏框取消时媒体层不会抛错，以媒体层实际状态纠正按钮与上报值
          const lp: any = Object.values(session.getState().participants || {}).find((p: any) => p.isLocal);
          if (lp && !!lp.screenShareEnabled !== next.screenSharing) {
            effective = { ...next, screenSharing: !!lp.screenShareEnabled };
            setCallDevices(effective);
          }
        }
      }
    } catch (e:any) { setCallMediaNote(friendlyMediaError(e)); }
    try { if (['connecting','active','reconnecting'].includes(c.status)) await callApi.state(c.id, effective); } catch {}
  };
  const switchCallCamera = async () => {
    const session = mediaSessionRef.current; if (!session) { setCallMediaNote(lang==='ar'?'لا يوجد اتصال وسائط نشط':lang==='en'?'No active media connection':'无活动媒体连接'); return; }
    try { await session.switchCamera(); } catch (e:any) { setCallMediaNote(friendlyMediaError(e)); }
  };
  const selectVideoQuality = async (next: CallVideoQuality) => {
    setVideoQuality(next);
    setPreferredVideoQuality(next);
    const label = VIDEO_QUALITY_PRESETS[next]?.label || next;
    try {
      await mediaSessionRef.current?.setVideoQuality?.(next);
      setCallMediaNote(`视频画质已切换至 ${label}`);
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };
  const cycleVideoQuality = async () => {
    const order: CallVideoQuality[] = ['uhd4k', 'uhd2k', 'hd1080', 'hd720', 'sd480'];
    const current = mediaState.videoQuality || videoQuality;
    const next = order[(order.indexOf(current) + 1) % order.length];
    await selectVideoQuality(next);
  };
  const selectTargetFps = async (fps: 30 | 60) => {
    setTargetFps(fps);
    setPreferredCallFps(fps);
    try {
      await mediaSessionRef.current?.setTargetFps?.(fps);
      setCallMediaNote(`视频帧率上限已切换至 ${fps} fps`);
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };
  const selectClarityMode = async (mode: CallClarityMode) => {
    setClarityMode(mode);
    setPreferredClarityMode(mode);
    try {
      await mediaSessionRef.current?.setClarityMode?.(mode);
      setCallMediaNote(mode === 'clarity' ? '已开启“画质优先”（保持高清分辨率）' : '已开启“流畅优先”（弱网平滑降码）');
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };
  const selectVideoInput = async (deviceId: string) => {
    try {
      await mediaSessionRef.current?.setVideoInputDevice?.(deviceId);
      setCallMediaNote('已切换摄像头设备');
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };
  const selectAudioInput = async (deviceId: string) => {
    try {
      await mediaSessionRef.current?.setAudioInputDevice?.(deviceId);
      setCallMediaNote('已切换麦克风设备');
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };
  const triggerNativePiP = async () => {
    const el = primaryVideoElRef.current as any;
    if (!el) {
      setCallMediaNote('当前暂无活动视频画面可悬浮');
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof el.requestPictureInPicture === 'function') {
        await el.requestPictureInPicture();
      } else {
        setCallMediaNote('当前浏览器暂不支持画中画浮窗');
      }
    } catch (e: any) {
      setCallMediaNote(e?.message || '开启画中画失败');
    }
  };
  const toggleStageFullscreen = async () => {
    const el = callStageContainerRef.current as any;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsStageFullscreen(false);
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
        setIsStageFullscreen(true);
      }
    } catch {}
  };
  const captureCallSnapshot = () => {
    const el = primaryVideoElRef.current;
    if (!el || !el.videoWidth || !el.videoHeight) {
      setCallMediaNote('暂无清晰视频帧可截图');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = el.videoWidth;
      canvas.height = el.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `earthone-call-${canvas.width}x${canvas.height}-${Date.now()}.png`;
      a.click();
      setCallMediaNote(`已保存高清截图 (${canvas.width}×${canvas.height})`);
    } catch {
      setCallMediaNote('截图保存失败');
    }
  };
  const requestCallMediaToken = async () => {
    const c = activeCall; if (!c?.id || callAction) return;
    setCallAction('token');
    try {
      const d = await callApi.token(c.id);
      if (d?.ok && (d.token || d.provider === 'webrtc')) {
        setCallMediaNote(lang==='ar'?'جارٍ إعادة الاتصال بالوسائط…':lang==='en'?'Reconnecting call media…':'正在重新连接音视频通道…');
        await cleanupCallMedia('replace');
        await joinCallMedia(c, d, callDevices, true);
      } else {
        setCallMediaNote(d?.reason === 'MEDIA_NOT_CONFIGURED' || d?.reason === 'MEDIA_SDK_UNAVAILABLE' ? (lang==='ar'?'وسائط حقيقية غير متاحة (محظور/غير مُعد).':lang==='en'?'Real media unavailable (blocked/not configured).':'真实媒体不可用（BLOCKED/未配置）。') : (d?.reason || 'blocked'));
      }
    } catch (e: any) { const msg = callErrorText(e); setCallMediaNote(msg); }
    finally { setCallAction(null); }
  };
  const startCallMediaPlayback = async () => {
    setAudioPlaybackBlocked(false);
    setPlaybackRetryTick(t => t + 1);
    await unlockCallAudioContext();
    try { await mediaSessionRef.current?.startAudioPlayback(); } catch {}
  };

  // 扬声器自动开启：出声被浏览器拦下时自动重试（拨打/接听那一下已在手势链内解锁 AudioContext），
  // 不再让用户点「点击开启扬声器声音」。每通电话最多自动重试 12 次（约每 1.2 秒一次）。
  const audioAutoRetryRef = useRef(0);
  useEffect(() => { audioAutoRetryRef.current = 0; }, [activeCall?.id]);
  useEffect(() => {
    if (!activeCall) return;
    if (!['connecting', 'connected', 'reconnecting'].includes(mediaState.phase)) return;
    if (mediaState.canPlaybackAudio && !audioPlaybackBlocked) return;
    if (audioAutoRetryRef.current >= 12) return;
    const t = setTimeout(() => {
      audioAutoRetryRef.current += 1;
      void startCallMediaPlayback();
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioPlaybackBlocked, mediaState.canPlaybackAudio, mediaState.phase, activeCall?.id]);

  const toggleAudioOutput = async () => {
    const devices = mediaState.audioOutputDevices || [];
    if (devices.length > 1 && mediaState.supportsOutputSelection && mediaSessionRef.current?.setAudioOutputDevice) {
      const currentId = mediaState.selectedAudioOutputId || devices[0]?.deviceId;
      const idx = Math.max(0, devices.findIndex((d) => d.deviceId === currentId));
      const next = devices[(idx + 1) % devices.length];
      await mediaSessionRef.current.setAudioOutputDevice(next.deviceId);
      setSpeakerMode((m) => (m === 'speaker' ? 'earpiece' : 'speaker'));
      setCallMediaNote(`音频输出已切换至：${next.label}`);
      return;
    }
    setSpeakerMode((prev) => {
      const next = prev === 'speaker' ? 'earpiece' : 'speaker';
      setCallMediaNote(
        next === 'speaker'
          ? '已切换为扬声器优先（移动端浏览器需配合系统音量/蓝牙路由）'
          : '已切换为听筒/耳机优先模式'
      );
      return next;
    });
  };

  const toggleForceTurnRelay = async () => {
    const session = mediaSessionRef.current;
    if (!session?.setIceTransportPolicy) return;
    const nextPolicy: RTCIceTransportPolicy = mediaState.audioStats?.iceTransportPolicy === 'relay' ? 'all' : 'relay';
    try {
      await session.setIceTransportPolicy(nextPolicy);
      setCallMediaNote(
        nextPolicy === 'relay'
          ? '已切换至强制 TURN 中继模式（适用于 UDP 受限网络）'
          : '已恢复智能 P2P / TURN 自动协商模式'
      );
    } catch (e: any) {
      setCallMediaNote(friendlyMediaError(e));
    }
  };

  // Ringtone / ringback lifecycle synced with signaling & DND preferences
  useEffect(() => {
    const incomingRinging =
      !!incomingCall &&
      incomingCall.initiatorId !== currentUser?.id &&
      ['ringing', 'connecting'].includes(incomingCall.status) &&
      (!activeCall || activeCall.id !== incomingCall.id);
    const outgoingRinging =
      !!activeCall &&
      activeCall.initiatorId === currentUser?.id &&
      activeCall.status === 'ringing';
    const dndMuted = isDndActiveLocal(notifPrefsRef.current);

    if (dndMuted) {
      stopCallTones();
      return;
    }
    if (incomingRinging) {
      startIncomingRingtone();
    } else if (outgoingRinging) {
      startOutgoingRingback();
    } else {
      stopCallTones();
    }
  }, [incomingCall?.id, incomingCall?.status, activeCall?.id, activeCall?.status, activeCall?.initiatorId, currentUser?.id]);

  // Auto-manage media session lifecycle based on call state
  useEffect(() => {
    const c = activeCall;
    const terminal = c && ['ended','rejected','missed','busy','failed','canceled'].includes(c.status);
    if (!c || terminal) {
      void cleanupCallMedia(terminal ? 'ended' : 'clear');
      if (terminal) void loadCallLogs();
      return;
    }
    // join when we are in a joinable call and have no media session yet (e.g. caller sees callee accepted via WS)
    if (['connecting','active','reconnecting'].includes(c.status)) {
      if (!mediaSessionRef.current && mediaJoinedCallIdRef.current !== c.id) {
        void joinCallMedia(c);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCall?.id, activeCall?.status]);

  // Cleanup on unmount
  useEffect(() => { return () => { stopCallTones(); stopVoiceRecordingCleanup(); void cleanupCallMedia('unmount'); }; }, []);

  // Quick-action bridge from OneHome / external entry points
  useEffect(() => {
    if (!quickAction || !quickAction.seq || quickAction.seq === lastQuickActionSeqRef.current || !authed) return;
    lastQuickActionSeqRef.current = quickAction.seq;
    if (quickAction.kind === 'open_calls') {
      setTab('calls');
      setMobileShowChat(false);
      void loadCallLogs();
      void loadCallCapabilities();
      return;
    }
    if (quickAction.kind === 'open_chat') {
      if (quickAction.conversationId) onSelectConversation(quickAction.conversationId);
      setTab('chats');
      setMobileShowChat(true);
      return;
    }
    if (quickAction.kind === 'audio' || quickAction.kind === 'video') {
      if (quickAction.conversationId) onSelectConversation(quickAction.conversationId);
      if (quickAction.startMinimized) setCallMinimized(true);
      void startCall(quickAction.kind, {
        targetUserId: quickAction.targetUserId,
        conversationId: quickAction.conversationId,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAction?.seq, authed]);

  const connectGoogle = () => { window.location.href = '/api/auth/google/start'; };
  const connectWechat = () => { window.location.href = '/api/auth/wechat/start'; };
  const unlinkGoogle = async () => {
    const doUnlink = async (currentPassword?: string) => {
      try {
        return await api('/api/auth/unlink', { method: 'POST', body: JSON.stringify({ provider: 'google', ...(currentPassword ? { currentPassword } : {}) }) });
      } catch (e: any) {
        return e?.data || { success: false, error: e?.message || 'Request failed' };
      }
    };
    try {
      let d = await doUnlink();
      if (!d?.success && /password/i.test(String(d?.error || ''))) {
        const pw = window.prompt(lang === 'zh' ? '解绑需要输入当前密码验证：' : 'Enter your current password to unlink:') || '';
        if (!pw) return;
        d = await doUnlink(pw);
      }
      if (d?.success) {
        if (d.user) onUserUpdate?.(d.user);
        await onRefreshIntegrations?.();
      } else {
        window.alert(d?.error || (lang === 'zh' ? '解绑失败，请重试。' : 'Unlink failed, please retry.'));
      }
    } catch {
      window.alert(lang === 'zh' ? '网络错误，解绑失败。' : 'Network error, unlink failed.');
    }
  };

  if (!authed) {
    return (
      <div className={isVisible ? (workspaceClassName || 'w-full h-full min-h-0 flex flex-col') : 'hidden'} aria-hidden={!isVisible}>
        <div className="w-full h-full min-h-0 p-3 sm:p-6 flex items-center justify-center">
          <div className="w-full max-w-xl rounded-[28px] i2-glass-strong border border-[var(--i2-border)] p-6 sm:p-8 text-center space-y-3 shadow-lg">
            <div className="mx-auto w-12 h-12 rounded-2xl border border-sky-200 dark:border-sky-400/25 bg-sky-50 dark:bg-sky-400/10 flex items-center justify-center"><MessageCircle className="w-5 h-5 text-sky-600 dark:text-sky-300" /></div>
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">ONE MESSENGER</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">正在同步登录状态与会话上下文…</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={isVisible ? (workspaceClassName || 'w-full h-full min-h-0 flex flex-col') : 'hidden'} aria-hidden={!isVisible}>
    <div className={drawerMode ? 'i2-page i2-mod i2-vars-original w-full h-full min-h-0 p-0' : 'i2-page i2-mod i2-vars-original w-full h-full min-h-0 p-0 sm:p-4 lg:p-5'}>
      <div className={drawerMode ? 'h-full min-h-0 bg-[var(--color-one-surface)] overflow-hidden flex flex-col text-[var(--color-one-text)]' : 'i2-card mx-auto h-full min-h-0 max-w-[1440px] rounded-none sm:rounded-2xl border-0 sm:border border-[var(--color-one-border)] bg-[var(--color-one-surface)] overflow-hidden flex flex-col lg:flex-row text-[var(--color-one-text)]'}>
      {/* Left rail / Contacts & Conversations */}
      <aside className={drawerMode ? `w-full border-b-0 bg-[var(--color-one-bg)] p-3.5 flex-col min-h-0 ${mobileShowChat ? 'hidden' : 'flex flex-1'}` : `w-full lg:w-[360px] xl:w-[390px] border-b lg:border-b-0 lg:border-r border-[var(--color-one-border)] bg-[var(--color-one-bg)]/60 p-3.5 sm:p-4 flex-col min-h-0 ${mobileShowChat ? "hidden lg:flex lg:shrink-0" : "flex flex-1 lg:flex-initial lg:shrink-0"}`}>
        {/* Clean Single-Row Masthead */}
        <div className="flex items-center justify-between pb-3 mb-2 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className={`${drawerMode ? 'inline-flex' : 'md:hidden inline-flex'} rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text)] hover:opacity-80 shrink-0 min-h-[36px] px-2.5 items-center gap-0.5 text-xs font-medium cursor-pointer`}
                aria-label={drawerMode ? '收起抽屉' : '返回'}
              >
                <ChevronLeft className="w-4 h-4" />
                <span>{drawerMode ? '收起' : '返回'}</span>
              </button>
            )}
            <h2 className="font-semibold text-base tracking-tight text-[var(--color-one-text)] truncate">
              {lang === 'ar' ? 'جهات الاتصال والرسائل' : lang === 'en' ? 'Contacts & Chats' : '通讯录与消息'}
            </h2>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => { setTab('search'); setMobileShowChat(false); }}
              className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--i2-brand)] hover:brightness-110 px-2.5 text-xs font-semibold text-[var(--i2-on-brand)] shadow-[var(--i2-shadow-sm)] transition cursor-pointer"
              title="添加注册用户为好友"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>加好友</span>
            </button>
            <button
              type="button"
              onClick={() => { setShowCreateGroup(true); void loadFriends(); }}
              title="创建群聊"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] transition-colors cursor-pointer"
            >
              <Users className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setTab(t => t === 'msgsearch' ? 'chats' : 'msgsearch')}
              title={lang==='ar'?'بحث الرسائل':lang==='en'?'Search messages':'搜索消息'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer ${tab==='msgsearch' ? 'bg-cyan-500/15 text-sky-600 dark:text-cyan-300' : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'}`}
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => { setTab(t => t === 'privacy' ? 'chats' : 'privacy'); void loadPrivacy(); void loadBlocked(); }}
              title={lang==='ar'?'الخصوصية':lang==='en'?'Privacy':'隐私与安全'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer ${tab==='privacy' ? 'bg-cyan-500/15 text-sky-600 dark:text-cyan-300' : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'}`}
            >
              <Shield className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void openMyProfile()}
              title={lang==='ar'?'ملفي الشخصي':lang==='en'?'My profile':'我的资料'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] transition-colors cursor-pointer"
            >
              <UserIcon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowIntegrations(v => !v)}
              title="官方接入"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer ${showIntegrations ? 'bg-cyan-500/15 text-sky-600 dark:text-cyan-300' : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'}`}
            >
              <Plug className="w-4 h-4" />
            </button>
          </div>
        </div>

        {notice && <div className="mb-2.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-xs text-[var(--color-one-text)] backdrop-blur-lg flex items-center justify-between gap-2"><span className="min-w-0">{notice}</span><button onClick={()=>setNotice(null)} aria-label={lang==='ar'?'إغلاق':lang==='zh'?'关闭提示':'Dismiss'} className="opacity-70 hover:opacity-100 inline-flex h-9 w-9 items-center justify-center rounded-lg shrink-0 cursor-pointer">×</button></div>}

        {/* Clean Underline Navigation Tabs */}
        <div className="flex items-center gap-4 border-b border-[var(--color-one-border)] mb-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {([
            { k: 'chats', label: lang==='ar'?'المحادثات':lang==='en'?'Chats':'会话' },
            { k: 'friends', label: lang==='ar'?'الأصدقاء':lang==='en'?'Contacts':'通讯录', badge: friends.length > 0 ? friends.length : 0, tone: 'muted' },
            { k: 'calls', label: lang==='ar'?'المكالمات':lang==='en'?'Calls':'通话', badge: missedUnreadCount, tone: 'rose' },
            { k: 'requests', label: lang==='ar'?'الطلبات':lang==='en'?'Requests':'申请', badge: incomingReqs.length, tone: 'rose' },
            { k: 'notifs', label: lang==='ar'?'الإشعارات':lang==='en'?'Alerts':'通知', badge: notifUnread, tone: 'rose' },
          ] as const).map(item => {
            const active = tab === item.k;
            const badgeVal = (item as any).badge || 0;
            return (
              <button
                key={item.k}
                type="button"
                onClick={() => {
                  setTab(item.k);
                  if (item.k === 'calls') { void loadCallLogs(); void loadCallCapabilities(); }
                  if (item.k === 'notifs') void loadNotifications();
                  if (item.k === 'requests') void loadRequests();
                  if (item.k === 'friends') void loadFriends();
                }}
                className={`relative pb-2.5 pt-1 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  active
                    ? 'border-sky-500 text-[var(--color-one-text)] dark:border-cyan-300'
                    : 'border-transparent text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                }`}
              >
                <span>{item.label}</span>
                {badgeVal > 0 && (
                  <span className={`tabular-nums text-[10px] font-semibold ${(item as any).tone === 'rose' ? 'text-rose-500' : 'text-[var(--color-one-text-dim)]'}`}>
                    {badgeVal > 99 ? '99+' : badgeVal}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {showIntegrations && (
          <div className="mb-3 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] backdrop-blur-xl p-3 space-y-2">
            <p className="text-[11px] text-[var(--color-one-text-muted)] leading-relaxed">官方接口接入；不支持个人微信/WhatsApp 聊天同步或非官方自动化。</p>
            <div className="space-y-1.5 max-h-40 overflow-y-auto overscroll-contain">
              {integrations.map(it => (
                <div key={it.id} className="rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)]/50 p-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2"><span className="font-medium text-[var(--color-one-text)]">{it.name}</span>
                    {it.id==='google' ? (it.linked ? <span className="inline-flex items-center gap-1.5"><span className="px-2.5 py-1 rounded-lg font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">{it.linkedLabel ? `${it.linkedLabel} · ` : ''}已绑定</span><button onClick={() => void unlinkGoogle()} className="px-2.5 py-1 rounded-lg font-medium bg-[var(--color-one-surface-soft)] text-[var(--color-one-text-dim)] cursor-pointer">解绑</button></span> : <button onClick={connectGoogle} disabled={it.status!=='available'} className={`px-2.5 py-1 rounded-lg font-medium ${it.status==='available'?'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] cursor-pointer':'bg-[var(--color-one-surface-soft)] text-[var(--color-one-text-dim)]'}`}>{it.status==='available'?'绑定 Google':'未配置'}</button>)
                    : it.id==='wechat' ? <button onClick={connectWechat} disabled={it.status!=='available'} className={`px-2.5 py-1 rounded-lg font-medium ${it.status==='available'?'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] cursor-pointer':'bg-[var(--color-one-surface-soft)] text-[var(--color-one-text-dim)]'}`}>{it.status==='available'?'微信登录':'未配置'}</button>
                    : <span className="text-[11px] text-[var(--color-one-text-dim)]">{it.status}</span>}
                  </div>
                  {it.limitations?.[0] && <p className="mt-1 text-sky-600 dark:text-cyan-300/80 flex gap-1"><ShieldAlert className="w-3 h-3 mt-0.5 shrink-0"/>{it.limitations[0]}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'chats' && (
          <>
            <div className="relative mb-3">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-[var(--color-one-text-dim)]" />
              <input
                value={convQuery}
                onChange={e=>setConvQuery(e.target.value)}
                placeholder="搜索会话或联系人…"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl bg-[var(--color-one-surface)] border border-[var(--color-one-border)] text-sm text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none focus:border-sky-400 transition-colors"
              />
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain space-y-1 min-h-0 pr-0.5">
              {sorted.map(conv => {
                const isSelected = conv.id === activeConv?.id;
                return (
                  <button
                    key={conv.id}
                    onClick={() => { onSelectConversation(conv.id); setMobileShowChat(true); }}
                    className={`w-full min-h-[60px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/12 dark:bg-sky-400/14 border border-sky-400/25'
                        : 'hover:bg-[var(--color-one-surface)]'
                    }`}
                  >
                    {conv.type==='global_channel' ? (
                      <div className="w-10 h-10 rounded-full bg-sky-500/14 border border-sky-400/30 flex items-center justify-center text-sky-600 dark:text-cyan-300 shrink-0">
                        <Globe className="w-4 h-4" />
                      </div>
                    ) : (
                      <div className="relative shrink-0">
                        {/* Interactions 36 · 17 Stories Ring：在线会话头像环 */}
                        {(conv.isOnline || conv.otherUser?.isOnline) ? (
                          <StoriesRing>
                            <img
                              src={conv.otherUser?.avatar || conv.avatar || '/earth-one-cover.jpg'}
                              alt={conv.name}
                              className="w-10 h-10 rounded-full object-cover border border-[var(--color-one-border)]"
                            />
                          </StoriesRing>
                        ) : (
                          <img
                            src={conv.otherUser?.avatar || conv.avatar || '/earth-one-cover.jpg'}
                            alt={conv.name}
                            className="w-10 h-10 rounded-full object-cover border border-[var(--color-one-border)]"
                          />
                        )}
                        {(conv.isOnline || conv.otherUser?.isOnline) && (
                          <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--color-one-surface)]" />
                        )}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-sm truncate ${isSelected ? 'font-semibold text-sky-600 dark:text-cyan-300' : 'font-medium text-[var(--color-one-text)]'}`}>
                          {conv.name}
                        </span>
                        {(conv.unreadCount||0)>0 && (
                          <span className="text-[11px] tabular-nums px-1.5 min-w-[18px] text-center rounded-full bg-[var(--i2-brand)] text-[var(--i2-on-brand)] font-semibold">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--color-one-text-muted)] truncate mt-0.5">{conv.lastMessage || '点击开始对话'}</p>
                    </div>
                  </button>
                );
              })}
              {sorted.length===0 && (
                <div className="rounded-xl border border-dashed border-[var(--color-one-border)] px-4 py-10 text-center text-sm text-[var(--color-one-text-muted)] space-y-3">
                  <p>暂无会话</p>
                  <button
                    type="button"
                    onClick={()=>setTab('search')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-3.5 py-2 text-xs font-semibold text-[var(--i2-on-brand)] cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>去添加好友聊天</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'calls' && (
          <CallCenterPanel
            currentUserId={currentUser?.id || ''}
            lang={lang}
            callLogs={callLogs}
            missedUnreadCount={missedUnreadCount}
            capabilities={callCapabilities}
            friends={friends}
            recentConvs={recentConvs}
            conversations={conversations}
            loading={callsLoading}
            callAction={callAction}
            onRefresh={() => { void loadCallLogs(); void loadCallCapabilities(); }}
            onMarkMissedSeen={() => { void markMissedCallsSeen(); }}
            onStartCall={(kind, target) => { void startCall(kind, target); }}
            onOpenChat={(userId, conversationId) => {
              if (conversationId) {
                onSelectConversation(conversationId);
                setTab('chats');
                setMobileShowChat(true);
              } else if (userId) {
                void openDirect(userId);
              }
            }}
          />
        )}

        {tab === 'friends' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-2 min-h-0 pr-0.5">
            <div className="flex items-center justify-between gap-2 pb-1">
              <p className="text-xs text-[var(--color-one-text-muted)] tabular-nums">联系人 · {friends.length}</p>
              <div className="flex items-center gap-2">
                <button onClick={()=>setTab('search')} className="px-2.5 py-1 rounded-lg bg-[var(--i2-brand)] text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"><UserPlus className="w-3.5 h-3.5"/>加好友</button>
                <button onClick={()=>{void loadFriends(); void loadRecent();}} className="px-2 py-1 rounded-lg border border-[var(--color-one-border)] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] text-xs cursor-pointer">刷新</button>
              </div>
            </div>
            {friends.map(f => (
              <div key={f.id} className="p-3 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] space-y-2.5">
                <div className="flex items-center gap-3">
                  <button onClick={()=>void openProfile(f.id)} className="relative shrink-0 cursor-pointer">
                    <img src={f.avatar} alt={f.displayName} className="w-10 h-10 rounded-full object-cover border border-[var(--color-one-border)]"/>
                    {f.isOnline && <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--color-one-surface)]"/>}
                  </button>
                  <button onClick={()=>void openProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                    <p className="text-sm font-semibold text-[var(--color-one-text)] truncate">{f.displayName}</p>
                    <p className="text-xs text-[var(--color-one-text-muted)] truncate">@{f.username}{f.earthId ? ` · ${f.earthId}` : ''} · {f.isOnline ? '在线' : (f.lastActiveAt ? `最近 ${new Date(f.lastActiveAt).toLocaleDateString()}` : '离线')}</p>
                  </button>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  <button onClick={()=>void openDirect(f.id)} className="col-span-2 min-h-[36px] px-2 rounded-lg bg-[var(--i2-brand)] hover:brightness-110 text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"><MessageCircle className="w-3.5 h-3.5"/>发消息</button>
                  <button onClick={()=>void startCall('audio', { targetUserId: f.id })} disabled={!!callAction} className="min-h-[36px] px-2 rounded-lg border border-[var(--color-one-border)] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer" title="语音通话"><Phone className="w-3.5 h-3.5"/><span>语音</span></button>
                  <button onClick={()=>void startCall('video', { targetUserId: f.id })} disabled={!!callAction} className="min-h-[36px] px-2 rounded-lg border border-[var(--color-one-border)] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer" title="视频通话"><Video className="w-3.5 h-3.5"/><span>视频</span></button>
                  <button onClick={()=>void removeFriend(f.id)} className="min-h-[36px] px-1 rounded-lg border border-[var(--color-one-border)] text-[var(--color-one-text-dim)] hover:text-rose-600 text-xs inline-flex items-center justify-center cursor-pointer" title="删除好友"><Trash2 className="w-3.5 h-3.5"/></button>
                </div>
              </div>
            ))}
            {recentConvs.length>0 && <div className="pt-2.5 border-t border-[var(--color-one-border)] space-y-1.5"><p className="text-xs text-[var(--color-one-text-muted)]">最近联系</p>{recentConvs.slice(0,8).map(c => (
              <button key={c.id} onClick={()=>{ onSelectConversation(c.id); setTab('chats'); setMobileShowChat(true); }} className="w-full min-h-[46px] flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--color-one-surface)] text-left cursor-pointer">
                <img src={c.otherUser?.avatar || c.avatar || '/earth-one-cover.jpg'} alt={c.name} className="w-8 h-8 rounded-full object-cover shrink-0 border border-[var(--color-one-border)]"/>
                <div className="flex-1 min-w-0"><p className="text-xs font-medium text-[var(--color-one-text)] truncate">{c.name}</p><p className="text-[11px] text-[var(--color-one-text-muted)] truncate">{c.lastMessage || ''}</p></div>
                {(c.unreadCount||0)>0 && <span className="text-[10px] tabular-nums px-1.5 rounded-full bg-[var(--i2-brand)] text-[var(--i2-on-brand)] font-semibold">{c.unreadCount}</span>}
              </button>
            ))}</div>}
            {blocked.length>0 && <div className="pt-2.5 border-t border-[var(--color-one-border)]"><p className="text-xs text-[var(--color-one-text-muted)] mb-1.5">已屏蔽用户</p>{blocked.map(b => (
              <div key={b.id} className="flex items-center justify-between p-2.5 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-xs"><span className="text-[var(--color-one-text)]">{b.displayName}</span><button onClick={()=>unblockUser(b.id)} className="text-sky-600 dark:text-cyan-300 px-2 py-1 cursor-pointer">解除屏蔽</button></div>
            ))}</div>}
            {friends.length===0 && (
              <div className="text-xs text-[var(--color-one-text-muted)] text-center py-8 space-y-3">
                <p>暂无联系人</p>
                <button onClick={()=>setTab('search')} className="px-4 py-2 rounded-xl bg-[var(--i2-brand)] text-[var(--i2-on-brand)] font-semibold inline-flex items-center gap-1.5 cursor-pointer"><UserPlus className="w-4 h-4"/>去添加注册用户</button>
              </div>
            )}
          </div>
        )}

        {tab === 'requests' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-2.5 min-h-0 pr-0.5">
            <div className="flex items-center justify-between"><p className="text-xs text-slate-500 dark:text-slate-400">收到的好友申请 ({incomingReqs.length})</p><button onClick={()=>void loadRequests()} className="text-xs text-sky-600 dark:text-sky-300 px-2 py-1">刷新</button></div>
            {incomingReqs.map(r => (
              <div key={r.id} className="p-3 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] space-y-2.5 shadow-2xs">
                <div className="flex items-center gap-3">
                  <button onClick={()=>r.fromUser?.id && void openProfile(r.fromUser.id)} className="shrink-0"><img src={r.fromUser?.avatar || ''} alt="" className="w-10 h-10 rounded-full object-cover border border-[var(--i2-border)]"/></button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{r.fromUser?.displayName || r.fromUserId}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">@{r.fromUser?.username || r.fromUserId} {r.fromUser?.isOnline?'· 在线':''}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button disabled={pendingRequestIds.has(r.id)} onClick={()=>respondRequest(r.id,true,true)} className="min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"><Check className="w-4 h-4"/>同意并聊天</button>
                  <button disabled={pendingRequestIds.has(r.id)} onClick={()=>respondRequest(r.id,false)} className="min-h-[40px] rounded-xl bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-[var(--i2-danger)] hover:bg-[var(--i2-fill)] dark:bg-rose-500/15 dark:border-rose-500/35 dark:text-rose-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"><X className="w-4 h-4"/>拒绝</button>
                </div>
              </div>
            ))}
            {incomingReqs.length===0 && <div className="text-xs text-slate-500 py-3">无待处理好友申请</div>}
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-2.5 border-t border-[var(--i2-border)]">我发出的申请 ({outgoingReqs.length})</p>
            {outgoingReqs.map(r => (
              <div key={r.id} className="flex items-center gap-2.5 p-2.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] text-xs text-slate-700 dark:text-slate-300">
                <img src={r.toUser?.avatar || ''} alt="" className="w-8 h-8 rounded-full object-cover shrink-0"/>
                <span className="flex-1 truncate">→ {r.toUser?.displayName || r.toUserId}</span>
                <span className="text-amber-600 dark:text-amber-300/90 text-[11px] shrink-0">等待通过</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'search' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-2.5 min-h-0 pr-0.5">
            {currentUser && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/75 dark:border-sky-400/25 dark:bg-sky-500/10 p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-sky-900 dark:text-sky-100 truncate">我的账号名片：{currentUser.displayName}</p>
                  <p className="text-[11px] text-sky-700 dark:text-sky-300 truncate font-mono">@{currentUser.username}{(currentUser as any).earthId ? ` · ${(currentUser as any).earthId}` : ''}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const shareText = (currentUser as any).earthId ? `@${currentUser.username} (${(currentUser as any).earthId})` : `@${currentUser.username}`;
                    navigator.clipboard?.writeText(shareText).catch(() => {});
                    setCopiedSelfId(true);
                    setTimeout(() => setCopiedSelfId(false), 1800);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-[var(--i2-surface)] border border-[var(--i2-border)] px-2.5 py-1.5 text-[11px] font-medium text-sky-700 dark:text-sky-200 hover:bg-sky-100/80"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedSelfId ? '已复制' : '复制账号'}</span>
                </button>
              </div>
            )}
            <div className="flex gap-2">
              <input value={userSearch} onChange={e=>setUserSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') void doSearchUsers();}} placeholder="搜索用户名 / @账号 / 昵称 / ID / 邮箱" className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-sm sm:text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-sky-400"/>
              <button onClick={()=>void doSearchUsers()} className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-[var(--i2-brand)] text-[var(--i2-on-brand)] text-xs font-semibold shrink-0">搜索</button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-0.5">
              <span>{userSearch.trim() ? `搜索结果 (${searchResults.length})` : `所有可添加的注册用户 (${searchResults.length})`}</span>
              <button type="button" onClick={() => void doSearchUsers()} className="text-sky-600 dark:text-sky-300">{suggestedLoading ? '加载中…' : '刷新列表'}</button>
            </div>
            {searchResults.map(u => {
              const isFriend = friends.some(f => f.id === u.id);
              const outgoing = outgoingReqs.some(r => r.toUserId === u.id);
              const incoming = incomingReqs.find(r => r.fromUserId === u.id);
              return (
              <div key={u.id} className="p-3 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] space-y-2.5 shadow-2xs">
                <div className="flex items-center gap-3">
                  <button onClick={()=>void openProfile(u.id)} className="relative shrink-0">
                    <img src={u.avatar} alt="" className="w-11 h-11 rounded-full object-cover border border-[var(--i2-border)]"/>
                    {u.isOnline && <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--i2-surface-elevated)]"/>}
                  </button>
                  <button onClick={()=>void openProfile(u.id)} className="flex-1 min-w-0 text-left">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{u.displayName}</p>
                      {u.earthId && <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--i2-fill-secondary)] text-slate-500 dark:text-slate-300 shrink-0">{u.earthId}</span>}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">@{u.username} · {u.isOnline?'在线':(u.lastActiveAt?`最近 ${new Date(u.lastActiveAt).toLocaleDateString()}`:'离线')}</p>
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {isFriend ? (
                    <span className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300 text-[11px] font-medium inline-flex items-center justify-center">已好友</span>
                  ) : incoming ? (
                    <button onClick={()=>respondRequest(incoming.id,true,true)} className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center justify-center">通过</button>
                  ) : outgoing ? (
                    <span className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 dark:bg-white/[0.06] dark:border-white/10 dark:text-slate-400 text-[11px] inline-flex items-center justify-center">已申请</span>
                  ) : (
                    <button disabled={pendingRequestIds.has(u.id)} onClick={()=>sendFriendRequest(u.id)} className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-[var(--i2-brand)] hover:bg-[var(--i2-brand-hover)] text-[var(--i2-on-brand)] text-[11px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"><UserPlus className="w-3.5 h-3.5"/>加好友</button>
                  )}
                  <button onClick={()=>void openDirect(u.id)} className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill)] dark:bg-sky-500/15 dark:border-sky-400/30 dark:text-sky-200 text-[11px] font-medium inline-flex items-center justify-center gap-1"><MessageCircle className="w-3.5 h-3.5"/>私聊</button>
                  <button onClick={()=>void startCall('audio', { targetUserId: u.id })} disabled={!!callAction} className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill)] dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-300 text-[11px] font-medium inline-flex items-center justify-center gap-1"><Phone className="w-3.5 h-3.5"/>语音</button>
                  <button onClick={()=>void startCall('video', { targetUserId: u.id })} disabled={!!callAction} className="col-span-1 min-h-[38px] px-1.5 rounded-lg bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill)] dark:bg-sky-500/15 dark:border-sky-500/35 dark:text-sky-300 text-[11px] font-medium inline-flex items-center justify-center gap-1"><Video className="w-3.5 h-3.5"/>视频</button>
                </div>
              </div>
            );})}
            {!suggestedLoading && searchResults.length===0 && <div className="text-xs text-slate-500 text-center py-8">{userSearch.trim() ? '无匹配用户，可尝试输入完整用户名或邮箱' : '暂无其他注册用户'}</div>}
          </div>
        )}

        {tab === 'msgsearch' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-2 min-h-0">
            <input value={msgQuery} onChange={e=>setMsgQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') void doSearchMessages();}} placeholder="关键词（消息内容/附件名）" className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-sm sm:text-xs text-slate-900 dark:text-slate-200"/>
            <div className="grid grid-cols-2 gap-2">
              <select value={msgConvId} onChange={e=>{setMsgConvId(e.target.value); setMsgSender('');}} className="min-h-[40px] px-2 py-2 rounded-xl bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-xs text-slate-800 dark:text-slate-200">
                <option value="">全部会话</option>
                {conversations.filter(c=>c.type!=='country_room').map(c => <option key={c.id} value={c.id}>{c.name || c.id}</option>)}
              </select>
              <select value={msgSender} onChange={e=>setMsgSender(e.target.value)} className="min-h-[40px] px-2 py-2 rounded-xl bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-xs text-slate-800 dark:text-slate-200">
                <option value="">全部发送者</option>
                {(() => {
                  const opts: {id:string; name:string}[] = [];
                  const seen = new Set<string>();
                  const add = (id?:string,name?:string)=>{ if(!id||seen.has(id)) return; seen.add(id); opts.push({id,name:name||id}); };
                  add(currentUser?.id, currentUser?.displayName || '我');
                  for (const c of conversations) {
                    if (msgConvId && c.id !== msgConvId) continue;
                    if (c.otherUser) add(c.otherUser.id, c.otherUser.displayName);
                    for (const p of (c as any).members || []) add(p.id, p.displayName);
                    for (const pid of c.participantIds || []) add(pid, pid);
                  }
                  for (const f of friends) add(f.id, f.displayName);
                  return opts.map(o => <option key={o.id} value={o.id}>{o.name}</option>);
                })()}
              </select>
            </div>
            <button onClick={()=>void doSearchMessages()} disabled={msgSearching} className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold disabled:opacity-40">{msgSearching?'搜索中…':'搜索消息'}</button>
            <div className="text-[10px] text-slate-500">支持关键词、发送者、会话筛选</div>
            {msgResults.map(m => (
              <button key={m.id} onClick={()=>{ onSelectConversation(m.conversationId); setTab('chats'); setMobileShowChat(true); }} className="w-full text-left p-2.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] hover:bg-[var(--i2-fill)] space-y-1">
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">{(m as any).conversationName || m.conversationId}</span><span className="text-[10px] text-slate-500 shrink-0">{new Date(m.createdAt).toLocaleString()}</span></div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">{m.senderName}: {m.content || (m.attachments?.length ? `[附件] ${m.attachments.map(a=>a.name).join(', ')}` : '')}</p>
              </button>
            ))}
            {msgResults.length===0 && (msgQuery.trim()||msgSender||msgConvId) && !msgSearching && <div className="text-xs text-slate-500 text-center py-4">无匹配消息</div>}
          </div>
        )}
        {tab === 'privacy' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-3 min-h-0" dir={lang==='ar'?'rtl':'ltr'}>
            {(() => {
              const L = (zh:string,en:string,ar:string) => lang==='ar'?ar:lang==='en'?en:zh;
              const draft = normalizePrivacy(privacyDraft || privacy || defaultPrivacy());
              const self = (selectedProfile?.isSelf ? selectedProfile.user : (currentUser as any)) || {};
              const bindings = self.bindingStatus || {};
              const linked = Array.isArray(self.linkedIdentities) ? self.linkedIdentities : [];
              const Section = ({title, children}: any) => (<div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3 space-y-2"><p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{title}</p>{children}</div>);
              const Radio = ({name, value, label, desc}: any) => (
                <label className="flex items-start gap-2 py-1 cursor-pointer">
                  <input type="radio" name={name} checked={draft[name]===value} onChange={()=>updatePrivacy({ [name]: value })} className="mt-0.5 accent-sky-600" />
                  <span className="min-w-0"><span className="block text-[11px] text-slate-700 dark:text-slate-200">{label}</span>{desc && <span className="block text-[10px] text-slate-500">{desc}</span>}</span>
                </label>
              );
              const Toggle = ({k, label, desc}: any) => (
                <label className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0"><span className="block text-[11px] text-slate-700 dark:text-slate-200">{label}</span>{desc && <span className="block text-[10px] text-slate-500">{desc}</span>}</span>
                  <input type="checkbox" checked={!!draft[k]} onChange={e=>updatePrivacy({ [k]: e.target.checked })} className="h-4 w-4 accent-sky-600" />
                </label>
              );
              return (<>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{L('隐私与安全','Privacy & Security','الخصوصية والأمان')}</p>
                    <p className="text-[10px] text-slate-500">{L('设置保存在服务器并跨设备同步；服务器始终强制执行。','Settings are saved on server, synced across devices, and enforced by server.','يتم حفظ الإعدادات على الخادم ومزامنتها عبر الأجهزة ويفرضها الخادم.')}</p>
                  </div>
                  <button onClick={()=>{ void loadPrivacy(); void loadBlocked(); }} disabled={privacyLoading} className="text-[10px] px-2 py-1 rounded border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 disabled:opacity-40">{privacyLoading ? L('加载中…','Loading…','جارٍ التحميل…') : L('刷新','Reload','تحديث')}</button>
                </div>

                <Section title={L('个人资料可见性','Profile visibility','ظهور الملف الشخصي')}>
                  <Radio name="profileVisibility" value="everyone" label={L('所有人可见','Everyone','الجميع')} />
                  <Radio name="profileVisibility" value="friends" label={L('仅好友可见','Friends only','الأصدقاء فقط')} />
                  <Radio name="profileVisibility" value="self" label={L('仅自己可见','Only me','أنا فقط')} />
                </Section>

                <Section title={L('搜索可见性','Search visibility','ظهور البحث')}>
                  <Toggle k="searchableByUsername" label={L('允许通过用户名搜索','Searchable by username','قابل للبحث باسم المستخدم')} />
                  <Toggle k="searchableById" label={L('允许通过唯一 ID 搜索','Searchable by unique ID','قابل للبحث بالمعرّف الفريد')} />
                  <Toggle k="searchableByDisplayName" label={L('允许通过昵称搜索','Searchable by display name','قابل للبحث بالاسم المعروض')} />
                  <p className="text-[10px] text-slate-500">{L('关闭全部选项将使他人无法通过搜索找到你。','Disabling all options prevents others from finding you via search.','تعطيل جميع الخيارات يمنع الآخرين من العثور عليك عبر البحث.')}</p>
                </Section>

                <Section title={L('好友申请权限','Friend request permissions','أذونات طلبات الصداقة')}>
                  <Radio name="friendRequestPolicy" value="everyone" label={L('所有人','Everyone','الجميع')} />
                  <Radio name="friendRequestPolicy" value="mutual_group" label={L('仅共同群组用户','Mutual group members only','أعضاء المجموعات المشتركة فقط')} />
                  <Radio name="friendRequestPolicy" value="none" label={L('禁止陌生人申请','Do not accept requests','عدم قبول الطلبات')} />
                </Section>

                <Section title={L('在线状态与活跃时间','Online status & activity','حالة الاتصال والنشاط')}>
                  <Toggle k="showOnlineStatus" label={L('展示在线状态','Show online status','إظهار حالة الاتصال')} />
                  <Toggle k="showLastActive" label={L('展示最近活跃时间','Show last active time','إظهار آخر وقت نشاط')} />
                  <p className="text-[10px] text-slate-500">{L('关闭后，其他用户无法通过界面或接口获取被隐藏的信息。','When off, others cannot obtain hidden info via UI or APIs.','عند الإيقاف، لا يمكن للآخرين الحصول على المعلومات المخفية عبر الواجهة أو الواجهات البرمجية.')}</p>
                </Section>

                <Section title={L('陌生人消息','Messages from strangers','رسائل الغرباء')}>
                  <Radio name="strangerMessagePolicy" value="everyone" label={L('所有人可以发送','Everyone can message','يمكن للجميع الإرسال')} />
                  <Radio name="strangerMessagePolicy" value="friends" label={L('仅好友可以发送','Friends only','الأصدقاء فقط')} />
                  <Radio name="strangerMessagePolicy" value="mutual_group" label={L('仅共同群组用户可以发送','Friends or mutual group members','الأصدقاء أو أعضاء المجموعات المشتركة')} />
                </Section>

                <Section title={L('已读回执','Read receipts','إيصالات القراءة')}>
                  <Toggle k="readReceipts" label={L('发送已读回执','Send read receipts','إرسال إيصالات القراءة')} desc={L('关闭后，你仍可正常阅读消息，但不会向对方发送新的已读状态。','When off, you can still read messages but won’t send new read status to others.','عند الإيقاف، يمكنك قراءة الرسائل لكن لن ترسل حالة القراءة للآخرين.')} />
                </Section>

                <Section title={L('屏蔽名单','Blocked users','المستخدمون المحظورون')}>
                  <p className="text-[10px] text-slate-500">{L('屏蔽会阻止新的好友申请和受限的私聊互动，抑制对方通知，并隐藏相应在线状态；不会自动删除历史记录或移除共同群组。','Blocking prevents new friend requests and restricted direct interactions, suppresses notifications, and hides presence; it does not auto-delete history or remove mutual groups.','يمنع الحظر طلبات الصداقة الجديدة والتفاعلات المباشرة المقيدة ويخفي الحالة؛ ولا يحذف السجل تلقائيًا ولا يزيل المجموعات المشتركة.')}</p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto overscroll-contain">
                    {blocked.map(b => (
                      <div key={b.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-xs">
                        <button onClick={()=>void openProfile(b.id)} className="flex items-center gap-2 min-w-0 text-left">
                          <img src={b.avatar} alt="" className="w-7 h-7 rounded-full object-cover" />
                          <span className="text-slate-800 dark:text-slate-200 truncate">{b.displayName}</span>
                        </button>
                        <button onClick={()=>void unblockUser(b.id)} className="text-sky-600 dark:text-sky-300 shrink-0">{L('解除屏蔽','Unblock','إلغاء الحظر')}</button>
                      </div>
                    ))}
                    {blocked.length===0 && <div className="text-xs text-slate-500 py-2">{L('暂无屏蔽用户','No blocked users','لا يوجد مستخدمون محظورون')}</div>}
                  </div>
                </Section>

                <Section title={L('聊天记录管理','Chat history management','إدارة سجل الدردشة')}>
                  <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <p>• {L('清除当前设备本地缓存：仅清理本设备内存中的会话视图，不影响服务器或其他设备。','Clear local cache on this device: clears in-memory view only; does not affect server or other devices.','مسح ذاكرة التخزين المؤقت المحلية: يمسح العرض المحلي فقط.')}</p>
                    <p>• {L('删除自己视图中的聊天记录：在会话中使用“清除记录”，仅对你隐藏，不删除对方记录。','Delete chat history in your view: use “Clear” in a conversation to hide for you only.','حذف السجل من عرضك: استخدم "مسح" داخل المحادثة لإخفائه لك فقط.')}</p>
                    <p>• {L('删除单条消息：对你删除单条消息，不影响对方。','Delete a single message: removes it for you only.','حذف رسالة واحدة: يزيلها لك فقط.')}</p>
                    <p>• {L('双方撤回消息：撤回对双方生效（按现有撤回机制与时效）。','Recall for both sides: follows existing recall behavior/timing.','سحب الرسالة للطرفين: وفق آلية السحب الحالية.')}</p>
                    <button onClick={()=>{ setMessages([]); setNotice(L('已清除本设备会话缓存视图','Cleared local conversation cache view','تم مسح عرض ذاكرة المحادثات المحلية')); }} className="mt-1 px-3 py-1.5 rounded-lg border border-[var(--i2-border)] text-slate-700 dark:text-slate-200 hover:bg-[var(--i2-fill)]">{L('清除当前设备本地缓存','Clear local device cache','مسح ذاكرة الجهاز المحلية')}</button>
                  </div>
                </Section>

                <Section title={L('账户安全信息','Account security','أمان الحساب')}>
                  <div className="grid grid-cols-1 gap-2 text-[11px]">
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5"><p className="text-slate-500">{L('唯一用户 ID','Unique User ID','معرّف المستخدم الفريد')}</p><p className="text-slate-800 dark:text-slate-200 break-all mt-0.5">{self.id || '-'}</p></div>
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5"><p className="text-slate-500">Email</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{bindings.email?.bound ? `${bindings.email?.value || L('已绑定','Bound','مرتبط')} (${bindings.email?.verified?L('已验证','verified','موثّق'):L('未验证','unverified','غير موثّق')})` : L('未绑定','Not bound','غير مرتبط')}</p></div>
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5"><p className="text-slate-500">{L('手机','Phone','الهاتف')}</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{bindings.phone?.bound ? `${bindings.phone?.value || L('已绑定','Bound','مرتبط')} (${bindings.phone?.verified?L('已验证','verified','موثّق'):L('未验证','unverified','غير موثّق')})` : L('未绑定','Not bound','غير مرتبط')}</p></div>
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5"><p className="text-slate-500">Google</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{bindings.google?.bound ? L('已绑定','Bound','مرتبط') : L('未绑定 (config required)','Not bound (config required)','غير مرتبط (يتطلب إعدادًا)')}</p></div>
                    <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5"><p className="text-slate-500">WeChat</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{bindings.wechat?.bound ? L('已绑定','Bound','مرتبط') : L('未绑定 (config required)','Not bound (config required)','غير مرتبط (يتطلب إعدادًا)')}</p></div>
                    {Array.isArray(linked) && linked.length > 0 && <p className="text-[10px] text-slate-500">{L('已关联身份','Linked identities','الهويات المرتبطة')}: {linked.map((i:any)=>i.provider).join(', ')}</p>}
                  </div>
                </Section>

                <div className="sticky bottom-0 bg-[var(--i2-surface-elevated)] backdrop-blur-xl py-2 border-t border-[var(--i2-border)] flex items-center justify-between gap-2">
                  <div className="text-[10px] min-h-[16px]">
                    {privacyStatus==='saving' && <span className="text-sky-600 dark:text-sky-300">{L('保存中…','Saving…','جارٍ الحفظ…')}</span>}
                    {privacyStatus==='saved' && <span className="text-emerald-600 dark:text-emerald-300">{L('已保存并同步','Saved & synced','تم الحفظ والمزامنة')}</span>}
                    {privacyStatus==='error' && <span className="text-rose-600 dark:text-rose-300">{L('保存失败','Save failed','فشل الحفظ')}{privacyError?`: ${privacyError}`:''}</span>}
                    {privacyStatus==='idle' && privacyError && <span className="text-rose-600 dark:text-rose-300">{privacyError}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={()=>void loadPrivacy()} className="text-[10px] px-3 py-1.5 rounded border border-[var(--i2-border)] text-slate-600 dark:text-slate-300">{L('重置','Reset','إعادة تعيين')}</button>
                    <button onClick={()=>void savePrivacy()} disabled={privacySaving || !privacyDraft} className="text-[10px] px-3 py-1.5 rounded bg-sky-600 text-white font-semibold disabled:opacity-40">{L('保存设置','Save settings','حفظ الإعدادات')}</button>
                  </div>
                </div>
              </>);
            })()}
          </div>
        )}

        {tab === 'notifs' && (
          <div className="flex-1 overflow-y-auto overscroll-contain space-y-2 min-h-0">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{lang==='ar' ? 'مركز الإشعارات' : lang==='en' ? 'Notification Center' : '通知中心'} · {lang==='ar' ? 'غير مقروء' : lang==='en' ? 'Unread' : '未读'} {notifUnread}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button onClick={()=>{ setShowNotifSettings((v:boolean)=>!v); if (!notifPrefs) void loadNotifPrefs(); }} className={`p-1.5 rounded border ${showNotifSettings?'border-sky-300 text-sky-700 bg-sky-50 dark:border-sky-400/35 dark:text-sky-200 dark:bg-sky-400/10':'border-[var(--i2-border)] text-slate-600 dark:text-slate-300 hover:bg-[var(--i2-fill)]'}`} title={lang==='ar'?'الإعدادات':lang==='en'?'Settings':'设置'}><Settings className="w-3.5 h-3.5"/></button>
                <button onClick={()=>void loadNotifications()} className="text-[11px] text-sky-600 dark:text-sky-300">{lang==='ar'?'تحديث':lang==='en'?'Refresh':'刷新'}</button>
                <button onClick={()=>void markAllNotifsRead()} className="text-[11px] text-sky-600 dark:text-sky-300 inline-flex items-center gap-1"><CheckCheck className="w-3 h-3"/>{lang==='ar'?'قراءة الكل':lang==='en'?'Read all':'全部已读'}</button>
              </div>
            </div>

            {showNotifSettings && (
              <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-sunken)] p-3 space-y-3" dir={lang==='ar'?'rtl':'ltr'}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{lang==='ar'?'إعدادات الإشعارات':lang==='en'?'Notification Settings':'通知设置'}</p>
                    <p className="text-[10px] text-slate-500">{lang==='ar'?'تُحفظ على الخادم وتُزامن عبر الأجهزة.':lang==='en'?'Saved on server and synced across devices.':'保存在服务器并跨设备同步。'}</p>
                  </div>
                  <button onClick={()=>void loadNotifPrefs()} disabled={notifPrefsLoading} className="text-[10px] px-2 py-1 rounded border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 disabled:opacity-40">{notifPrefsLoading ? (lang==='ar'?'جارٍ التحميل…':lang==='en'?'Loading…':'加载中…') : (lang==='ar'?'إعادة تحميل':lang==='en'?'Reload':'重载')}</button>
                </div>
                {(() => {
                  const draft = notifPrefsDraft || notifPrefs || defaultNotifPrefs();
                  const row = (key: string, label: string, desc?: string) => (
                    <label key={key} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="min-w-0">
                        <span className="block text-[11px] text-slate-700 dark:text-slate-200">{label}</span>
                        {desc && <span className="block text-[10px] text-slate-500">{desc}</span>}
                      </span>
                      <input type="checkbox" checked={!!draft[key]} onChange={e=>updateNotifPref({ [key]: e.target.checked })} className="h-4 w-4 accent-sky-600" />
                    </label>
                  );
                  return (
                    <div className="space-y-1">
                      {row('messages', lang==='ar'?'إشعارات الرسائل الجديدة':lang==='en'?'New message notifications':'新消息通知')}
                      {row('friendRequests', lang==='ar'?'إشعارات طلبات الصداقة':lang==='en'?'Friend request notifications':'好友申请通知')}
                      {row('friendAccepted', lang==='ar'?'إشعارات قبول الصداقة':lang==='en'?'Friend accepted notifications':'好友通过通知')}
                      {row('groupEvents', lang==='ar'?'إشعارات المجموعة والإدارة':lang==='en'?'Group & admin event notifications':'群聊/群邀请/群管理通知')}
                      <div className="h-px bg-[var(--i2-fill-secondary)] my-1" />
                      {row('desktop', lang==='ar'?'إشعارات سطح المكتب':lang==='en'?'Desktop system notifications':'桌面系统通知', lang==='ar'?'يتطلب إذن النظام/إلكترون.':lang==='en'?'Requires system/Electron permission.':'需系统/Electron 权限。')}
                      {row('sound', lang==='ar'?'صوت الإشعار':lang==='en'?'Notification sound':'通知声音')}
                      <div className="h-px bg-[var(--i2-fill-secondary)] my-1" />
                      {row('dndEnabled', lang==='ar'?'وضع عدم الإزعاج':lang==='en'?'Do Not Disturb':'免打扰模式', lang==='ar'?'يُكتم الصوت والتنبيهات مع استمرار حفظ الرسائل والإشعارات.':lang==='en'?'Mutes alerts/sound; messages and notifications are still saved.':'静音并关闭提醒；消息和通知仍正常接收保存。')}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1">
                          <span>{lang==='ar'?'وقت البدء':lang==='en'?'Start time':'开始时间'}</span>
                          <input type="time" value={draft.dndStart || '22:00'} onChange={e=>updateNotifPref({ dndStart: e.target.value })} disabled={!draft.dndEnabled} className="w-full px-2 py-1.5 rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-xs text-slate-800 dark:text-slate-200 disabled:opacity-50" />
                        </label>
                        <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1">
                          <span>{lang==='ar'?'وقت الانتهاء':lang==='en'?'End time':'结束时间'}</span>
                          <input type="time" value={draft.dndEnd || '08:00'} onChange={e=>updateNotifPref({ dndEnd: e.target.value })} disabled={!draft.dndEnabled} className="w-full px-2 py-1.5 rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-xs text-slate-800 dark:text-slate-200 disabled:opacity-50" />
                        </label>
                      </div>
                      {draft.dndEnabled && draft.dndStart === draft.dndEnd && <p className="text-[10px] text-amber-600 dark:text-amber-300">{lang==='ar'?'وقت البدء والانتهاء متطابقان — لن يتم تفعيل عدم الإزعاج.':lang==='en'?'Start and end are equal — DND will not activate.':'开始与结束时间相同 — 免打扰不会生效。'}</p>}
                    </div>
                  );
                })()}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="text-[10px] min-h-[16px]">
                    {notifPrefsStatus==='saving' && <span className="text-sky-600 dark:text-sky-200">{lang==='ar'?'جارٍ الحفظ…':lang==='en'?'Saving…':'保存中…'}</span>}
                    {notifPrefsStatus==='saved' && <span className="text-emerald-600 dark:text-emerald-300">{lang==='ar'?'تم الحفظ':lang==='en'?'Saved':'保存成功'}</span>}
                    {notifPrefsStatus==='error' && <span className="text-rose-600 dark:text-rose-300">{lang==='ar'?'فشل الحفظ':lang==='en'?'Save failed':'保存失败'}{notifPrefsError?`: ${notifPrefsError}`:''}</span>}
                    {notifPrefsStatus==='idle' && notifPrefsError && <span className="text-rose-600 dark:text-rose-300">{notifPrefsError}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={()=>{ void ensureAudioUnlocked(); void playNotifSound(); }} className="text-[10px] px-2 py-1 rounded border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 hover:bg-[var(--i2-fill)] inline-flex items-center gap-1"><Volume2 className="w-3 h-3"/>{lang==='ar'?'اختبار':lang==='en'?'Test':'测试'}</button>
                    <button onClick={()=>void saveNotifPrefs()} disabled={notifPrefsSaving || !notifPrefsDraft} className="text-[10px] px-3 py-1.5 rounded bg-sky-600 text-white font-semibold disabled:opacity-40">{lang==='ar'?'حفظ':lang==='en'?'Save':'保存'}</button>
                  </div>
                </div>
              </div>
            )}

            {notifications.map(n => (
              <div key={n.id} className={`p-2.5 rounded-xl border text-left space-y-1 ${n.read ? 'border-slate-200 bg-[var(--i2-surface)] border-[var(--i2-border)]' : 'border-sky-200 bg-sky-50/70 dark:border-sky-700/40 dark:bg-sky-950/20'}`}>
                <button onClick={()=>void openNotification(n)} className="w-full text-left space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {n.actorAvatar ? <img src={n.actorAvatar} alt="" className="w-6 h-6 rounded-full object-cover"/> : <div className="w-6 h-6 rounded-full bg-[var(--i2-fill-secondary)] flex items-center justify-center"><Bell className="w-3 h-3 text-slate-500 dark:text-slate-300"/></div>}
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-200 truncate">{n.title || (lang==='ar'?'إشعار':lang==='en'?'Notification':'通知')}</p>
                    </div>
                    {!n.read && <span className="w-2 h-2 rounded-full bg-sky-500 mt-1 shrink-0"/>}
                  </div>
                  {n.body && <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">{n.body}</p>}
                  <p className="text-[10px] text-slate-400 dark:text-slate-500">{new Date(n.createdAt).toLocaleString()}</p>
                </button>
                <div className="flex items-center gap-2 pt-1">
                  {!n.read && <button onClick={()=>void markNotifRead(n.id)} className="text-[10px] px-2 py-1 rounded bg-[var(--i2-fill-secondary)] text-slate-700 dark:text-slate-200">{lang==='ar'?'وضع علامة مقروء':lang==='en'?'Mark read':'标记已读'}</button>}
                  <button onClick={()=>void deleteNotif(n.id)} className="text-[10px] px-2 py-1 rounded bg-[var(--i2-fill-secondary)] text-rose-600 dark:text-rose-300 inline-flex items-center gap-1"><Trash2 className="w-3 h-3"/>{lang==='ar'?'حذف':lang==='en'?'Delete':'删除'}</button>
                </div>
              </div>
            ))}
            {notifHasMore && <button onClick={()=>void loadNotifications({ append: true, before: notifNextBefore || undefined })} disabled={notifLoading} className="w-full text-[11px] px-3 py-2 rounded-xl border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 hover:bg-[var(--i2-fill)] disabled:opacity-40">{notifLoading?(lang==='ar'?'جارٍ التحميل…':lang==='en'?'Loading…':'加载中…'):(lang==='ar'?'تحميل المزيد':lang==='en'?'Load more':'加载更多')}</button>}
            {notifications.length===0 && !notifLoading && <div className="text-xs text-slate-500 text-center py-8">{lang==='ar'?'لا توجد إشعارات':lang==='en'?'No notifications':'暂无通知'}</div>}
            {notifLoading && notifications.length===0 && <div className="text-xs text-slate-500 text-center py-8">{lang==='ar'?'جارٍ التحميل…':lang==='en'?'Loading…':'加载中…'}</div>}
          </div>
        )}
      </aside>

      {/* Right: Clean Chat Stage */}
      <main className={`flex-1 bg-[var(--color-one-bg)]/35 flex-col overflow-hidden min-h-0 ${drawerMode ? (mobileShowChat ? 'flex' : 'hidden') : (mobileShowChat ? 'flex' : 'hidden lg:flex')}`}>
        <div className="px-3 py-2.5 sm:px-5 sm:py-3 border-b border-[var(--color-one-border)] flex items-center justify-between gap-2 bg-[var(--color-one-surface)] shrink-0">
          <div className="min-w-0 flex items-center gap-2.5 flex-1">
            <button type="button" onClick={()=>setMobileShowChat(false)} className={`${drawerMode ? '' : 'lg:hidden'} rounded-xl border border-[var(--color-one-border)] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] shrink-0 min-h-[38px] min-w-[38px] inline-flex items-center justify-center cursor-pointer`} aria-label="Back"><ChevronLeft className="w-5 h-5"/></button>
            {activeConv?.type !== 'global_channel' && (
              <div className="relative shrink-0 hidden xs:block sm:block">
                <img src={activeConv?.otherUser?.avatar || activeConv?.avatar || '/earth-one-cover.jpg'} alt={activeConv?.name || 'Chat'} className="w-9 h-9 rounded-full object-cover border border-[var(--color-one-border)]" />
                {(activeConv?.otherUser?.isOnline || activeConv?.isOnline) && <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--color-one-surface)]" />}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-sm text-[var(--color-one-text)] truncate flex items-center gap-2">
                <span className="truncate">{activeConv?.name || 'Chat'}</span>
                {activeConv?.type==='group' && <span className="text-[11px] font-normal text-[var(--color-one-text-dim)] shrink-0">· 群聊</span>}
              </h3>
              <p className="text-[11px] text-[var(--color-one-text-muted)] truncate">
                {typingNames ? `${typingNames} 正在输入…` : (activeConv?.otherUser?.isOnline || activeConv?.isOnline ? '在线' : wsStatus === 'open' ? '实时连接' : wsStatus === 'connecting' ? '正在恢复连接…' : '同步就绪')}
              </p>
            </div>
          </div>
          {wsStatus === 'closed' && (
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new Event('online'));
                void onRefreshConversations?.();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--qi-bronze)] bg-[var(--qi-bronze-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--qi-bronze)] hover:opacity-90 cursor-pointer shrink-0"
              title={lang === 'ar' ? 'إعادة الاتصال' : lang === 'en' ? 'Reconnect' : '点击立即恢复实时连接'}
            >
              <RefreshCw className="w-3 h-3" />
              <span>{lang === 'ar' ? 'إعادة اتصال' : lang === 'en' ? 'Reconnect' : '重连'}</span>
            </button>
          )}
          <div className="flex items-center gap-1 sm:gap-1.5 text-xs shrink-0">
            {canStartCallHere && (
              <>
                <button type="button" onClick={()=>void startCall('audio')} disabled={!!callAction || (activeCall && ['ringing','connecting','active','reconnecting'].includes(activeCall.status))} className="min-h-[36px] min-w-[36px] sm:px-2.5 rounded-xl border border-[var(--color-one-border)] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer" title={lang==='ar'?'مكالمة صوتية':lang==='en'?'Audio call':'语音通话'}><Phone className="w-4 h-4"/><span className="hidden md:inline text-xs font-medium">语音</span></button>
                <button type="button" onClick={()=>void startCall('video')} disabled={!!callAction || (activeCall && ['ringing','connecting','active','reconnecting'].includes(activeCall.status))} className="min-h-[36px] min-w-[36px] sm:px-2.5 rounded-xl border border-[var(--color-one-border)] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer" title={lang==='ar'?'مكالمة فيديو':lang==='en'?'Video call':'视频通话'}><Video className="w-4 h-4"/><span className="hidden md:inline text-xs font-medium">视频</span></button>
              </>
            )}
            {activeConv?.type === 'group' && <button type="button" onClick={()=>{ setShowGroupPanel(v=>!v); if (!showGroupPanel) void loadGroupDetail(activeConv.id); }} className="min-h-[36px] min-w-[36px] rounded-xl text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] inline-flex items-center justify-center cursor-pointer" title="群信息"><Info className="w-4 h-4"/></button>}
            <button type="button" onClick={()=>{ setInChatSearchOpen(v=>!v); setInChatResults([]); }} className={`min-h-[36px] min-w-[36px] rounded-xl inline-flex items-center justify-center cursor-pointer ${inChatSearchOpen ? 'bg-sky-500/14 text-sky-600 dark:text-cyan-300' : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'}`} title="会话内查找"><Search className="w-4 h-4"/></button>
            <button type="button" onClick={()=>setShowTranslateBar(v=>!v)} className={`sm:hidden min-h-[36px] min-w-[36px] rounded-xl inline-flex items-center justify-center cursor-pointer ${autoTranslate ? 'bg-sky-500/14 text-sky-600 dark:text-cyan-300' : 'text-[var(--color-one-text-muted)]'}`} title="实时翻译"><Languages className="w-4 h-4"/></button>
            <div className="hidden sm:flex items-center gap-1.5 pl-1">
              <Languages className="w-3.5 h-3.5 text-[var(--color-one-text-dim)]" />
              <select value={targetTranslateLang} onChange={e=>setTargetTranslateLang(e.target.value)} className="bg-transparent border border-[var(--color-one-border)] rounded-lg px-2 py-1 text-[var(--color-one-text)] text-xs outline-none max-w-[148px]">
                <option value="English">English</option>
                <option value="Chinese">中文 · 普通话</option>
                <option value="zh-yue">中文 · 粤语</option>
                <option value="ar-levant">阿语 · 约旦/黎凡特</option>
                <option value="ar-msa">阿语 · 标准语</option>
                <option value="ar-egypt">阿语 · 埃及方言</option>
                <option value="ar-gulf">阿语 · 海湾方言</option>
                <option value="ar-maghreb">阿语 · 马格里布</option>
                <option value="ja-polite">日语 · 礼貌敬语</option>
                <option value="ja-casual">日语 · 口语</option>
                <option value="Spanish">Español</option>
                <option value="French">Français</option>
                <option value="Russian">Русский</option>
              </select>
              <button
                type="button"
                onClick={() => setTranslateRegister(r => r === 'natural' ? 'formal' : r === 'formal' ? 'colloquial' : 'natural')}
                title="切换翻译语域（自然 / 正式 / 街头口语）"
                className="px-2 py-1 rounded-lg text-[11px] border border-[var(--color-one-border)] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer whitespace-nowrap"
              >
                {translateRegister === 'formal' ? '正式' : translateRegister === 'colloquial' ? '口语' : '自然'}
              </button>
              <button type="button" onClick={()=>setAutoTranslate(v=>!v)} className={`px-2 py-1 rounded-lg text-[11px] border font-semibold cursor-pointer whitespace-nowrap ${autoTranslate ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] border-sky-400/50' : 'border-[var(--color-one-border)] text-[var(--color-one-text-muted)]'}`}>{autoTranslate ? '自动译' : '关闭'}</button>
              {onOpenInterpreter && (
                <button
                  type="button"
                  onClick={onOpenInterpreter}
                  title="进入面对面实时同声传译台"
                  className="px-2 py-1 rounded-lg text-[11px] border border-[#C84630]/35 text-[#C84630] dark:text-[#E07A5F] hover:bg-[#C84630]/10 font-medium cursor-pointer whitespace-nowrap"
                >
                  同声传译
                </button>
              )}
            </div>
            <button type="button" onClick={()=>void fetchMessages(false)} className="min-h-[36px] min-w-[36px] rounded-xl text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] inline-flex items-center justify-center cursor-pointer" title="刷新"><RefreshCw className="w-4 h-4"/></button>
          </div>
        </div>

        {inChatSearchOpen && (
          <div className="px-3 py-2 bg-[var(--i2-surface-sunken)] border-b border-[var(--i2-border)] space-y-2 shrink-0">
            <div className="flex items-center gap-2">
              <input
                value={inChatQuery}
                onChange={e => { setInChatQuery(e.target.value); void runInChatSearch(e.target.value); }}
                placeholder="在当前会话中查找消息或附件…"
                className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-sky-400"
              />
              <button type="button" onClick={()=>{ setInChatSearchOpen(false); setInChatQuery(''); setInChatResults([]); }} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"><X className="w-4 h-4"/></button>
            </div>
            {inChatQuery.trim() && (
              <div className="max-h-36 overflow-y-auto overscroll-contain space-y-1 text-xs">
                {inChatSearching && <p className="text-[var(--i2-text-secondary)] py-1">查找中…</p>}
                {!inChatSearching && inChatResults.length === 0 && <p className="text-[var(--i2-text-secondary)] py-1">未找到匹配消息</p>}
                {inChatResults.map(r => (
                  <button key={r.id} type="button" onClick={() => scrollToMessage(r.id)} className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[var(--i2-fill-secondary)] hover:bg-sky-50 dark:hover:bg-sky-500/15 flex items-center justify-between gap-2">
                    <span className="truncate text-slate-700 dark:text-slate-200"><b>{r.senderName}:</b> {r.content || '[附件]'}</span>
                    <span className="text-[11px] text-[var(--i2-text-tertiary)] shrink-0 tabular-nums">{new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {showTranslateBar && (
          <div className="sm:hidden px-3 py-2 bg-[var(--i2-surface-sunken)] border-b border-[var(--i2-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <Languages className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
              <select value={targetTranslateLang} onChange={e=>setTargetTranslateLang(e.target.value)} className="bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)] rounded-lg px-2 py-1 text-slate-800 dark:text-slate-200 text-xs max-w-[140px]">
                <option value="English">English</option>
                <option value="Chinese">中文 · 普通话</option>
                <option value="zh-yue">中文 · 粤语</option>
                <option value="ar-levant">阿语 · 约旦/黎凡特</option>
                <option value="ar-msa">阿语 · 标准语</option>
                <option value="ar-egypt">阿语 · 埃及方言</option>
                <option value="ar-gulf">阿语 · 海湾方言</option>
                <option value="ar-maghreb">阿语 · 马格里布</option>
                <option value="ja-polite">日语 · 礼貌敬语</option>
                <option value="ja-casual">日语 · 口语</option>
                <option value="Spanish">Español</option>
                <option value="French">Français</option>
                <option value="Russian">Русский</option>
              </select>
              <button
                type="button"
                onClick={() => setTranslateRegister(r => r === 'natural' ? 'formal' : r === 'formal' ? 'colloquial' : 'natural')}
                className="px-2 py-1 rounded-lg border border-[var(--i2-border)] text-[var(--color-one-text-muted)] text-[11px]"
              >
                {translateRegister === 'formal' ? '正式' : translateRegister === 'colloquial' ? '口语' : '自然'}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={()=>setAutoTranslate(v=>!v)} className={`px-2.5 py-1 rounded-lg text-xs border font-medium ${autoTranslate?'bg-sky-600 text-white border-sky-600':'bg-slate-100 text-slate-500 border-slate-200 dark:bg-white/[0.06] dark:text-slate-400 dark:border-white/10'}`}>{autoTranslate?'自动翻译开':'已关闭'}</button>
              {onOpenInterpreter && (
                <button type="button" onClick={onOpenInterpreter} className="px-2.5 py-1 rounded-lg text-xs border border-[#C84630]/40 text-[#C84630] dark:text-[#E07A5F] font-medium">同声传译</button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3 min-h-0">
          {hasMore && <div className="text-center"><button disabled={loadingMore} onClick={async()=>{ if(!messages[0]) return; setLoadingMore(true); await fetchMessages(true, messages[0].id); setLoadingMore(false); }} className="text-[11px] px-3 py-1 rounded-full border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 hover:bg-[var(--i2-fill)]">加载更早消息</button></div>}
          {connError && <div className="rounded-xl border border-[var(--i2-border-strong)] dark:border-amber-700/50 bg-[var(--i2-fill-secondary)] dark:bg-amber-950/30 px-3 py-2 text-[11px] text-[var(--i2-text-secondary)] dark:text-amber-200 flex items-center justify-between gap-2"><span>{connError}</span><button onClick={()=>{setConnError(null); void fetchMessages(false);}} className="px-2 py-1 rounded bg-[var(--i2-fill)] dark:bg-amber-800/50">重试</button></div>}
          {messages.map(msg => {
            const isMe = msg.senderId === currentUser?.id;
            const showOrig = !!showOriginalMap[msg.id];
            const quotedMsg = msg.replyToId ? messages.find(x => x.id === msg.replyToId) : null;
            const reactionEntries = Object.entries(msg.reactions || {}).filter(([, ids]) => Array.isArray(ids) && ids.length > 0);
            if (msg.recalled) return <div key={msg.id} className="text-center text-[11px] text-slate-400 dark:text-slate-500 py-1">消息已撤回</div>;
            return (
              <div
                key={msg.id}
                ref={el => { msgElRefs.current[msg.id] = el; }}
                className={`one-msg-in flex items-start gap-2.5 transition-[background-color,box-shadow] duration-300 rounded-xl p-1 -m-1 ${isMe?'flex-row-reverse':''} ${highlightMsgId===msg.id?'bg-sky-500/10 ring-2 ring-sky-400/50':''}`}
              >
                <img src={msg.senderAvatar} alt="" className="w-8 h-8 rounded-full object-cover border border-[var(--i2-border)] mt-1"/>
                <div className={`max-w-[min(42rem,88%)] sm:max-w-[min(42rem,85%)] ${isMe?'items-end':'items-start'}`}>
                  <div className={`flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mb-1 ${isMe?'justify-end':''}`}><span className="font-semibold text-slate-700 dark:text-slate-300">{msg.senderName}</span><span>{new Date(msg.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</span></div>
                  <div className={`p-3 rounded-2xl text-sm leading-relaxed space-y-2 ${isMe ? 'border border-[var(--i2-brand)] bg-[var(--i2-brand)] text-[var(--i2-on-brand)] rounded-tr-sm shadow-[var(--i2-shadow-sm)]' : 'i2-glass text-[var(--i2-text)] rounded-tl-sm'}`}>
                    {msg.replyToId && (
                      <button
                        type="button"
                        onClick={() => quotedMsg && scrollToMessage(quotedMsg.id)}
                        className="w-full text-left text-[11px] opacity-90 border-l-2 border-current/45 pl-2 py-0.5 rounded-r bg-black/10 dark:bg-white/5 hover:opacity-100"
                      >
                        <span className="font-semibold block truncate">{quotedMsg ? quotedMsg.senderName : '引用消息'}</span>
                        <span className="block truncate opacity-80">{quotedMsg ? (quotedMsg.recalled ? '消息已撤回' : (quotedMsg.content || '[附件/语音]')) : '跳转原消息'}</span>
                      </button>
                    )}
                    {msg.attachments && msg.attachments.length>0 && (() => {
                      const imgs = (msg.attachments || []).filter(a => a.type === 'image');
                      return (
                        <div className="space-y-2">
                          {msg.attachments.map((a) => a.type === 'image' ? (
                            <div key={a.id} className="space-y-1">
                              {imgErrors[a.id] ? (
                                <div className="text-xs rounded-lg border border-rose-400/40 bg-rose-950/30 px-3 py-2 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5"/>图片加载失败</span><button onClick={()=>setImgErrors(m=>{const n={...m}; delete n[a.id]; return n;})} className="underline">重试</button></div>
                              ) : (
                                <button type="button" onClick={()=>setLightbox({ items: imgs.map(i=>({url: authFileUrl(i.url), name: i.name})), index: Math.max(0, imgs.findIndex(i=>i.id===a.id)) })} className="block">
                                  <img src={authFileUrl(a.url)} alt={a.name} loading="lazy" onError={()=>setImgErrors(m=>({...m,[a.id]:true}))} className="max-h-56 rounded-lg border border-[var(--i2-border)] cursor-zoom-in"/>
                                </button>
                              )}
                              <div className="flex items-center justify-between gap-2 text-[10px] opacity-80"><span className="truncate">{a.name}</span><button onClick={()=>void downloadAttachment(a)} className="inline-flex items-center gap-1 underline shrink-0"><Download className="w-3 h-3"/>{dlState[a.id]==='downloading'?'下载中…':dlState[a.id]==='error'?'重试下载':'下载'}</button></div>
                            </div>
                          ) : (a.type === 'audio' || (a.mimeType || '').startsWith('audio/')) ? (
                            <div key={a.id} className="rounded-xl border border-current/20 bg-black/10 dark:bg-black/25 p-2.5 space-y-1.5 min-w-[220px] sm:min-w-[265px]">
                              <div className="flex items-center justify-between gap-2 text-[11px] opacity-90">
                                <span className="inline-flex items-center gap-1 font-medium"><Mic className="w-3.5 h-3.5"/>高清语音</span>
                                <span className="text-[10px] opacity-75">{formatBytes(a.size)}</span>
                              </div>
                              <VoiceAudioPlayer src={authFileUrl(a.url)} durationSec={a.durationSec} isMe={isMe} />
                            </div>
                          ) : (
                            <div key={a.id} className="rounded-xl border border-current/15 bg-black/5 dark:bg-black/20 p-2.5 space-y-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <FileText className="w-4 h-4 mt-0.5 shrink-0"/>
                                <div className="min-w-0 flex-1"><p className="text-xs font-semibold truncate">{a.name}</p><p className="text-[10px] opacity-80">{a.mimeType || 'file'} · {formatBytes(a.size)}</p></div>
                              </div>
                              {(a.mimeType === 'application/pdf' || a.mimeType === 'text/plain') && (
                                <button type="button" onClick={()=>setLightbox({ items: [{ url: authFileUrl(a.url), name: a.name, type: a.mimeType } as any], index: 0 })} className="text-[11px] underline inline-flex items-center gap-1"><Eye className="w-3 h-3"/>预览</button>
                              )}
                              <div className="flex items-center gap-2 text-[11px]">
                                <button onClick={()=>void downloadAttachment(a)} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-black/10 dark:bg-white/10 hover:bg-black/15"><Download className="w-3 h-3"/>{dlState[a.id]==='downloading'?'下载中…':dlState[a.id]==='error'?'下载失败·重试':'下载'}</button>
                                {dlState[a.id]==='done' && <span className="opacity-80">已下载</span>}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    {msg.translatedContent && !showOrig ? (
                      <div>
                        <p
                          dir={/[\u0600-\u06FF]/.test(msg.translatedContent) ? 'rtl' : 'ltr'}
                          className={`whitespace-pre-wrap break-words ${/[\u0600-\u06FF]/.test(msg.translatedContent) ? 'font-[Amiri] text-[15px] leading-[1.75]' : ''}`}
                        >
                          {msg.translatedContent}
                        </p>
                        {(msg.translatedPhonetic || msg.translatedStandard || msg.translatedDialectNote || msg.detectedDialect) && dialectDetailMap[msg.id] && (
                          <div className="mt-1.5 rounded-lg border border-current/15 bg-black/10 dark:bg-black/25 px-2.5 py-1.5 text-[11px] space-y-1">
                            {msg.detectedDialect && (
                              <p className="opacity-85">识别语种/方言：{msg.detectedDialect}</p>
                            )}
                            {msg.translatedPhonetic && (
                              <p className="font-mono text-[10px] opacity-85">读音：{msg.translatedPhonetic}</p>
                            )}
                            {msg.translatedStandard && (
                              <p dir={/[\u0600-\u06FF]/.test(msg.translatedStandard) ? 'rtl' : 'ltr'} className="opacity-90">
                                标准语对照：{msg.translatedStandard}
                              </p>
                            )}
                            {msg.translatedDialectNote && (
                              <p className="opacity-80">{msg.translatedDialectNote}</p>
                            )}
                          </div>
                        )}
                        <div className="mt-1 text-[10px] opacity-85 flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3"/>
                            <span>{msg.translatedTo ? `译 · ${msg.translatedTo}` : '译文'}</span>
                          </span>
                          <div className="flex items-center gap-2">
                            {(msg.translatedPhonetic || msg.translatedStandard || msg.translatedDialectNote || msg.detectedDialect) && (
                              <button
                                type="button"
                                onClick={() => setDialectDetailMap(p => ({ ...p, [msg.id]: !p[msg.id] }))}
                                className="inline-flex items-center gap-0.5 underline cursor-pointer"
                              >
                                <ChevronDown className={`w-3 h-3 transition-transform ${dialectDetailMap[msg.id] ? 'rotate-180' : ''}`} />
                                <span>方言/音标</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => speakBubbleText(msg.translatedContent || '', msg.translatedTo)}
                              className="inline-flex items-center gap-0.5 underline cursor-pointer"
                            >
                              <Volume2 className="w-3 h-3" />
                              <span>朗读</span>
                            </button>
                            <button type="button" onClick={()=>setShowOriginalMap(p=>({...p,[msg.id]:!p[msg.id]}))} className="underline cursor-pointer">原文</button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <p
                          dir={/[\u0600-\u06FF]/.test(msg.content || '') ? 'rtl' : 'ltr'}
                          className="whitespace-pre-wrap break-words"
                        >
                          {msg.content || (msg.attachments?.length?'':'')}
                        </p>
                        {msg.translatedContent && (
                          <div className="mt-1 text-[10px] opacity-80 text-right">
                            <button type="button" onClick={()=>setShowOriginalMap(p=>({...p,[msg.id]:!p[msg.id]}))} className="underline cursor-pointer">译文</button>
                          </div>
                        )}
                      </div>
                    )}
                    {(bubbleTranslateErrors[msg.id] || msg.translationError) && !msg.translatedContent && (
                      <div className="mt-1 rounded-lg border border-amber-400/40 bg-amber-950/20 px-2 py-1 text-[10px] flex items-center justify-between gap-2">
                        <span className="truncate">{bubbleTranslateErrors[msg.id] || msg.translationError}</span>
                        <button
                          type="button"
                          onClick={() => void translateSingleMessage(msg)}
                          className="underline font-semibold shrink-0 cursor-pointer"
                        >
                          重试翻译
                        </button>
                      </div>
                    )}
                    {reactionEntries.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {reactionEntries.map(([emoji, userIds]) => {
                          const reacted = currentUser?.id ? userIds.includes(currentUser.id) : false;
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => void toggleReaction(msg, emoji)}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] border transition ${reacted ? 'bg-white/25 border-white/50 text-current font-semibold' : 'bg-black/10 dark:bg-white/10 border-current/20 opacity-90 hover:opacity-100'}`}
                            >
                              <span>{emoji}</span>
                              <span className="tabular-nums">{userIds.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className={`relative flex items-center gap-2 text-[10px] opacity-80 ${isMe?'justify-end':''}`}>
                      {isMe && <span>{msg.status==='read'?'已读':msg.status==='delivered'?'已送达':msg.status==='failed'?<button onClick={()=>void retrySend(msg)} className="underline text-amber-200 hover:text-amber-100">失败·重试</button>:msg.status==='sending'?'发送中':'已发送'}</span>}
                      <button type="button" onClick={()=>setReactionPickerMsgId(cur => cur === msg.id ? null : msg.id)} className="hover:underline inline-flex items-center gap-0.5" title="表情回应" aria-label="表情回应"><Smile className="w-3 h-3"/>回应</button>
                      {msg.content?.trim() && (
                        <button
                          type="button"
                          disabled={!!translatingMsgIds[msg.id]}
                          onClick={() => void translateSingleMessage(msg)}
                          className="hover:underline inline-flex items-center gap-0.5 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className={`w-3 h-3 ${translatingMsgIds[msg.id] ? 'animate-spin' : ''}`} />
                          <span>{translatingMsgIds[msg.id] ? '翻译中' : msg.translatedContent ? '重译' : '翻译'}</span>
                        </button>
                      )}
                      <button type="button" onClick={()=>setReplyTo(msg)} className="hover:underline inline-flex items-center gap-0.5"><Reply className="w-3 h-3"/>回复</button>
                      {isMe && !msg.recalled && <button type="button" onClick={()=>void recallMessage(msg)} className="hover:underline inline-flex items-center gap-0.5"><Undo2 className="w-3 h-3"/>撤回</button>}
                      <button type="button" onClick={()=>void deleteForMe(msg)} className="hover:underline inline-flex items-center gap-0.5"><Trash2 className="w-3 h-3"/>删除</button>
                      {reactionPickerMsgId === msg.id && (
                        <div className={`absolute bottom-full mb-1.5 z-20 flex items-center gap-1 i2-glass-strong rounded-xl px-2 py-1 shadow-[var(--i2-shadow-md)] ${isMe ? 'right-0' : 'left-0'}`}>
                          {QUICK_REACTIONS.map(em => (
                            <button key={em} type="button" aria-label={em} onClick={() => void toggleReaction(msg, em)} className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 text-base flex items-center justify-center">
                              {em}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {messages.length===0 && (
            <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center text-[var(--color-one-text-muted)] gap-3">
              <MessageCircle className="w-9 h-9 opacity-30" />
              <p className="text-sm">选择左侧会话，或搜索并添加好友开始对话</p>
              <button type="button" onClick={() => { setTab('search'); setMobileShowChat(false); }} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] hover:brightness-110 px-4 py-2 text-xs font-semibold text-[var(--i2-on-brand)] transition-[filter,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer">
                <UserPlus className="w-3.5 h-3.5" />
                <span>查找并添加好友</span>
              </button>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <form onSubmit={handleSendMessage} className="p-2.5 sm:p-3 space-y-2 shrink-0">
          {replyTo && <div className="text-[11px] text-slate-700 dark:text-slate-300 flex items-center justify-between bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] rounded-lg px-3 py-1.5"><span className="truncate">回复：{replyTo.content || '[附件]'}</span><button type="button" onClick={()=>setReplyTo(null)}><X className="w-3.5 h-3.5"/></button></div>}
          {pendingUploads.length > 0 && (
            <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300"><span>待发送附件 ({pendingUploads.length})</span><button type="button" onClick={()=>void sendPendingUploads()} disabled={isUploading || pendingUploads.every(p=>p.status==='error')} className="px-2.5 py-1 rounded-lg bg-sky-600 text-white font-semibold disabled:opacity-40">上传并发送</button></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto overscroll-contain">
                {pendingUploads.map(p => (
                  <div key={p.id} className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2 space-y-1.5">
                    <div className="flex items-start gap-2">
                      {p.kind === 'image' && p.previewUrl ? <img src={p.previewUrl} alt={p.name} className="w-14 h-14 object-cover rounded-md border border-[var(--i2-border)]"/> : <div className="w-10 h-10 rounded-md bg-[var(--i2-fill-secondary)] flex items-center justify-center"><FileText className="w-4 h-4 text-slate-500 dark:text-slate-300"/></div>}
                      <div className="min-w-0 flex-1"><p className="text-xs text-slate-800 dark:text-slate-200 truncate">{p.name}</p><p className="text-[10px] text-slate-500">{formatBytes(p.size)} · {p.mimeType || 'file'}</p></div>
                      <button type="button" aria-label="移除" onClick={()=>removePending(p.id)} className="inline-flex h-8 w-8 items-center justify-center rounded hover:bg-[var(--i2-fill)] text-[var(--i2-text-tertiary)]"><X className="w-4 h-4"/></button>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--i2-fill-secondary)] overflow-hidden"><div className={`h-full ${p.status==='error'?'bg-rose-500':'bg-sky-500'}`} style={{ width: `${p.progress}%` }} /></div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <span>{p.status==='error' ? `失败：${p.error || '失败'}` : p.status==='uploading' ? `上传中 ${p.progress}%` : p.status==='sending' ? '发送中…' : p.status==='done' ? '已发送' : (p.uploadedAttachment ? '待发送' : '待上传')}</span>
                      {p.status==='error' && <button type="button" onClick={()=>retryPending(p.id)} className="text-sky-600 dark:text-sky-300 underline">重新上传</button>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {isRecordingVoice ? (
            <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-rose-300/80 dark:border-rose-500/40 bg-rose-50/90 dark:bg-rose-500/10 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-rose-700 dark:text-rose-200 min-w-0">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/15 shrink-0">
                  <Mic className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 animate-pulse" />
                </span>
                <span className="font-semibold tabular-nums shrink-0">{formatDuration(voiceSeconds)}</span>
                <div className="flex items-center gap-[3px] h-5 shrink-0" aria-hidden="true">
                  {[0.28, 0.52, 0.82, 1.0, 0.72, 0.9, 0.6, 0.42, 0.25].map((scale, idx) => (
                    <span
                      key={idx}
                      className="w-[3px] rounded-full bg-rose-500/85 transition-[height] duration-75"
                      style={{ height: `${Math.max(4, Math.min(20, Math.round(4 + voiceLevel * 16 * scale)))}px` }}
                    />
                  ))}
                </div>
                <span className="truncate text-[11px]">{voiceSending ? '32kHz 降噪增强发送中…' : '高清语音录制中…'}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button type="button" onClick={stopVoiceRecordingCleanup} className="min-h-[36px] px-3 py-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] text-xs text-slate-700 dark:text-slate-200 cursor-pointer">取消</button>
                <button type="button" onClick={() => void sendVoiceRecording()} disabled={voiceSending} className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[var(--i2-brand)] hover:brightness-110 text-[var(--i2-on-brand)] text-xs font-semibold disabled:opacity-40 cursor-pointer">{voiceSending ? '处理中…' : '发送语音'}</button>
              </div>
            </div>
          ) : (
            <div className="one-composer-ring rounded-[29.5px] p-[1.5px]">{/* ONE 输入框方案 C 银环朱砂点（与 AI 中心同一套）：外层银环 + 内层玻璃 + 朱砂点 + 银面发送钮 */}
            <div className="i2-glass-strong flex items-end gap-1.5 rounded-[28px] px-2.5 py-2">
              <span aria-hidden="true" className="flex h-10 w-5 shrink-0 items-center justify-center">
                <span className="one-composer-dot" />
              </span>
              <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple className="hidden" onChange={e=>{ if(e.target.files?.length) queueFiles(e.target.files); e.currentTarget.value=''; }} />
              <input ref={fileInputRef} type="file" multiple className="hidden" onChange={e=>{ if(e.target.files?.length) queueFiles(e.target.files); e.currentTarget.value=''; }} />
              <button type="button" onClick={()=>imageInputRef.current?.click()} title="发送图片" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-[background-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96]"><ImagePlus className="w-4 h-4"/></button>
              <button type="button" onClick={()=>fileInputRef.current?.click()} title="发送文件" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-[background-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96]"><Paperclip className="w-4 h-4"/></button>
              <button type="button" onClick={()=>void startVoiceRecording()} disabled={!activeConv || voiceSending} title="录制高清语音消息" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-[background-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96] disabled:opacity-40"><Mic className="w-4 h-4"/></button>
              <textarea
                value={inputText}
                onChange={e=>{
                  setInputText(e.target.value);
                  sendTyping(true);
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(120, Math.max(40, el.scrollHeight))}px`;
                }}
                onBlur={()=>sendTyping(false)}
                onKeyDown={e=>{ if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); void handleSendMessage(); } }}
                placeholder="输入消息…（Enter 发送，Shift+Enter 换行）"
                aria-label="输入消息"
                rows={1}
                className="one-composer-field flex-1 min-h-[40px] max-h-[120px] resize-none bg-transparent px-1.5 py-2 text-base sm:text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
              />
              <button type="submit" disabled={(!inputText.trim() && pendingUploads.length===0) || isSending || isUploading || !activeConv} title="发送" className="one-composer-send flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:opacity-90 disabled:opacity-25 cursor-pointer transition-[opacity,scale] duration-150 ease-out enabled:active:scale-[0.96]"><Send className="w-4 h-4"/></button>
            </div>
            </div>
          )}
        </form>
      </main>
      </div>
    </div>

      {typeof document !== 'undefined' ? createPortal(
        <>
      {lightbox && (
        <div className="fixed inset-0 z-[60] bg-[rgba(20,17,12,0.88)] flex flex-col" onClick={()=>setLightbox(null)}>
          <div className="flex items-center justify-between p-3 text-slate-200" onClick={e=>e.stopPropagation()}>
            <div className="text-xs truncate max-w-[70vw]">{lightbox.items[lightbox.index]?.name || ''}</div>
            <div className="flex items-center gap-2">
              {lightbox.items.length > 1 && <span className="text-xs text-slate-400">{lightbox.index + 1}/{lightbox.items.length}</span>}
              <button onClick={()=>setLightbox(null)} className="p-1.5 rounded bg-white/[0.06] hover:bg-slate-700"><X className="w-4 h-4"/></button>
            </div>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center gap-3 px-3 pb-4" onClick={e=>e.stopPropagation()}>
            {lightbox.items.length > 1 && <button onClick={()=>setLightbox(l=>l?{...l,index:(l.index-1+l.items.length)%l.items.length}:l)} className="p-2 rounded-full bg-white/[0.06] hover:bg-slate-700 text-white"><ChevronLeft className="w-5 h-5"/></button>}
            <div className="flex-1 min-h-0 flex items-center justify-center">
              {(() => { const it: any = lightbox.items[lightbox.index]; if (!it) return null; if (it.type === 'application/pdf' || /\.pdf$/i.test(it.name||'')) return <iframe src={it.url} title={it.name||'PDF'} className="w-full h-[80vh] rounded-lg bg-white" />; if (it.type === 'text/plain' || /\.txt$/i.test(it.name||'')) return <iframe src={it.url} title={it.name||'Text'} className="w-full max-w-4xl h-[80vh] rounded-lg bg-black/20 border border-white/10" />; return <img src={it.url} alt={it.name||''} className="max-w-full max-h-[80vh] object-contain rounded-lg" />; })()}
            </div>
            {lightbox.items.length > 1 && <button onClick={()=>setLightbox(l=>l?{...l,index:(l.index+1)%l.items.length}:l)} className="p-2 rounded-full bg-white/[0.06] hover:bg-slate-700 text-white"><ChevronRight className="w-5 h-5"/></button>}
          </div>
        </div>
      )}

      {selectedProfile && (
        <div className="fixed inset-0 z-[65] bg-slate-900/60 dark:bg-[rgba(20,17,12,0.78)] flex items-center justify-center p-4" onClick={()=>{ setSelectedProfile(null); setAvatarPreview(null); setProfileMode('view'); }}>
          <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl i2-glass-strong border border-[var(--i2-border)] p-5 space-y-4 shadow-xl" dir={lang==='ar'?'rtl':'ltr'} onClick={e=>e.stopPropagation()}>
            {(() => {
              const u = selectedProfile.user || {};
              const isSelf = !!selectedProfile.isSelf || u.id === currentUser?.id;
              const editing = isSelf && profileMode === 'edit';
              const bindings = u.bindingStatus || {};
              const linked = Array.isArray(u.linkedIdentities) ? u.linkedIdentities : [];
              const fmtDate = (v?: string) => v ? new Date(v).toLocaleString() : (lang==='ar'?'غير متوفر':lang==='en'?'N/A':'暂无');
              const L = (zh:string,en:string,ar:string) => lang==='ar'?ar:lang==='en'?en:zh;
              return (<>
                <div className="flex items-start gap-4">
                  <div className="relative shrink-0">
                    <img src={avatarPreview || u.avatar} alt={u.displayName} className="w-20 h-20 rounded-full object-cover border border-[var(--i2-border)]" />
                    {u.isOnline && <span className="absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 ring-2 ring-[var(--i2-surface-elevated)]" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">{u.displayName || '-'}</p>
                    <p className="text-xs text-sky-600 dark:text-sky-300 truncate">@{u.username || '-'}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{u.isOnline ? L('在线','Online','متصل') : L('离线','Offline','غير متصل')} · {L('最近活跃','Last active','آخر نشاط')}: {fmtDate(u.lastActiveAt)}</p>
                    {isSelf && !editing && <button onClick={()=>{ setProfileDraft({ displayName: u.displayName || '', username: u.username || '', bio: u.bio || '' }); setProfileMode('edit'); setProfileSaveState('idle'); setProfileError(null); }} className="mt-2 px-3 py-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-400/12 dark:text-sky-200 dark:border-sky-400/30 text-xs font-semibold">{L('编辑资料','Edit profile','تعديل الملف')}</button>}
                  </div>
                  <button onClick={()=>{ setSelectedProfile(null); setAvatarPreview(null); setProfileMode('view'); }} className="p-1.5 rounded-lg border border-[var(--i2-border)] text-slate-500 dark:text-slate-300"><X className="w-4 h-4"/></button>
                </div>

                {isSelf && editing ? (
                  <div className="space-y-3 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{L('编辑个人资料','Edit your profile','تعديل ملفك الشخصي')}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input ref={profileAvatarInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{ const f=e.target.files?.[0]; if(f) void onPickAvatar(f); e.currentTarget.value=''; }} />
                      <button onClick={()=>profileAvatarInputRef.current?.click()} disabled={avatarUploading} className="px-3 py-1.5 rounded-lg bg-white border border-[var(--i2-border)] dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs disabled:opacity-40">{avatarUploading ? L('上传中…','Uploading…','جارٍ الرفع…') : L('上传头像','Upload avatar','رفع صورة')}</button>
                      <button onClick={()=>void resetAvatar()} disabled={avatarUploading} className="px-3 py-1.5 rounded-lg border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 text-xs disabled:opacity-40">{L('恢复默认头像','Reset avatar','استعادة الصورة الافتراضية')}</button>
                      <span className="text-[10px] text-slate-500">JPG/PNG/WebP · ≤2MB</span>
                    </div>
                    <label className="block space-y-1"><span className="text-[11px] text-slate-500 dark:text-slate-400">{L('昵称','Display name','الاسم المعروض')}</span><input value={profileDraft.displayName} onChange={e=>{ setProfileDraft(p=>({...p, displayName:e.target.value})); setProfileSaveState('idle'); }} className="w-full px-3 py-2 rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-sm text-slate-900 dark:text-slate-100" maxLength={40} /></label>
                    <label className="block space-y-1"><span className="text-[11px] text-slate-500 dark:text-slate-400">{L('用户名 (唯一)','Username (unique)','اسم المستخدم (فريد)')}</span><input value={profileDraft.username} onChange={e=>{ setProfileDraft(p=>({...p, username:e.target.value.replace(/[\r\n\t\u0000-\u001F\u007F]/g, '')})); setProfileSaveState('idle'); }} className="w-full px-3 py-2 rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-sm text-slate-900 dark:text-slate-100" maxLength={40} placeholder={L('输入用户名','Username','اسم المستخدم')} /><span className="text-[10px] text-slate-500">{L('1-40 个字符，全局唯一','1-40 characters, unique','1-40 حرفًا، فريد')}</span></label>
                    <label className="block space-y-1"><span className="text-[11px] text-slate-500 dark:text-slate-400">{L('个人简介','Bio','نبذة شخصية')}</span><textarea value={profileDraft.bio} onChange={e=>{ setProfileDraft(p=>({...p, bio:e.target.value})); setProfileSaveState('idle'); }} className="w-full px-3 py-2 rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)] text-sm text-slate-900 dark:text-slate-100 min-h-[72px]" maxLength={300} /></label>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] min-h-[16px]">
                        {profileSaveState==='saving' && <span className="text-sky-600 dark:text-sky-200">{L('保存中…','Saving…','جارٍ الحفظ…')}</span>}
                        {profileSaveState==='saved' && <span className="text-emerald-600 dark:text-emerald-300">{L('保存成功','Saved','تم الحفظ')}</span>}
                        {(profileSaveState==='error' || profileError) && <span className="text-rose-600 dark:text-rose-300">{profileError || L('保存失败','Save failed','فشل الحفظ')}</span>}
                      </div>
                      <div className="flex gap-2">
                        <button onClick={()=>{ setProfileMode('view'); setProfileError(null); setAvatarPreview(null); setProfileDraft({ displayName: u.displayName || '', username: u.username || '', bio: u.bio || '' }); }} className="px-3 py-1.5 rounded-lg border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 text-xs">{L('取消','Cancel','إلغاء')}</button>
                        <button onClick={()=>void saveMyProfile()} disabled={profileSaving} className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-semibold text-xs disabled:opacity-40">{L('保存','Save','حفظ')}</button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {u.bio && <div><p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">{L('个人简介','Bio','نبذة')}</p><p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">{u.bio}</p></div>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2.5"><p className="text-slate-500">{L('唯一用户 ID','Unique User ID','معرّف المستخدم')}</p><p className="text-slate-800 dark:text-slate-200 break-all mt-0.5">{u.earthId || u.id}</p></div>
                      <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2.5"><p className="text-slate-500">{L('注册时间','Joined','تاريخ التسجيل')}</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{fmtDate(u.joinedAt)}</p></div>
                      <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2.5"><p className="text-slate-500">{L('最近活跃','Last active','آخر نشاط')}</p><p className="text-slate-800 dark:text-slate-200 mt-0.5">{fmtDate(u.lastActiveAt)}</p></div>
                      <div className="rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-2.5"><p className="text-slate-500">{L('在线状态','Status','الحالة')}</p><p className={`${u.isOnline?'text-emerald-600 dark:text-emerald-300':'text-slate-600 dark:text-slate-300'} mt-0.5`}>{u.isOnline ? L('在线','Online','متصل') : L('离线','Offline','غير متصل')}</p></div>
                    </div>
                    {isSelf && (
                      <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3 space-y-2">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{L('账户绑定状态','Account binding status','حالة ربط الحساب')}</p>
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div className="text-slate-600 dark:text-slate-300">Email: <span className={bindings.email?.bound?'text-emerald-600 dark:text-emerald-300':'text-slate-500'}>{bindings.email?.bound ? (bindings.email?.value || L('已绑定','Bound','مرتبط')) : L('未绑定','Not bound','غير مرتبط')}</span></div>
                          <div className="text-slate-600 dark:text-slate-300">{L('手机','Phone','الهاتف')}: <span className={bindings.phone?.bound?'text-emerald-600 dark:text-emerald-300':'text-slate-500'}>{bindings.phone?.bound ? (bindings.phone?.value || L('已绑定','Bound','مرتبط')) : L('未绑定','Not bound','غير مرتبط')}</span></div>
                          <div className="text-slate-600 dark:text-slate-300">Google: <span className={bindings.google?.bound?'text-emerald-600 dark:text-emerald-300':'text-slate-500'}>{bindings.google?.bound?L('已绑定','Bound','مرتبط'):L('未绑定','Not bound','غير مرتبط')}</span></div>
                          <div className="text-slate-600 dark:text-slate-300">WeChat: <span className={bindings.wechat?.bound?'text-emerald-600 dark:text-emerald-300':'text-slate-500'}>{bindings.wechat?.bound?L('已绑定','Bound','مرتبط'):L('未绑定','Not bound','غير مرتبط')}</span></div>
                        </div>
                        {Array.isArray(linked) && linked.length > 0 && <p className="text-[10px] text-slate-500">{L('已关联身份','Linked identities','الهويات المرتبطة')}: {linked.map((i:any)=>i.provider).join(', ')}</p>}
                      </div>
                    )}
                  </>
                )}

                {!editing && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {!isSelf && u.id && <>
                      <button onClick={()=>{ void openDirect(u.id); setSelectedProfile(null); }} className="px-3 py-2 rounded-lg bg-sky-600 text-white text-xs font-medium">{L('发消息','Message','رسالة')}</button>
                      <button onClick={()=>{ void startCall('audio', { targetUserId: u.id }); setSelectedProfile(null); }} className="px-3 py-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40 text-xs inline-flex items-center gap-1"><Phone className="w-3.5 h-3.5"/>{L('语音通话','Voice call','مكالمة صوتية')}</button>
                      <button onClick={()=>{ void startCall('video', { targetUserId: u.id }); setSelectedProfile(null); }} className="px-3 py-2 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/40 text-xs inline-flex items-center gap-1"><Video className="w-3.5 h-3.5"/>{L('视频通话','Video call','مكالمة فيديو')}</button>
                      {!selectedProfile.isFriend && !selectedProfile.blocked && <button onClick={()=>{ void sendFriendRequest(u.id); }} className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-[var(--i2-fill-secondary)] text-slate-800 dark:text-slate-200 text-xs">{L('加好友','Add friend','إضافة صديق')}</button>}
                      {selectedProfile.isFriend && <button onClick={()=>{ void removeFriend(u.id); setSelectedProfile(null); }} className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-white/[0.06] text-rose-600 dark:text-rose-300 text-xs">{L('删除好友','Remove friend','إزالة صديق')}</button>}
                      {!selectedProfile.blocked ? <button onClick={()=>{ void blockUser(u.id); setSelectedProfile(null); }} className="px-3 py-2 rounded-lg bg-[var(--i2-fill-secondary)] text-slate-600 dark:text-slate-300 text-xs">{L('屏蔽','Block','حظر')}</button> : <span className="text-[11px] text-amber-600 dark:text-amber-300">{L('已屏蔽','Blocked','محظور')}</span>}
                    </>}
                    {isSelf && profileMode==='view' && <button onClick={()=>{ setProfileDraft({ displayName: u.displayName || '', username: u.username || '', bio: u.bio || '' }); setProfileMode('edit'); }} className="px-3 py-2 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-400/12 dark:text-sky-200 dark:border-sky-400/30 text-xs">{L('编辑资料','Edit profile','تعديل الملف')}</button>}
                    <button onClick={()=>{ setSelectedProfile(null); setAvatarPreview(null); setProfileMode('view'); }} className="px-3 py-2 rounded-lg border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 text-xs">{L('关闭','Close','إغلاق')}</button>
                  </div>
                )}
                {selectedProfile.pendingRequest && <p className="text-[11px] text-amber-600 dark:text-amber-300">{L('存在待处理好友申请','Pending friend request','يوجد طلب صداقة قيد الانتظار')}</p>}
              </>);
            })()}
          </div>
        </div>
      )}

      {/* Create Group Modal */}
      {showCreateGroup && (
        <div className="i2-modal-backdrop fixed inset-0 z-[75] bg-slate-900/50 dark:bg-[rgba(20,17,12,0.62)] backdrop-blur-sm flex items-center justify-center p-4" onClick={()=>setShowCreateGroup(false)}>
          <div className="w-full max-w-md rounded-2xl i2-glass-strong border border-[var(--i2-border)] p-4 sm:p-5 space-y-4 max-h-[85vh] flex flex-col shadow-xl" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">创建群聊</h3>
              <button onClick={()=>setShowCreateGroup(false)} className="p-1.5 rounded-lg border border-[var(--i2-border)] text-slate-500 dark:text-slate-300"><X className="w-4 h-4"/></button>
            </div>
            <input value={newGroupName} onChange={e=>setNewGroupName(e.target.value)} placeholder="输入群聊名称" className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/20 border border-[var(--i2-border)] text-sm text-slate-900 dark:text-slate-100" />
            <div className="text-xs text-slate-500 dark:text-slate-400">选择好友成员 ({newGroupMembers.length} 已选)</div>
            <div className="flex-1 overflow-y-auto overscroll-contain space-y-1.5 min-h-[120px] max-h-60">
              {friends.map(f => {
                const checked = newGroupMembers.includes(f.id);
                return (
                  <label key={f.id} className={`flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer ${checked ? 'border-sky-300 bg-sky-50 dark:border-sky-400/35 dark:bg-sky-400/10' : 'border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/[0.03]'}`}>
                    <input type="checkbox" checked={checked} onChange={e=>setNewGroupMembers(prev => e.target.checked ? [...prev, f.id] : prev.filter(x => x !== f.id))} className="h-4 w-4 accent-sky-600" />
                    <img src={f.avatar} alt="" className="w-8 h-8 rounded-full object-cover" />
                    <span className="text-sm text-slate-800 dark:text-slate-200 truncate flex-1">{f.displayName}</span>
                  </label>
                );
              })}
              {friends.length === 0 && <div className="text-xs text-slate-500 py-6 text-center">请先添加好友后再创建群聊</div>}
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={()=>setShowCreateGroup(false)} className="min-h-[42px] px-4 rounded-xl border border-[var(--i2-border)] text-slate-600 dark:text-slate-300 text-xs">取消</button>
              <button onClick={()=>void createGroup()} className="min-h-[42px] px-4 rounded-xl bg-sky-600 text-white font-semibold text-xs">创建群聊</button>
            </div>
          </div>
        </div>
      )}

      {/* Group Detail Modal */}
      {showGroupPanel && activeConv?.type === 'group' && (
        <div className="i2-modal-backdrop fixed inset-0 z-[75] bg-slate-900/50 dark:bg-[rgba(20,17,12,0.62)] backdrop-blur-sm flex items-center justify-center p-4" onClick={()=>setShowGroupPanel(false)}>
          <div className="w-full max-w-md rounded-2xl i2-glass-strong border border-[var(--i2-border)] p-4 sm:p-5 space-y-4 max-h-[85vh] overflow-y-auto overscroll-contain shadow-xl" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">{groupDetail?.name || activeConv.name}</h3>
              <button onClick={()=>setShowGroupPanel(false)} className="p-1.5 rounded-lg border border-[var(--i2-border)] text-slate-500 dark:text-slate-300"><X className="w-4 h-4"/></button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={()=>void renameGroupAction()} className="px-3 py-2 rounded-lg bg-[var(--i2-fill-secondary)] text-slate-700 dark:text-slate-200 text-xs">修改群名</button>
              <button onClick={()=>void changeGroupAvatar()} className="px-3 py-2 rounded-lg bg-[var(--i2-fill-secondary)] text-slate-700 dark:text-slate-200 text-xs">更换头像</button>
              <button onClick={()=>void inviteMembers()} className="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 dark:bg-sky-400/12 dark:border-sky-400/30 dark:text-sky-200 text-xs">邀请成员</button>
              <button onClick={()=>void clearConversationForMe()} className="px-3 py-2 rounded-lg bg-[var(--i2-fill-secondary)] text-slate-600 dark:text-slate-300 text-xs">清除本地记录</button>
              <button onClick={()=>void leaveGroupAction()} className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 dark:bg-rose-500/20 dark:border-rose-500/40 dark:text-rose-200 text-xs inline-flex items-center gap-1"><LogOut className="w-3.5 h-3.5"/>退出群聊</button>
            </div>
            <div className="space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">群成员 ({hideFixedCouple(groupDetail?.members || []).length || (activeConv.participantIds || []).length})</p>
              {hideFixedCouple(groupDetail?.members || []).map((m: any) => {
                const isOwner = groupDetail?.ownerId === m.id;
                const isAdmin = (groupDetail?.adminIds || []).includes(m.id);
                const iAmOwner = groupDetail?.ownerId === currentUser?.id;
                return (
                  <div key={m.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img src={m.avatar} alt="" className="w-8 h-8 rounded-full object-cover" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1">{m.displayName} {isOwner && <Crown className="w-3 h-3 text-amber-400"/>}</p>
                        <p className="text-[10px] text-slate-500">{isOwner ? '群主' : isAdmin ? '管理员' : '成员'}</p>
                      </div>
                    </div>
                    {iAmOwner && m.id !== currentUser?.id && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button onClick={()=>void toggleAdmin(m.id, !isAdmin)} className="px-2 py-1 rounded bg-[var(--i2-fill-secondary)] text-[10px] text-slate-700 dark:text-slate-300">{isAdmin ? '取消管理' : '设管理'}</button>
                        <button onClick={()=>void transferOwner(m.id)} className="px-2 py-1 rounded bg-[var(--i2-fill-secondary)] text-[10px] text-amber-600 dark:text-amber-300">转让</button>
                        <button onClick={()=>void removeMember(m.id)} className="p-1.5 rounded bg-rose-50 dark:bg-white/[0.06] text-rose-600 dark:text-rose-300"><UserMinus className="w-3.5 h-3.5"/></button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Floating Incoming Call Overlay (Visible from any tab/screen on mobile & desktop) */}
      {incomingCall && incomingCall.initiatorId !== currentUser?.id && ['ringing','connecting'].includes(incomingCall.status) && (() => {
        const callerUser =
          (Array.isArray(incomingCall.users) ? incomingCall.users.find((u: any) => u.id === incomingCall.initiatorId) : null) ||
          friends.find(f => f.id === incomingCall.initiatorId) ||
          conversations.find(c => c.otherUser?.id === incomingCall.initiatorId)?.otherUser;
        const callerName = callerUser?.displayName || incomingCall.initiatorName || '好友来电';
        const callerAvatar = callerUser?.avatar || '/earth-one-symbol.png?v=one3';
        const isVideoInvite = incomingCall.kind === 'video';
        return (
          <div className="fixed inset-x-3 top-[calc(3.5rem+var(--one-safe-top))] sm:top-[calc(4.5rem+var(--one-safe-top))] sm:left-auto sm:right-6 sm:w-[400px] z-[85] rounded-2xl border i2-glass-strong p-4 shadow-[var(--i2-shadow-lg)] backdrop-blur-xl space-y-3">
            <div className="flex items-center gap-3">
              <img src={callerAvatar} alt={callerName} className="w-12 h-12 rounded-full object-cover ring-2 ring-cyan-400/50 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white truncate">{callerName}</p>
                <p className="text-xs text-cyan-200 flex items-center gap-1.5 mt-0.5">
                  {isVideoInvite ? <Video className="w-3.5 h-3.5"/> : <Phone className="w-3.5 h-3.5"/>}
                  <span>{isVideoInvite ? '邀请你高清视频通话…' : '邀请你语音通话…'}</span>
                </p>
              </div>
            </div>
            <div className={`grid gap-2 ${isVideoInvite ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <button type="button" onClick={()=>void rejectIncomingCall()} disabled={!!callAction} className="min-h-[46px] rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"><PhoneOff className="w-4 h-4"/><span>拒绝</span></button>
              {isVideoInvite && (
                <button type="button" onClick={()=>void acceptIncomingCall(true)} disabled={!!callAction} className="min-h-[46px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"><Phone className="w-4 h-4"/><span>语音接听</span></button>
              )}
              <button type="button" onClick={()=>void acceptIncomingCall(false)} disabled={!!callAction} className="min-h-[46px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[var(--i2-on-brand)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer">{isVideoInvite ? <Video className="w-4 h-4"/> : <Phone className="w-4 h-4"/>}<span>{isVideoInvite ? '视频接听' : '接听'}</span></button>
            </div>
          </div>
        );
      })()}

      {/* Active Voice / HD Video Call Stage + Minimized Bar */}
      {activeCall && (() => {
        const mediaPhase = mediaState.phase || 'idle';
        const mediaParticipants = Object.values(mediaState.participants || {});
        const remoteTiles = mediaParticipants.filter((p: any) => !p.isLocal);
        const localP: any = mediaParticipants.find((p: any) => p.isLocal) || null;
        const participantUsers: any[] = Array.isArray(activeCall.users) ? activeCall.users : [];
        const peerIds = (activeCall.participantIds || []).filter((id: string) => id !== currentUser?.id);
        const userInfoFor = (id: string) =>
          participantUsers.find((x: any) => x.id === id) ||
          friends.find(f => f.id === id) ||
          conversations.find(c => c.otherUser?.id === id)?.otherUser;
        const nameFor = (id: string) => {
          const fromState = mediaParticipants.find((p: any) => p.identity === id);
          if (fromState?.name) return fromState.name;
          const u = userInfoFor(id);
          if (u?.displayName) return u.displayName;
          if (id === currentUser?.id) return currentUser?.displayName || 'Me';
          return id?.slice(0, 8) || 'participant';
        };
        const displayTitle = activeCall.scope === 'group' ? (activeConv?.name || '群组通话') : (peerIds[0] ? nameFor(peerIds[0]) : '通话中');
        const primaryPeerAvatar = peerIds[0] ? (userInfoFor(peerIds[0])?.avatar || '/earth-one-symbol.png?v=one3') : '/earth-one-symbol.png?v=one3';
        const mediaPhaseLabel = ({ idle: '准备中', acquiring: '打开设备中', connecting: '连接音视频…', connected: '已接通', reconnecting: '重连中…', disconnected: '已断开', failed: '连接异常', blocked: '仅信令' } as any)[mediaPhase] || mediaPhase;
        const isTerminal = ['ended','rejected','missed','busy','failed','canceled'].includes(activeCall.status);

        const stats = mediaState.audioStats;
        const tilesToRender = remoteTiles.length
          ? remoteTiles
          : peerIds.map((id: string) => ({
              identity: id,
              isLocal: false,
              audioEnabled: !!activeCall.participants?.[id]?.micEnabled,
              videoEnabled: !!activeCall.participants?.[id]?.cameraEnabled,
              screenShareEnabled: !!activeCall.participants?.[id]?.screenSharing,
              speaking: false,
              audioTrack: null,
              videoTrack: null,
              screenTrack: null,
            }));

        const hasRemoteVideo = tilesToRender.some((p: any) => !!p.videoTrack || !!p.screenTrack);
        const hasLocalVideo = !!(localP?.videoTrack || localP?.screenTrack || (callDevices.cameraEnabled && activeCall.kind === 'video') || callDevices.screenSharing);
        const showVideoStage = activeCall.kind === 'video' || hasRemoteVideo || hasLocalVideo;
        const curQuality = mediaState.videoQuality || videoQuality;
        const curQualityMeta = VIDEO_QUALITY_PRESETS[curQuality] || VIDEO_QUALITY_PRESETS.hd720;
        const curFps = mediaState.targetFps || targetFps;
        const curClarity = mediaState.clarityMode || clarityMode;
        const canSwapStage = tilesToRender.length === 1 && !!(localP?.screenTrack || localP?.videoTrack);
        const isSwapped = swapStageView && canSwapStage;
        const activePrimaryTrack = isSwapped
          ? (localP?.screenTrack || localP?.videoTrack)
          : (tilesToRender[0]?.screenTrack || tilesToRender[0]?.videoTrack);
        const resolutionText =
          stats?.videoHeight && stats.videoHeight >= 1400
            ? '2K'
            : stats?.videoHeight && stats.videoHeight >= 1000
              ? '1080p'
              : stats?.videoHeight && stats.videoHeight >= 700
                ? '720p'
                : curQualityMeta.shortLabel;

        const persistentAudioRenderers = (
          <div className="fixed w-px h-px opacity-0 pointer-events-none overflow-hidden" aria-hidden="true">
            {tilesToRender.map((p: any) => p.audioTrack ? <CallTrackView key={`aud_${p.identity}`} track={p.audioTrack} lkTrack={p.audioLkTrack} kind="audio" sinkId={mediaState.selectedAudioOutputId} playbackRetryTick={playbackRetryTick} onPlaybackBlocked={setAudioPlaybackBlocked} /> : null)}
          </div>
        );

        if (callMinimized) {
          return (
            <>
              {persistentAudioRenderers}
              <div
                onPointerDown={() => { void unlockCallAudioContext(); }}
                className="fixed top-[calc(3.75rem+var(--one-safe-top))] right-3 sm:top-[calc(4.5rem+var(--one-safe-top))] sm:right-5 z-[90] rounded-2xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)]/95 px-3 py-2 shadow-xl backdrop-blur-xl flex items-center gap-2.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--color-one-text)] truncate max-w-[108px]">{displayTitle}</p>
                    <p className="text-[11px] text-[var(--color-one-accent)] tabular-nums">
                      {callElapsedSec > 0 ? formatDuration(callElapsedSec) : callStatusLabel(activeCall.status)}
                      {showVideoStage && stats?.videoHeight ? ` · ${resolutionText}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCallMinimized(false)}
                  className="min-h-[44px] min-w-[44px] cursor-pointer rounded-xl bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] inline-flex items-center justify-center"
                  title="展开通话"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                {!isTerminal && (
                  <button
                    type="button"
                    onClick={() => void endOrCancelActiveCall()}
                    disabled={!!callAction}
                    className="min-h-[44px] min-w-[44px] cursor-pointer rounded-xl bg-[var(--i2-danger)] text-white inline-flex items-center justify-center"
                    title="挂断"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          );
        }

        return (
          <>
          {persistentAudioRenderers}
          <div
            ref={callStageContainerRef}
            onPointerDown={() => { void unlockCallAudioContext(); if (audioPlaybackBlocked || !mediaState.canPlaybackAudio) void startCallMediaPlayback(); }}
            className={`fixed inset-0 ${isStageFullscreen ? 'md:inset-0 md:rounded-none' : 'md:inset-5 md:rounded-3xl md:border md:border-white/15 md:shadow-2xl'} z-[85] bg-[#14110c]/97 backdrop-blur-2xl flex flex-col justify-between overflow-hidden`}
          >
            {/* Top bar */}
            <div className="flex items-center justify-between gap-3 px-4 pt-[max(0.85rem,var(--one-safe-top))] pb-2.5 border-b border-white/10 bg-black/30 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {showVideoStage ? <Video className="w-4 h-4 text-cyan-300 shrink-0"/> : <Phone className="w-4 h-4 text-emerald-400 shrink-0"/>}
                  <span className="text-sm font-bold text-white truncate">{displayTitle}</span>
                  <span className="text-[11px] font-medium text-cyan-200 tabular-nums shrink-0">
                    {callElapsedSec > 0 ? formatDuration(callElapsedSec) : callStatusLabel(activeCall.status)}
                  </span>
                  {showVideoStage && (
                    <span className="text-[10px] font-semibold tracking-wide text-emerald-300 border-l border-white/20 pl-2 tabular-nums shrink-0">
                      {resolutionText}{stats?.videoFps ? ` · ${stats.videoFps}fps` : ''}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--i2-text-tertiary)] mt-0.5 truncate tabular-nums">
                  {showVideoStage ? '高清视频通话' : '语音通话'} · {mediaPhaseLabel}
                  {stats?.videoCodec ? ` · ${stats.videoCodec}` : ''}
                  {stats?.usingRelay ? '（加密中继）' : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {showVideoStage && activePrimaryTrack && (
                  <>
                    <button
                      type="button"
                      onClick={captureCallSnapshot}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 inline-flex items-center justify-center cursor-pointer"
                      title="高清帧截图"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void triggerNativePiP()}
                      className="hidden sm:inline-flex min-h-[44px] min-w-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 items-center justify-center cursor-pointer"
                      title="浏览器画中画悬浮"
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleStageFullscreen()}
                      className="hidden sm:inline-flex min-h-[44px] min-w-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 items-center justify-center cursor-pointer"
                      title={isStageFullscreen ? '退出全屏' : '全屏'}
                    >
                      {isStageFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    </button>
                  </>
                )}
                <button type="button" onClick={()=>setCallMinimized(true)} className="min-h-[44px] min-w-[44px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-200 inline-flex items-center justify-center cursor-pointer" title="最小化">
                  <Minimize2 className="w-4 h-4"/>
                </button>
              </div>
            </div>

            {/* Stage */}
            <div className="relative flex-1 min-h-0 flex items-center justify-center p-2.5 sm:p-4 overflow-hidden">
              {showVideoStage ? (
                <div className={`w-full h-full grid gap-3 ${tilesToRender.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                  {isSwapped ? (
                    <div className="relative w-full h-full min-h-[220px] rounded-2xl bg-[var(--i2-gray-950)] border border-white/10 overflow-hidden flex items-center justify-center">
                      <CallTrackView
                        track={localP.screenTrack || localP.videoTrack}
                        lkTrack={localP.screenLkTrack || localP.videoLkTrack}
                        kind="video"
                        muted
                        className={`w-full h-full ${localP?.screenTrack || videoFit === 'contain' ? 'object-contain bg-[var(--i2-gray-950)]' : 'object-cover'}`}
                        mirror={!localP?.screenTrack && localMirror}
                        onVideoRef={handlePrimaryVideoRef}
                      />
                      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-[rgba(20,17,12,0.55)] backdrop-blur-md text-xs text-white flex items-center gap-1.5">
                        <span>{localP?.screenTrack ? '我的屏幕共享' : '我的高清画面'}</span>
                      </div>
                    </div>
                  ) : (
                    tilesToRender.map((p: any, tileIdx: number) => (
                      <div key={p.identity} className="relative w-full h-full min-h-[220px] rounded-2xl bg-black/50 border border-white/10 overflow-hidden flex items-center justify-center">
                        {p.screenTrack ? (
                          <CallTrackView
                            track={p.screenTrack}
                            lkTrack={p.screenLkTrack}
                            kind="video"
                            className="w-full h-full object-contain bg-[var(--i2-gray-950)]"
                            onVideoRef={tileIdx === 0 ? handlePrimaryVideoRef : undefined}
                          />
                        ) : p.videoTrack ? (
                          <CallTrackView
                            track={p.videoTrack}
                            lkTrack={p.videoLkTrack}
                            kind="video"
                            className={`w-full h-full ${videoFit === 'contain' ? 'object-contain bg-[var(--i2-gray-950)]' : 'object-cover'}`}
                            onVideoRef={tileIdx === 0 ? handlePrimaryVideoRef : undefined}
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-3 text-center px-4">
                            <img src={userInfoFor(p.identity)?.avatar || primaryPeerAvatar} alt={nameFor(p.identity)} className="w-24 h-24 rounded-full object-cover ring-2 ring-cyan-400/40" />
                            <div>
                              <p className="text-base font-semibold text-white">{nameFor(p.identity)}</p>
                              <p className="text-xs text-slate-400 mt-1">{activeCall.status === 'ringing' ? '正在等待对方接听…' : '对方未开启摄像头'}</p>
                            </div>
                          </div>
                        )}
                        <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-[rgba(20,17,12,0.55)] backdrop-blur-md text-xs text-white flex items-center gap-1.5">
                          <span>{nameFor(p.identity)}</span>
                          {!p.audioEnabled && <MicOff className="w-3.5 h-3.5 text-rose-400"/>}
                        </div>
                      </div>
                    ))
                  )}

                  {/* Interactive PiP preview (click to swap main & self view) */}
                  <button
                    type="button"
                    onClick={() => { if (canSwapStage) setSwapStageView((v) => !v); }}
                    disabled={!canSwapStage}
                    className={`group absolute top-4 right-4 sm:top-5 sm:right-5 w-28 h-40 sm:w-48 sm:h-32 rounded-2xl border border-white/25 bg-[rgba(12,18,28,0.82)] shadow-2xl overflow-hidden flex items-center justify-center ${canSwapStage ? 'cursor-pointer hover:border-cyan-300/70' : 'cursor-default'}`}
                    title={canSwapStage ? '点击切换主画面与小窗' : undefined}
                  >
                    {isSwapped ? (
                      tilesToRender[0]?.screenTrack || tilesToRender[0]?.videoTrack ? (
                        <CallTrackView
                          track={tilesToRender[0]?.screenTrack || tilesToRender[0]?.videoTrack}
                          lkTrack={tilesToRender[0]?.screenLkTrack || tilesToRender[0]?.videoLkTrack}
                          kind="video"
                          className={`w-full h-full ${tilesToRender[0]?.screenTrack || videoFit === 'contain' ? 'object-contain bg-[var(--i2-gray-950)]' : 'object-cover'}`}
                        />
                      ) : (
                        <img src={primaryPeerAvatar} alt={displayTitle} className="w-12 h-12 rounded-full object-cover" />
                      )
                    ) : localP?.videoTrack || localP?.screenTrack ? (
                      <CallTrackView
                        track={localP.screenTrack || localP.videoTrack}
                        lkTrack={localP.screenLkTrack || localP.videoLkTrack}
                        kind="video"
                        muted
                        className={`w-full h-full ${localP?.screenTrack || videoFit === 'contain' ? 'object-contain bg-[var(--i2-gray-950)]' : 'object-cover'}`}
                        mirror={!localP?.screenTrack && localMirror}
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400">
                        <VideoOff className="w-5 h-5"/>
                        <span className="text-[10px]">本地未开启</span>
                      </div>
                    )}
                    {canSwapStage && (
                      <span className="absolute bottom-1.5 right-1.5 h-6 w-6 rounded-md bg-[rgba(20,17,12,0.55)] text-white/90 opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center justify-center">
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center space-y-5 max-w-sm">
                  <div className="relative">
                    <div className={`w-32 h-32 rounded-full p-1 ${activeCall.status === 'active' || mediaPhase === 'connected' ? 'ring-4 ring-emerald-400/35' : 'ring-4 ring-cyan-400/30 animate-pulse'}`}>
                      <img src={primaryPeerAvatar} alt={displayTitle} className="w-full h-full rounded-full object-cover" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-xl font-bold text-white">{displayTitle}</h3>
                    <p className="text-sm text-cyan-200 tabular-nums">{callElapsedSec > 0 ? formatDuration(callElapsedSec) : callStatusLabel(activeCall.status)}</p>
                    <p className="text-xs text-slate-400">{mediaPhaseLabel}{stats?.usingRelay ? '（加密中继）' : ''}</p>
                  </div>
                  {stats && (
                    <div className="px-3 py-1.5 border-y border-white/10 text-[11px] text-slate-300 flex flex-wrap items-center justify-center gap-2 tabular-nums">
                      <span className={`w-2 h-2 rounded-full ${stats.hasLocalAudio ? (stats.localLevel > 4 ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-400') : 'bg-rose-400'}`} />
                      <span>{stats.hasLocalAudio ? (callDevices.micEnabled ? `麦克风 ${stats.localLevel}%` : '已静音') : '无麦克风'}</span>
                      <span className="text-white/25">·</span>
                      <span>{stats.usingRelay ? `中继 ${stats.remoteAudioFrames}` : `${stats.iceCandidateType || stats.iceState}${stats.transportProtocol ? `/${stats.transportProtocol.toUpperCase()}` : ''}`}</span>
                      {typeof stats.rttMs === 'number' && <><span className="text-white/25">·</span><span>{stats.rttMs} ms</span></>}
                    </div>
                  )}
                </div>
              )}

              {/* HD Quality & Device Popover */}
              {showHdMenu && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[min(94vw,420px)] rounded-2xl border border-white/15 bg-[#1c1813]/95 backdrop-blur-2xl p-4 shadow-2xl space-y-3.5 text-slate-100 z-20"
                >
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300" />
                      <span>高清画质与设备控制</span>
                    </span>
                    <button type="button" onClick={() => setShowHdMenu(false)} className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-white/10 inline-flex items-center justify-center text-slate-400 hover:text-white cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Resolution preset */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>清晰度挡位</span>
                      <span className="tabular-nums text-cyan-300">{curQualityMeta.width}×{curQualityMeta.height}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['uhd4k', 'uhd2k', 'hd1080', 'hd720', 'sd480'] as CallVideoQuality[]).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void selectVideoQuality(q)}
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-semibold tabular-nums transition cursor-pointer ${
                            curQuality === q
                              ? 'border-cyan-400 bg-cyan-500/20 text-white'
                              : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {VIDEO_QUALITY_PRESETS[q].shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Frame rate & Clarity mode */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-400">目标帧率</span>
                      <div className="grid grid-cols-2 gap-1">
                        {([30, 60] as const).map((fps) => (
                          <button
                            key={fps}
                            type="button"
                            onClick={() => void selectTargetFps(fps)}
                            className={`py-1.5 rounded-lg border text-[11px] font-medium tabular-nums cursor-pointer ${
                              curFps === fps
                                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                                : 'border-white/10 bg-white/[0.04] text-slate-300'
                            }`}
                          >
                            {fps} fps
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-400">编码策略</span>
                      <div className="grid grid-cols-2 gap-1">
                        {([
                          { k: 'clarity' as const, label: '清晰优先' },
                          { k: 'balanced' as const, label: '流畅优先' },
                        ]).map((opt) => (
                          <button
                            key={opt.k}
                            type="button"
                            onClick={() => void selectClarityMode(opt.k)}
                            className={`py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                              curClarity === opt.k
                                ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                                : 'border-white/10 bg-white/[0.04] text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Display options */}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setVideoFit((f) => f === 'cover' ? 'contain' : 'cover')}
                      className="flex-1 py-1.5 px-2.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/10 text-[11px] text-slate-200 cursor-pointer"
                    >
                      画面裁切：{videoFit === 'cover' ? '充满屏幕' : '完整无裁切'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLocalMirror((m) => !m)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/10 text-[11px] text-slate-200 cursor-pointer"
                    >
                      自拍镜像：{localMirror ? '开启' : '关闭'}
                    </button>
                  </div>

                  {/* Camera / Mic / Output selectors when devices exist */}
                  {((mediaState.videoInputDevices?.length || 0) > 1 || (mediaState.audioInputDevices?.length || 0) > 1 || (mediaState.audioOutputDevices?.length || 0) > 1) && (
                    <div className="space-y-2 pt-1 border-t border-white/10">
                      {(mediaState.videoInputDevices?.length || 0) > 1 && (
                        <label className="block space-y-1">
                          <span className="text-[11px] text-slate-400">摄像头</span>
                          <select
                            value={mediaState.selectedVideoInputId || ''}
                            onChange={(e) => void selectVideoInput(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                          >
                            {mediaState.videoInputDevices?.map((d) => (
                              <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                            ))}
                          </select>
                        </label>
                      )}
                      {(mediaState.audioInputDevices?.length || 0) > 1 && (
                        <label className="block space-y-1">
                          <span className="text-[11px] text-slate-400">麦克风</span>
                          <select
                            value={mediaState.selectedAudioInputId || ''}
                            onChange={(e) => void selectAudioInput(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                          >
                            {mediaState.audioInputDevices?.map((d) => (
                              <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                            ))}
                          </select>
                        </label>
                      )}
                      {(mediaState.audioOutputDevices?.length || 0) > 1 && mediaState.supportsOutputSelection && (
                        <label className="block space-y-1">
                          <span className="text-[11px] text-slate-400">音频输出</span>
                          <select
                            value={mediaState.selectedAudioOutputId || ''}
                            onChange={(e) => void mediaSessionRef.current?.setAudioOutputDevice?.(e.target.value)}
                            className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                          >
                            {mediaState.audioOutputDevices?.map((d) => (
                              <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Detailed link telemetry */}
                  {stats && (
                    <div className="pt-1.5 border-t border-white/10 text-[11px] text-slate-400 grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
                      <span>发送：{stats.videoSendWidth && stats.videoSendHeight ? `${stats.videoSendWidth}×${stats.videoSendHeight}${stats.videoSendFps ? ` @${stats.videoSendFps}` : ''}` : '—'}</span>
                      <span>接收：{stats.videoRecvWidth && stats.videoRecvHeight ? `${stats.videoRecvWidth}×${stats.videoRecvHeight}${stats.videoRecvFps ? ` @${stats.videoRecvFps}` : ''}` : '—'}</span>
                      <span>上行码率：{typeof stats.videoOutboundKbps === 'number' ? `${stats.videoOutboundKbps} kbps` : '—'}</span>
                      <span>下行码率：{typeof stats.videoInboundKbps === 'number' ? `${stats.videoInboundKbps} kbps` : '—'}</span>
                      <span>延迟 / 丢包：{typeof stats.rttMs === 'number' ? `${stats.rttMs} ms` : '—'} / {stats.packetLossPct ?? 0}%</span>
                      <span>编码 / 限制：{stats.videoCodec || '自动'} / {stats.qualityLimitationReason || 'none'}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Notices + Bottom Controls */}
            <div className="px-4 pt-2 pb-[max(1.2rem,env(safe-area-inset-bottom))] bg-black/40 border-t border-white/10 space-y-2.5 shrink-0">
              {showVideoStage && stats && (
                <div className="mx-auto w-fit px-3 py-1 text-[11px] text-slate-300 flex flex-wrap items-center justify-center gap-2 tabular-nums">
                  <span className={`w-2 h-2 rounded-full ${stats.hasLocalAudio ? (stats.localLevel > 4 ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-400') : 'bg-rose-400'}`} />
                  <span>{stats.hasLocalAudio ? (callDevices.micEnabled ? `麦克风 ${stats.localLevel}%` : '已静音') : '无麦克风'}</span>
                  <span className="text-white/25">·</span>
                  <span>{stats.usingRelay ? `中继 ${stats.remoteAudioFrames}` : `${stats.iceCandidateType || stats.iceState}${stats.transportProtocol ? `/${stats.transportProtocol.toUpperCase()}` : ''}`}</span>
                  {stats.videoWidth && stats.videoHeight && (
                    <>
                      <span className="text-white/25">·</span>
                      <span className="text-cyan-200 font-medium">
                        {stats.videoWidth}×{stats.videoHeight}
                        {typeof stats.videoFps === 'number' && stats.videoFps > 0 ? ` · ${stats.videoFps}fps` : ''}
                        {typeof stats.videoBitrateKbps === 'number' ? ` · ${stats.videoBitrateKbps}kbps` : ''}
                      </span>
                    </>
                  )}
                  {typeof stats.rttMs === 'number' && <><span className="text-white/25">·</span><span>{stats.rttMs} ms</span></>}
                </div>
              )}
              {mediaState.micError && (
                <div className="mx-auto max-w-lg px-3 py-2 rounded-xl border border-rose-400/50 bg-rose-500/15 text-rose-100 text-xs flex flex-wrap items-center justify-center gap-2">
                  <MicOff className="w-4 h-4 text-rose-300 shrink-0" />
                  <span>{lang==='ar'?'تم رفض إذن الميكروفون، يمكنك الاستماع فقط الآن. اسمح بالميكروفون من أيقونة القفل في شريط العنوان ثم اضغط زر الميكروفون للمحاولة مرة أخرى.':lang==='en'?'Microphone permission denied — listen-only for now. Allow the microphone via the lock icon in the address bar, then tap the mic button to retry.':'麦克风权限被拒绝，当前只能收听。请在浏览器设置里允许麦克风，然后挂断重拨。'}</span>
                </div>
              )}
              {(mediaPhase === 'reconnecting' || mediaState.weakNetwork || stats?.weakNetwork) && (
                <div className="mx-auto max-w-lg px-3 py-2 rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-100 text-xs flex flex-wrap items-center justify-center gap-2 tabular-nums">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    {mediaPhase === 'reconnecting'
                      ? '网络波动或切换中，正在自动重连音视频通道…'
                      : `当前网络较弱${typeof stats?.rttMs === 'number' ? ` (延迟 ${stats.rttMs}ms${stats.packetLossPct ? ` · 丢包 ${stats.packetLossPct}%` : ''})` : ''}，已优先保障语音流畅`}
                  </span>
                  {showVideoStage && curQuality !== 'sd480' && (
                    <button
                      type="button"
                      onClick={() => { void selectClarityMode('balanced'); void selectVideoQuality('sd480'); }}
                      className="px-2 py-0.5 rounded-md bg-amber-400/25 hover:bg-amber-400/35 border border-amber-300/40 text-amber-50 text-[11px] font-semibold cursor-pointer"
                    >
                      切 480p 流畅
                    </button>
                  )}
                  {showVideoStage && callDevices.cameraEnabled && (
                    <button
                      type="button"
                      onClick={() => void toggleCallDevice('cameraEnabled')}
                      className="px-2 py-0.5 rounded-md bg-white/15 hover:bg-white/25 border border-white/20 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      切纯语音
                    </button>
                  )}
                </div>
              )}
              {/* 扬声器自动开启：出声被拦时由自动重试 effect 处理，不再显示「点击开启扬声器声音」按钮 */}
              {(callMediaNote || mediaState.error) && (
                <p className="text-center text-xs text-amber-200/90 px-2">{callMediaNote || mediaState.error}</p>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3.5">
                {['ringing','connecting','active','reconnecting'].includes(activeCall.status) && (
                  <>
                    <button type="button" onClick={()=>void toggleCallDevice('cameraEnabled')} className={`min-h-[52px] min-w-[60px] px-3 py-2 rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer ${callDevices.cameraEnabled ? 'border-white/15 bg-white/10 text-white' : 'border-rose-500/50 bg-rose-500/20 text-rose-200'}`}>
                      {callDevices.cameraEnabled ? <Video className="w-5 h-5"/> : <VideoOff className="w-5 h-5"/>}
                      <span>{callDevices.cameraEnabled ? '摄像头' : (activeCall.kind === 'audio' ? '开视频' : '关画面')}</span>
                    </button>
                    {showVideoStage && (
                      <>
                        <button type="button" onClick={()=>void switchCallCamera()} disabled={!callDevices.cameraEnabled || !mediaSessionRef.current} className="min-h-[52px] min-w-[58px] px-3 py-2 rounded-2xl border border-white/15 bg-white/10 text-white flex flex-col items-center justify-center gap-1 text-[11px] font-medium disabled:opacity-40 cursor-pointer">
                          <RefreshCw className="w-5 h-5"/>
                          <span>翻转</span>
                        </button>
                      </>
                    )}
                    {/* 共享屏幕入口已摘（2026-12-03 用户下令去掉）：只摘按钮渲染，底层发布/观看逻辑保留不删 */}
                    {false && (
                    <button type="button" onClick={()=>void toggleCallDevice('screenSharing')} className={`min-h-[52px] min-w-[60px] px-3 py-2 rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer ${!callDevices.screenSharing ? 'border-white/15 bg-white/10 text-white' : 'border-cyan-400/35 bg-cyan-400/12 text-cyan-200'}`}>
                      {callDevices.screenSharing ? <MonitorOff className="w-5 h-5"/> : <Monitor className="w-5 h-5"/>}
                      <span>{callDevices.screenSharing ? '停止共享' : '共享屏幕'}</span>
                    </button>
                    )}
                  </>
                )}
                {activeCall.scope === 'group' && ['connecting','active','reconnecting'].includes(activeCall.status) && (
                  <button type="button" onClick={()=>void leaveActiveGroupCall()} disabled={!!callAction} className="min-h-[52px] px-4 rounded-2xl border border-white/15 bg-white/10 text-[var(--one-text,#f4f3ee)] text-xs font-semibold disabled:opacity-40 cursor-pointer">离开通话</button>
                )}
                {!isTerminal && (
                  <button type="button" onClick={()=>void endOrCancelActiveCall()} disabled={!!callAction} className="h-[54px] px-7 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-[var(--i2-shadow-md)] disabled:opacity-40 cursor-pointer">
                    <PhoneOff className="w-5 h-5"/>
                    <span>{activeCall.status === 'ringing' && activeCall.initiatorId === currentUser?.id ? '取消' : '挂断'}</span>
                  </button>
                )}
                {isTerminal && (
                  <button type="button" onClick={()=>{ void cleanupCallMedia('dismiss'); setActiveCall(null); setCallMediaNote(null); setCallMinimized(false); }} className="h-[50px] px-7 rounded-full bg-white/[0.06] hover:bg-slate-700 text-white text-sm font-semibold cursor-pointer">关闭</button>
                )}
              </div>
            </div>
          </div>
          </>
        );
      })()}
        </>,
        document.body
      ) : null}
    </div>
  );
};

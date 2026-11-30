/**
 * 悬浮 AI 定位（用户 2026-11-28 16:59 定版）：
 * 悬浮 AI 只是一个简单随意的 AI，不跟 AI 中心比，不需要太隆重太正式。
 * AI 中心（AIHub）才是全功能主体，要达到所有标准；悬浮 AI 保持轻量：
 * 聊天、语音、基本工具可用即可，不要再往这里堆 AI 中心同级的复杂面板/功能，
 * 也不要为了「对齐 AI 中心」给悬浮加正式流程。已有基本功能保留，不删。
 */
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Disc3,
  ExternalLink,
  Flame,
  Heart,
  HelpCircle,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl, wsUrl } from '../../apiBase.ts';
import { uploadAndCalibratePortrait } from './customAvatarStore.ts';
import { useOptionalPlayerContext } from '../../music/PlayerContext.tsx';
import { aiMemoryTokenHeaders, appendAiMemoryTokenParam, getAiProfileKey } from '../../utils/aiProfile.ts';
import { AudioLiveClient } from './audioLiveClient.ts';
import { startCoupleVoiceCall } from './coupleVoiceCall.ts';
import {
  DEFAULT_TEETH_MESH_RIG,
  getCompanionEdition,
  resolveConsistentCompanionEdition,
  useConsistentCompanionEdition,
  type TeethMeshRig,
} from './companionEditions.ts';
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { FixedCompanionPicker } from './FixedCompanionPicker.tsx';

// Explicit 3D oral teeth mesh & jaw rig configuration for HolographicAICompanion
const HOLOGRAPHIC_3D_TEETH_RIG: TeethMeshRig = {
  ...DEFAULT_TEETH_MESH_RIG,
  enabled: true,
  upperArchHeight: 0.44,
  lowerArchHeight: 0.20,
  widthRatio: 0.87,
  occlusionDepth: 0.24,
  incisorHighlight: 0.78,
  minOpenVisibility: 0.025,
};
import { createCompanionLipSyncSource, createCompanionVisemeSource } from './visemeSource.ts';
import { activityLabel, getActivityPhrase, useCompanionLife } from './companionLife.ts';
import {
  collectLivePageContext,
  type LivePageContextSummary,
} from '../../utils/pageContextEngine.ts';
import {
  executeGeminiToolCall,
  parseInstantAgentAction,
  resolveConversationalFallback,
  type WebsiteControlHandlers,
} from '../../utils/oneAgentController.ts';
import { dispatchAgentClientActions } from '../../agent/agentClient.ts';
import { WorkingDots } from './WorkingDots.tsx';
import { LIVE_ACTION_EVENT } from './liveAction.ts';

// 夫妻互叫 + 互动分享：对方伙伴传来的待送达消息（仅固定账号 00001/00002）
interface PartnerDelivery {
  id: string;
  from: string;
  kind:
    | 'call'
    | 'book'
    | 'song'
    | 'page'
    | 'message'
    | 'share-result'
    | 'chat-invite'
    | 'chat-accept'
    | 'chat-decline'
    | 'chat-msg'
    | 'chat-end'
    | 'voice-offer'
    | 'voice-answer'
    | 'voice-end';
  text?: string;
  signal?: string;
  bookId?: string;
  bookTitle?: string;
  songTitle?: string;
  songArtist?: string;
  tab?: string;
  accepted?: boolean;
  createdAt: number;
}
import {
  analyzeDialogueEmotion,
  buildExpressivePhrases,
  detectUserDistress,
  type VoiceEmotion,
} from '../../utils/emotionEngine.ts';
import {
  readVoiceListeningMode,
  subscribeVoiceListeningMode,
  writeVoiceListeningMode,
  type VoiceListeningMode,
} from '../../utils/voiceModeSettings.ts';
import { uiStateManager, useAgentUiState } from '../../agent/uiStateManager.ts';
import {
  getSteadyVoiceLevel,
  playNormalizedArrayBuffer,
  playNormalizedBase64Audio,
  setSteadyVoiceText,
  stopSteadyVoice,
  unlockSteadyVoiceAudio,
} from '../../utils/steadyVoicePlayer.ts';
import { sanitizeAiPlainReply } from '../../utils/aiPlainText.ts';

export type CompanionEmotion =
  | 'calm'
  | 'happy'
  | 'excited'
  | 'curious'
  | 'concerned'
  | 'empathetic'
  | 'playful'
  | 'coquettish'
  | 'focused'
  | 'thinking';

type VoicePhase =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'action' | 'partner';
  text: string;
  emotion?: CompanionEmotion;
  interrupted?: boolean;
  movies?: import('../../types/index.ts').MovieCardItem[];
  images?: string[];
}

export interface HolographicAICompanionProps {
  lang: Language;
  theme?: 'light' | 'dark';
  isAuthenticated?: boolean;
  memberNumber?: string;
  isBoss?: boolean;
  userName?: string;
  userCity?: string;
  currentTab?: string;
  showLauncher?: boolean;
  placement?: 'center-bottom' | 'corner';
  onFlyTo?: (lat: number, lng: number) => void;
  onExploreUniverse?: () => void;
  onOpenAIHub?: () => void;
  onNavigateTab?: (tab: string) => void;
  onPlayMusicAction?: (opts: { query?: string; crawl?: boolean }) => void;
  onOpenBookAction?: (opts: { query: string }) => void;
  onWatchDocumentaryAction?: (opts: {
    query: string;
    platform?: 'all' | 'bilibili' | 'youtube';
    randomPick?: boolean;
  }) => void;
  onBrowserSearchAction?: (query: string) => void;
  onGlobalSearchAction?: (query: string) => void;
  onSetTheme?: (theme: 'dark' | 'light') => void;
  onSetLang?: (lang: Language) => void;
  onSetImmersive?: (v: boolean) => void;
  onOpenCommandPalette?: () => void;
  onReplayIntro?: () => void;
  onCreatePost?: (postData: { content: string; category: string }) => Promise<void> | void;
  onCreateArticle?: (articleData: { title: string; content: string; category: string }) => Promise<void> | void;
  onFilterCountry?: (countryCode: string | null) => void;
  onToggleJoinCommunity?: (commId: string) => void;
  onOpenBook?: (bookId: string) => void;
  onOpenKnowledge?: (nodeId: string) => void;
  onOpenProfile?: () => void;
  onOpenAuth?: () => void;
  onOpenSecurity?: () => void;
  onToggleLocationPrivacy?: () => void;
  onOpenMessages?: (conversationId?: string) => void;
  onOpenCalls?: () => void;
  onQuickCall?: (kind: 'audio' | 'video', target: { targetUserId?: string; conversationId?: string }) => void;
}

const VOICE_PREF_KEY = 'earth-one-ai-voice-pref:v2';
const VOICE_SESSION_STORAGE_KEY = 'earth-one-voice-session:v1';
const POS_KEY = 'earth-one-ai-launcher-pos:v1';
const DEFAULT_MUSIC_COVER = '/assets/music/ambient-space.jpg';

const VOICE_OPTIONS = [
  { id: 'Zephyr', labelZh: 'Zephyr · 清澈灵动', labelEn: 'Zephyr · Bright' },
  { id: 'Kore', labelZh: 'Kore · 温暖柔和', labelEn: 'Kore · Warm' },
  { id: 'Puck', labelZh: 'Puck · 活力好奇', labelEn: 'Puck · Playful' },
  { id: 'Charon', labelZh: 'Charon · 沉稳深邃', labelEn: 'Charon · Deep' },
  { id: 'Fenrir', labelZh: 'Fenrir · 果断锐利', labelEn: 'Fenrir · Crisp' },
] as const;

const EMOTION_META: Record<
  CompanionEmotion,
  { zh: string; en: string; hex: number; cssAccent: string; ringClass: string }
> = {
  calm: {
    zh: '平静聆听',
    en: 'Serene',
    hex: 0x8ecfff,
    cssAccent: '#C4B998',
    ringClass: 'border-slate-400/50 shadow-[var(--i2-shadow-sm)]',
  },
  happy: {
    zh: '愉悦开心',
    en: 'Happy',
    hex: 0xf5c451,
    cssAccent: '#F5C451',
    ringClass: 'border-amber-400/70 shadow-[var(--i2-shadow-sm)]',
  },
  excited: {
    zh: '兴奋雀跃',
    en: 'Excited',
    hex: 0xfb923c,
    cssAccent: '#FB923C',
    ringClass: 'border-orange-400/75 shadow-[var(--i2-shadow-sm)]',
  },
  curious: {
    zh: '充满好奇',
    en: 'Curious',
    hex: 0x34d399,
    cssAccent: '#7FA372',
    ringClass: 'border-emerald-400/70 shadow-[var(--i2-shadow-sm)]',
  },
  concerned: {
    zh: '关切在意',
    en: 'Concerned',
    hex: 0xf87171,
    cssAccent: '#F87171',
    ringClass: 'border-rose-400/75 shadow-[var(--i2-shadow-sm)]',
  },
  empathetic: {
    zh: '温柔共情',
    en: 'Empathetic',
    hex: 0xf472b6,
    cssAccent: '#F472B6',
    ringClass: 'border-pink-400/70 shadow-[var(--i2-shadow-sm)]',
  },
  playful: {
    zh: '俏皮轻快',
    en: 'Playful',
    hex: 0x2dd4bf,
    cssAccent: '#A3BC8C',
    ringClass: 'border-teal-400/70 shadow-[var(--i2-shadow-sm)]',
  },
  coquettish: {
    zh: '撒娇俏皮',
    en: 'Coy & Sweet',
    hex: 0xf472b6,
    cssAccent: '#F472B6',
    ringClass: 'border-pink-400/70 shadow-[var(--i2-shadow-sm)]',
  },
  focused: {
    zh: '专注执行',
    en: 'Focused',
    hex: 0x60a5fa,
    cssAccent: '#8A8172',
    ringClass: 'border-blue-400/75 shadow-[var(--i2-shadow-sm)]',
  },
  thinking: {
    zh: '深度思考',
    en: 'Thinking',
    hex: 0xa78bfa,
    cssAccent: '#C4B998',
    ringClass: 'border-slate-400/70 shadow-[var(--i2-shadow-sm)]',
  },
};

function mapVoiceEmotionToCompanion(v: VoiceEmotion): CompanionEmotion {
  if (v === 'cheerful' || v === 'affectionate') return 'happy';
  if (v === 'coquettish') return 'coquettish';
  if (v === 'excited') return 'excited';
  if (v === 'curious') return 'curious';
  if (v === 'empathetic') return 'empathetic';
  if (v === 'playful') return 'playful';
  return 'calm';
}

function mapCompanionToVoiceEmotion(c: CompanionEmotion): VoiceEmotion {
  if (c === 'happy') return 'cheerful';
  if (c === 'coquettish') return 'coquettish';
  if (c === 'excited') return 'excited';
  if (c === 'curious') return 'curious';
  if (c === 'empathetic' || c === 'concerned') return 'empathetic';
  if (c === 'playful') return 'playful';
  return 'calm';
}

function stripCompanionMarkup(raw: string): string {
  return sanitizeAiPlainReply(raw, { preserveCodeBlocks: false });
}

function EmotionIcon({ emotion }: { emotion: CompanionEmotion }) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (emotion) {
    case 'excited':
      return <Flame className={`${cls} text-orange-400`} />;
    case 'happy':
      return <Sparkles className={`${cls} text-amber-400`} />;
    case 'curious':
      return <HelpCircle className={`${cls} text-emerald-400`} />;
    case 'concerned':
      return <AlertCircle className={`${cls} text-rose-400`} />;
    case 'empathetic':
    case 'coquettish':
      return <Heart className={`${cls} text-pink-400`} />;
    case 'playful':
      return <Zap className={`${cls} text-teal-400`} />;
    case 'focused':
      return <Brain className={`${cls} text-blue-400`} />;
    case 'thinking':
      return <Brain className={`${cls} text-slate-400`} />;
    default:
      return <Wind className={`${cls} text-slate-400`} />;
  }
}

function buildUnifiedEmbedUrl(rawUrl: string | undefined, isPlaying: boolean): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('youtube')) {
      // Keep YouTube embed URL stable per track so toggling play/pause uses postMessage instead of reloading iframe
      u.searchParams.set('autoplay', '1');
      u.searchParams.set('enablejsapi', '1');
      u.searchParams.set('playsinline', '1');
      u.searchParams.set('rel', '0');
      u.searchParams.set('modestbranding', '1');
      if (typeof window !== 'undefined' && window.location?.origin) {
        u.searchParams.set('origin', window.location.origin);
      }
      return u.toString();
    }
    if (u.hostname.includes('bilibili')) {
      u.searchParams.set('page', u.searchParams.get('page') || '1');
      u.searchParams.set('high_quality', '1');
      u.searchParams.set('as_wide', '1');
      u.searchParams.set('danmaku', '0');
      u.searchParams.delete('muted');
      u.searchParams.set('autoplay', isPlaying ? '1' : '0');
      return u.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

const GardenSpiritEmblem: React.FC<{
  size?: number;
  isGardenHome: boolean;
  isGardenDay: boolean;
  isDarkSurface: boolean;
  voiceActive: boolean;
  phase: VoicePhase;
  energy?: number;
}> = ({ size = 32, isGardenHome, isDarkSurface, voiceActive, phase, energy = 0 }) => {
  const uid = useId();
  const coreGradId = `oneOrbCore_${uid}`;
  const starGradId = `oneOrbStar_${uid}`;
  const useCoolDarkGlass = isGardenHome || isDarkSurface;
  const primaryGlow =
    phase === 'listening'
      ? '#7fa372'
      : phase === 'thinking'
        ? '#A79B7C'
        : phase === 'speaking'
          ? '#c6ccd5'
          : phase === 'error'
            ? '#fb7185'
            : useCoolDarkGlass
              ? '#C6CCD5'
              : '#2B2B2E';
  const secondaryGlow =
    phase === 'listening'
      ? '#a3bc8c'
      : phase === 'thinking'
        ? '#C6CCD5'
        : useCoolDarkGlass
          ? '#e9c9a8'
          : '#C6CCD5';
  const outerRing = useCoolDarkGlass
    ? 'rgba(194,163,107, 0.42)'
    : 'rgba(178, 58, 38, 0.28)';
  const innerRing = useCoolDarkGlass
    ? 'rgba(245, 243, 238, 0.22)'
    : 'rgba(178,58,38, 0.18)';
  const pulseScale = voiceActive || phase === 'thinking' ? 1 + Math.min(0.14, energy * 0.22 + (phase === 'thinking' ? 0.04 : 0)) : 1;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="pointer-events-none shrink-0 transition-transform duration-150"
      style={{ transform: `scale(${pulseScale.toFixed(3)})` }}
    >
      <defs>
        <radialGradient id={coreGradId} cx="50%" cy="42%" r="58%">
          <stop offset="0%" stopColor={secondaryGlow} stopOpacity="0.95" />
          <stop offset="55%" stopColor={primaryGlow} stopOpacity="0.58" />
          <stop offset="100%" stopColor={primaryGlow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={starGradId} x1="8" y1="8" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={useCoolDarkGlass ? '#f7f8fa' : '#2b2b2e'} />
          <stop offset="55%" stopColor={secondaryGlow} />
          <stop offset="100%" stopColor={primaryGlow} />
        </linearGradient>
      </defs>
      {/* Ambient luminous core */}
      <circle cx="20" cy="20" r="14.5" fill={`url(#${coreGradId})`} fillOpacity={useCoolDarkGlass ? '0.45' : '0.28'} />
      {/* Precision orbital ring */}
      <circle
        cx="20"
        cy="20"
        r="17"
        stroke={outerRing}
        strokeWidth="1.15"
        strokeDasharray={voiceActive || phase === 'thinking' ? '4 2.5' : undefined}
      />
      <ellipse
        cx="20"
        cy="20"
        rx="13.5"
        ry="6.4"
        transform="rotate(-28 20 20)"
        stroke={innerRing}
        strokeWidth="1"
      />
      {/* Crisp 4-point ONE star emblem echoing HomeBottomNav's ONE AI icon */}
      <path
        d="M20 7.8 C20.9 14.3 25.7 19.1 32.2 20 C25.7 20.9 20.9 25.7 20 32.2 C19.1 25.7 14.3 20.9 7.8 20 C14.3 19.1 19.1 14.3 20 7.8 Z"
        fill={`url(#${starGradId})`}
        fillOpacity="0.95"
      />
      <circle cx="20" cy="20" r="2.6" fill={useCoolDarkGlass ? '#f7f8fa' : '#ffffff'} fillOpacity="0.92" />
    </svg>
  );
};

export const HolographicAICompanion: React.FC<HolographicAICompanionProps> = (props) => {
  const {
    lang,
    theme = 'light',
    isAuthenticated = true,
    userName,
    userCity,
    currentTab = 'globe',
    showLauncher = true,
    placement = 'corner',
  } = props;

  const isZh = lang === 'zh';
  const player = useOptionalPlayerContext();
  const agentSnap = useAgentUiState();
  // 固定五位卡通 AI 伴侣（女 2 位 + 男 3 位），全局实时同步
  const exclusiveEdition = getCompanionEdition(props.memberNumber, props.isBoss);
  const [selectedCompanion, setSelectedCompanionId] = useConsistentCompanionEdition(props.memberNumber, props.isBoss);
  const companionEdition = props.isBoss ? null : selectedCompanion;
  // 伴侣生活系统
  const companionLife = useCompanionLife(companionEdition, agentSnap.liveWeather ?? null);
  const prevActivityRef = useRef(companionLife.activity);
  const [roamPhase, setRoamPhase] = useState<'in' | 'sliding-down' | 'roaming' | 'sliding-up'>('in');
  const roamPhaseRef = useRef(roamPhase);
  roamPhaseRef.current = roamPhase;
  const aiName = companionEdition ? companionEdition.name : (agentSnap.aiName || 'ONE');
  const isGardenHome = currentTab === 'globe';
  const isGardenDay = isGardenHome && agentSnap.gardenDaylight > 0.44;

  const [phase, setPhase] = useState<VoicePhase>('idle');
  // 实时动作状态：工具真执行时显示「正在干什么」，结束切回聆听/说话（与 AI 中心共用事件通道）
  const [liveActionLabel, setLiveActionLabel] = useState('');
  useEffect(() => {
    const onLiveAction = (e: Event) => {
      const label = (e as CustomEvent).detail?.label;
      setLiveActionLabel(typeof label === 'string' ? label : '');
    };
    window.addEventListener(LIVE_ACTION_EVENT, onLiveAction as EventListener);
    return () => window.removeEventListener(LIVE_ACTION_EVENT, onLiveAction as EventListener);
  }, []);
  const [voiceActive, setVoiceActive] = useState(false);
  // AI 中心实时语音是否进行中（保活后切页不断）：悬浮伙伴据此显示「语音进行中」并回 AI 中心接回
  const [hubVoiceActive, setHubVoiceActive] = useState<boolean>(() => {
    try {
      return Boolean((window as any).__oneHubLiveState?.active);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const onHubState = (e: Event) => {
      const detail = (e as CustomEvent).detail as { active?: boolean } | undefined;
      setHubVoiceActive(Boolean(detail?.active));
    };
    window.addEventListener('one-hub-live-state', onHubState);
    return () => window.removeEventListener('one-hub-live-state', onHubState);
  }, []);
  const [hudOpen, setHudOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [fullscreenChat, setFullscreenChat] = useState(false);
  const hudOpenRef = useRef(false);
  hudOpenRef.current = hudOpen;
  // 定制伴侣定时逗开心：气泡文案与说话动画
  const [cheerBubble, setCheerBubble] = useState<string | null>(null);
  const [cheerSpeaking, setCheerSpeaking] = useState(false);
  const [isResearching, setIsResearching] = useState(false);
  const [browserView, setBrowserView] = useState<null | { url: string; label: string }>(null);
  // 打开类工具真回执（第 1 批）：记下带 requestId 的打开请求，iframe 真 onLoad 后才回 ack
  const pendingOpenAckRef = useRef<{ requestId: string; url: string } | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (typeof detail.url === 'string') {
        setBrowserView({ url: detail.url, label: String(detail.label || '') });
        (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = true;
        if (typeof detail.requestId === 'string' && detail.requestId) {
          pendingOpenAckRef.current = { requestId: detail.requestId, url: detail.url };
        }
      }
    };
    const onClose = () => {
      setBrowserView(null);
      (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = false;
    };
    window.addEventListener('eo-open-browser', onOpen as EventListener);
    window.addEventListener('eo-close-browser', onClose as EventListener);
    return () => {
      window.removeEventListener('eo-open-browser', onOpen as EventListener);
      window.removeEventListener('eo-close-browser', onClose as EventListener);
    };
  }, []);
  // 夫妻分享裁决（第2批④）：文字通道的 respond_to_partner_share 经 oneAgentController
  // 派发此事件，这里接住真执行接受/拒绝（与语音 tool_call 路径同一套 accept/decline）。
  useEffect(() => {
    const onRespondShare = (e: Event) => {
      const accept = (e as CustomEvent).detail?.accept === true;
      if (accept) acceptPartnerShareRef.current();
      else declinePartnerShareRef.current();
    };
    window.addEventListener('eo-respond-partner-share', onRespondShare as EventListener);
    return () => window.removeEventListener('eo-respond-partner-share', onRespondShare as EventListener);
  }, []);
  // 安静形态上报（用户三形态定版③）：小框视频真播放时告诉服务端暂停主动问候/续说，
  // 用户开口叫它才回应；视频停了恢复正常。只在状态翻转时发。
  const watchingVideoRef = useRef(false);
  useEffect(() => {
    const onActivity = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const watching = d.kind === 'yt-video' && d.playerState === 1;
      if (watchingVideoRef.current === watching) return;
      watchingVideoRef.current = watching;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'context', watchingVideo: watching }));
        } catch {}
      }
    };
    window.addEventListener('eo-browser-activity', onActivity as EventListener);
    return () => window.removeEventListener('eo-browser-activity', onActivity as EventListener);
  }, []);
  const [workPanel, setWorkPanel] = useState<null | {
    query: string;
    steps: string[];
    results: Array<{ title: string; url: string }>;
    done: boolean;
  }>(null);
  const researchingTimerRef = useRef<number | null>(null);
  // 兜底语音沉默主动问候（第 3 批）：非 Live 通道同样补上——AI 说完后用户沉默
  // 14–26 秒随机间隔主动聊一句，每轮 ≤2 次，用户一开口立刻取消，看视频时不触发。
  const fallbackProactiveTimerRef = useRef<number | null>(null);
  const fallbackProactiveCountRef = useRef(0);
  const clearFallbackProactiveTimer = () => {
    if (fallbackProactiveTimerRef.current) {
      window.clearTimeout(fallbackProactiveTimerRef.current);
      fallbackProactiveTimerRef.current = null;
    }
  };
  const cheerIdxRef = useRef(0);
  const [showVoiceMenu, setShowVoiceMenu] = useState(false);
  const [mutedOutput, setMutedOutput] = useState(false);
  const [liveModeEngine, setLiveModeEngine] = useState<'gemini-live' | 'companion-api'>('gemini-live');
  const [listeningMode, setListeningMode] = useState<VoiceListeningMode>(() => readVoiceListeningMode());

  useEffect(() => {
    const onOpenHud = () => { setHudOpen(true); setFullscreenChat(true); };
    const onCloseHud = () => { setHudOpen(false); setFullscreenChat(false); };
    const onReaderOpen = () => setReaderOpen(true);
    const onReaderClose = () => setReaderOpen(false);
    window.addEventListener('one-open-live-companion', onOpenHud);
    window.addEventListener('one-close-live-companion', onCloseHud);
    window.addEventListener('one-reader-open', onReaderOpen);
    window.addEventListener('one-reader-close', onReaderClose);
    return () => {
      window.removeEventListener('one-open-live-companion', onOpenHud);
      window.removeEventListener('one-close-live-companion', onCloseHud);
      window.removeEventListener('one-reader-open', onReaderOpen);
      window.removeEventListener('one-reader-close', onReaderClose);
    };
  }, []);

  const [emotion, setEmotion] = useState<CompanionEmotion>('calm');
  const [emotionIntensity, setEmotionIntensity] = useState(0.65);
  const [emotionReason, setEmotionReason] = useState('');

  const [voiceName, setVoiceName] = useState<string>(() => {
    // 声音性别跟伙伴走：女生伙伴用女声、男生伙伴用男声（晓晓 Zephyr / 成成 Puck / 奶团 Zephyr / 胖达 Puck）。
    // 伙伴自带声音优先于旧的全局偏好，避免女伙伴顶着低沉男声；声线设置里仍可手动改。
    if (companionEdition?.voiceName) return companionEdition.voiceName;
    try {
      const saved = localStorage.getItem(VOICE_PREF_KEY);
      if (saved && VOICE_OPTIONS.some((v) => v.id === saved)) return saved;
    } catch {}
    return 'Kore';
  });

  // 切换伙伴（奶团/胖达/晓晓/成成）时，实时对话声音跟着换成该伙伴的声音
  const lastEditionIdRef = useRef<string | null>(companionEdition?.id ?? null);
  useEffect(() => {
    const id = companionEdition?.id ?? null;
    if (id && id !== lastEditionIdRef.current) {
      lastEditionIdRef.current = id;
      if (companionEdition?.voiceName) setVoiceName(companionEdition.voiceName);
    }
  }, [companionEdition]);

  const [textInput, setTextInput] = useState('');
  const [isSendingText, setIsSendingText] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [energySnapshot, setEnergySnapshot] = useState<{ input: number; output: number }>({
    input: 0,
    output: 0,
  });

  // Unified Music Player embed & popover state hosted inside One. orb
  const [musicPopoverOpen, setMusicPopoverOpen] = useState(false);
  const [showMiniVideo, setShowMiniVideo] = useState(false);
  const [stageRect, setStageRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [auroraIdx, setAuroraIdx] = useState(0);
  const embedIframeRef = useRef<HTMLIFrameElement | null>(null);
  const popoverStageAnchorRef = useRef<HTMLDivElement | null>(null);

  const phaseRef = useRef<VoicePhase>('idle');
  phaseRef.current = phase;
  const emotionRef = useRef<CompanionEmotion>('calm');
  emotionRef.current = emotion;
  const emotionIntensityRef = useRef<number>(0.65);
  emotionIntensityRef.current = emotionIntensity;
  const voiceActiveRef = useRef(false);
  voiceActiveRef.current = voiceActive;
  const mutedOutputRef = useRef(false);
  const bargeInAudioGuardUntilRef = useRef(0);
  mutedOutputRef.current = mutedOutput;
  const listeningModeRef = useRef<VoiceListeningMode>(listeningMode);
  listeningModeRef.current = listeningMode;
  const profileKeyRef = useRef<string>(getAiProfileKey());
  const voiceSessionIdRef = useRef<string>(
    (() => {
      try {
        const saved = localStorage.getItem(VOICE_SESSION_STORAGE_KEY);
        if (saved && saved.trim()) return saved.trim();
      } catch {}
      const fresh = `voice_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        localStorage.setItem(VOICE_SESSION_STORAGE_KEY, fresh);
      } catch {}
      return fresh;
    })()
  );

  const wsRef = useRef<WebSocket | null>(null);
  const audioClientRef = useRef<AudioLiveClient | null>(null);
  // Web Audio API 实时音频流口型分析器（直接采样 24kHz PCM 实时语音与 TTS 音频总线）
  const lipSyncSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionLipSyncSource>>) | null>(null);
  if (!lipSyncSourceRef.current) {
    lipSyncSourceRef.current = createCompanionLipSyncSource(() => audioClientRef.current?.getLipSyncFrame() ?? null);
  }
  // 逐音口型（用户定版 2026-11-28）：朗读逐字对、实时语音逐音判（供小头像回退层使用）
  const visemeSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionVisemeSource>>) | null>(null);
  if (!visemeSourceRef.current) {
    visemeSourceRef.current = createCompanionVisemeSource(() => audioClientRef.current?.getOutputFreqData() ?? null);
  }
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackObjectUrlRef = useRef<string | null>(null);
  const speakSeqRef = useRef(0);
  const autoSpeakTextRef = useRef(false);
  const suppressUserSpeechUntilRef = useRef(0);
  const speechRecRef = useRef<any>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const voiceNameRef = useRef(voiceName);
  voiceNameRef.current = voiceName;
  // 双招呼去重（第 3 批）：服务端 Live 已出声（招呼）后，本地兜底招呼不再重复出声
  const serverSpokeRef = useRef(false);
  const currentOutputTurnIdRef = useRef<string | null>(null);
  const currentInputTurnIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Music player synchronization refs
  const playerRef = useRef(player);
  playerRef.current = player;
  const isMusicPlayingRef = useRef(false);
  const pausedMusicForVoiceRef = useRef(false);
  const explicitStopMusicRef = useRef(false);
  const speculativePauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentTrack = player?.currentTrack ?? null;
  const isMusicPlaying = Boolean(player?.state.isPlaying);
  isMusicPlayingRef.current = isMusicPlaying;
  const isOnVenus = currentTab === 'venus';
  // 真查资料/干活类工具（第 3 批）：看电脑形态只由这些工具的真执行事件驱动，
  // 不再靠关键词正则猜测；工具执行完立刻转回面对用户。
  const RESEARCH_TOOLS = new Set([
    'web_research',
    'lookup_live_knowledge',
    'open_browser',
    'browser_and_search',
    'control_browser',
    'vps_browser_act',
    'vps_run_command',
    'github_read',
    'github_write',
    'search_library',
    'read_library_section',
    'get_weather',
    'search_movies',
  ]);
  // 朝向定版：只有真查资料（isResearching）才看电脑；听歌时跳舞；
  // 其余时候（包括在书库/语言页陪学）都面对用户，不许一直盯着电脑。
  const companionBehavior: 'normal' | 'studying' | 'dancing' = isResearching
    ? 'studying'
    : isMusicPlaying && currentTrack
      ? 'dancing'
      : 'normal';
  // 伙伴不能一直睡觉：没事时可以睡，但用户需要它时（面板打开/聊天说话/学习/放歌）必须醒着
  const companionNeeded = hudOpen || phase !== 'idle' || companionBehavior !== 'normal';
  const effectiveActivity = companionLife.activity === 'sleep' && companionNeeded
    ? 'study'
    : companionLife.activity;
  const effectiveOutfitKey = effectiveActivity !== companionLife.activity
    ? (companionLife.isBaseOutfit ? 'base' : 'daily')
    : companionLife.outfitKey;
  // 被叫醒时不用睡觉图，穿当日轮换套
  const effectiveAvatarSrc = effectiveActivity !== companionLife.activity
    ? companionLife.dailyAvatarSrc
    : companionLife.avatarSrc;
  const canRunAudioSession = Boolean(
    isAuthenticated && player?.sessionActivated && !player?.userStopped && currentTrack
  );
  const rawEmbed =
    currentTrack?.playback.embedUrl ||
    (currentTrack?.raw as any)?.embedUrl ||
    currentTrack?.sources.find((s) => s.kind === 'embed' && s.embedUrl)?.embedUrl;
  const liveEmbedSrc = canRunAudioSession ? buildUnifiedEmbedUrl(rawEmbed, isMusicPlaying) : undefined;
  const showUnifiedMusicControls = canRunAudioSession && !isOnVenus;

  useEffect(() => {
    return subscribeVoiceListeningMode((mode) => {
      setListeningMode(mode);
      listeningModeRef.current = mode;
    });
  }, []);

  const sendYouTubeCmd = useCallback((func: 'playVideo' | 'pauseVideo' | 'stopVideo') => {
    try {
      const win = embedIframeRef.current?.contentWindow;
      if (!win) return;
      if (func === 'stopVideo') {
        win.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
      }
      win.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
    } catch {}
  }, []);

  const resumeMusicIfPausedForVoice = useCallback(() => {
    if (speculativePauseTimerRef.current) {
      clearTimeout(speculativePauseTimerRef.current);
      speculativePauseTimerRef.current = null;
    }
    const p = playerRef.current;
    if (!p || explicitStopMusicRef.current) {
      pausedMusicForVoiceRef.current = false;
      return;
    }
    if (pausedMusicForVoiceRef.current && p.currentTrack && !p.userStopped) {
      pausedMusicForVoiceRef.current = false;
      p.unlockAudio();
      void p.resumeAudioContext();
      p.play();
      sendYouTubeCmd('playVideo');
    }
  }, [sendYouTubeCmd]);

  const pauseMusicForVoice = useCallback(
    (isSpeculative = false) => {
      const p = playerRef.current;
      if (!p) return;
      if (speculativePauseTimerRef.current) {
        clearTimeout(speculativePauseTimerRef.current);
        speculativePauseTimerRef.current = null;
      }
      if (p.state.isPlaying || isMusicPlayingRef.current || pausedMusicForVoiceRef.current) {
        if (p.state.isPlaying || isMusicPlayingRef.current) {
          pausedMusicForVoiceRef.current = true;
          p.pause();
        }
        sendYouTubeCmd('pauseVideo');
        if (isSpeculative) {
          speculativePauseTimerRef.current = setTimeout(() => {
            speculativePauseTimerRef.current = null;
            if (phaseRef.current !== 'speaking' && phaseRef.current !== 'thinking' && pausedMusicForVoiceRef.current) {
              resumeMusicIfPausedForVoice();
            }
          }, 1800);
        }
      }
    },
    [resumeMusicIfPausedForVoice, sendYouTubeCmd]
  );

  // Cycle aurora aura color while music is playing outside Venus tab
  useEffect(() => {
    if (!showUnifiedMusicControls || !isMusicPlaying) return;
    const timer = setInterval(() => {
      setAuroraIdx((i) => (i + 1) % 5);
    }, 1800);
    return () => clearInterval(timer);
  }, [showUnifiedMusicControls, isMusicPlaying]);

  useEffect(() => {
    if (isOnVenus || !canRunAudioSession) {
      setMusicPopoverOpen(false);
    }
  }, [isOnVenus, canRunAudioSession]);

  useEffect(() => {
    if (!liveEmbedSrc || !liveEmbedSrc.includes('youtube')) return;
    sendYouTubeCmd(isMusicPlaying ? 'playVideo' : 'pauseVideo');
  }, [isMusicPlaying, liveEmbedSrc, sendYouTubeCmd]);

  useEffect(() => {
    const onTriggerPlay = () => {
      explicitStopMusicRef.current = false;
      sendYouTubeCmd('playVideo');
    };
    const onTriggerPause = () => {
      sendYouTubeCmd('pauseVideo');
    };
    window.addEventListener('one-music-trigger-play', onTriggerPlay);
    window.addEventListener('one-music-trigger-pause', onTriggerPause);
    return () => {
      window.removeEventListener('one-music-trigger-play', onTriggerPlay);
      window.removeEventListener('one-music-trigger-pause', onTriggerPause);
    };
  }, [sendYouTubeCmd]);

  // Dock persistent YouTube/Bilibili iframe into #venus-stage-slot or orb popover preview
  useLayoutEffect(() => {
    if (!canRunAudioSession || !liveEmbedSrc) {
      setStageRect(null);
      return;
    }
    const ro = new ResizeObserver(() => measure());
    let observedTarget: Element | null = null;
    // 性能修复：rect 没变就不 setState（此前每 250ms/每次滚动都塞新对象，
    // 整个悬浮伙伴组件跟着重渲染）；滚动测量走 rAF 节流，定时兜底放宽到 1s。
    let lastRect: { top: number; left: number; width: number; height: number } | null = null;
    const applyRect = (next: { top: number; left: number; width: number; height: number } | null) => {
      const same = (lastRect === null && next === null)
        || (lastRect !== null && next !== null
          && Math.abs(lastRect.top - next.top) < 0.5
          && Math.abs(lastRect.left - next.left) < 0.5
          && Math.abs(lastRect.width - next.width) < 0.5
          && Math.abs(lastRect.height - next.height) < 0.5);
      if (same) return;
      lastRect = next;
      setStageRect(next);
    };
    const measure = () => {
      const target = isOnVenus
        ? document.getElementById('venus-stage-slot')
        : musicPopoverOpen && showMiniVideo
          ? popoverStageAnchorRef.current
          : null;
      if (target && target !== observedTarget) {
        ro.disconnect();
        ro.observe(target);
        observedTarget = target;
      }
      if (!target) {
        applyRect(null);
        return;
      }
      const r = target.getBoundingClientRect();
      if (r.width > 20 && r.height > 20 && r.bottom > 54 && r.top < window.innerHeight) {
        applyRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      } else {
        applyRect(null);
      }
    };
    let scrollRaf = 0;
    const measureOnScroll = () => {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0;
        measure();
      });
    };
    measure();
    const mo = isOnVenus
      ? new MutationObserver(() => {
          if (document.getElementById('venus-stage-slot') !== observedTarget) {
            measure();
          }
        })
      : null;
    if (mo) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measureOnScroll, true);
    window.addEventListener('one-venus-stage-change', measure);
    const rafTick = setInterval(measure, 1000);
    return () => {
      ro.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measureOnScroll, true);
      window.removeEventListener('one-venus-stage-change', measure);
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      clearInterval(rafTick);
    };
  }, [canRunAudioSession, liveEmbedSrc, isOnVenus, musicPopoverOpen, showMiniVideo, currentTrack?.id]);

  // Build live page context snapshot on demand
  const getPageContext = useCallback((): LivePageContextSummary => {
    return collectLivePageContext({
      currentTab,
      theme,
      lang,
      isAuthenticated,
      userName,
      userCity,
      memberNumber: props.memberNumber || undefined,
      music: player
        ? {
            isPlaying: player.state.isPlaying,
            title: player.currentTrack?.title,
            artist: player.currentTrack?.artist,
            volume: Math.round((player.state.volume ?? 0.8) * 100),
            muted: player.state.muted,
          }
        : undefined,
      // 小浏览器真实状态随 context 回传（第 1 批）
      miniBrowser: browserView
        ? { open: true, url: browserView.url, title: browserView.label || undefined, loading: pendingOpenAckRef.current !== null, visible: true, kind: 'page' }
        : { open: false },
    });
  }, [currentTab, theme, lang, isAuthenticated, userName, userCity, player, props.memberNumber, browserView]);

  const proactiveSuggestions = useMemo(() => {
    return collectLivePageContext({
      currentTab,
      theme,
      lang,
      isAuthenticated,
      userName,
      userCity,
      music: player
        ? {
            isPlaying: player.state.isPlaying,
            title: player.currentTrack?.title,
            artist: player.currentTrack?.artist,
            volume: Math.round((player.state.volume ?? 0.8) * 100),
            muted: player.state.muted,
          }
        : undefined,
    }).proactiveSuggestions;
  }, [currentTab, theme, lang, isAuthenticated, userName, userCity, player, hudOpen]);

  const controlHandlersRef = useRef<WebsiteControlHandlers>({
    lang,
    theme,
    player,
    getPageContext,
  });
  controlHandlersRef.current = {
    lang,
    theme,
    player,
    getPageContext,
    onNavigateTab: props.onNavigateTab,
    onFlyTo: props.onFlyTo,
    onExploreUniverse: props.onExploreUniverse,
    onOpenAIHub: props.onOpenAIHub,
    onPlayMusicAction: props.onPlayMusicAction,
    onOpenBookAction: props.onOpenBookAction,
    onWatchDocumentaryAction: props.onWatchDocumentaryAction,
    onBrowserSearchAction: props.onBrowserSearchAction,
    onGlobalSearchAction: props.onGlobalSearchAction,
    onSetTheme: props.onSetTheme,
    onSetLang: props.onSetLang,
    onSetImmersive: props.onSetImmersive,
    onOpenCommandPalette: props.onOpenCommandPalette,
    onReplayIntro: props.onReplayIntro,
    onCreatePost: props.onCreatePost,
    onCreateArticle: props.onCreateArticle,
    onFilterCountry: props.onFilterCountry,
    onToggleJoinCommunity: props.onToggleJoinCommunity,
    onOpenBook: props.onOpenBook,
    onOpenKnowledge: props.onOpenKnowledge,
    onOpenProfile: props.onOpenProfile,
    onOpenAuth: props.onOpenAuth,
    onOpenSecurity: props.onOpenSecurity,
    onToggleLocationPrivacy: props.onToggleLocationPrivacy,
    onOpenMessages: props.onOpenMessages,
    onOpenCalls: props.onOpenCalls,
    onQuickCall: props.onQuickCall,
  };

  useEffect(() => {
    if (hudOpen) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [transcript, hudOpen]);

  const distressHoldRef = useRef(0);
  // 等用户把话说完：累积识别文本，静默 1.6 秒后才提交，避免抢话
  const speechBufferRef = useRef('');
  const speechSubmitTimerRef = useRef<number | null>(null);

  const appendEntry = useCallback(
    (role: TranscriptEntry['role'], text: string, extra?: Partial<TranscriptEntry>) => {
      const clean = stripCompanionMarkup(text);

      if (!clean) return '';
      const id = `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setTranscript((prev) => [...prev.slice(-24), { id, role, text: clean, ...extra }]);
      return id;
    },
    []
  );

  // Stop all AI audio output immediately (< 5ms)
  const stopAllOutputImmediately = useCallback((markInterrupted = true, fromUserBargeIn = false) => {
    const wasSpeaking = phaseRef.current === 'speaking';
    speakSeqRef.current += 1;
    audioClientRef.current?.flushOutput();
    stopSteadyVoice();
    if (fallbackAudioRef.current) {
      try {
        fallbackAudioRef.current.onended = null;
        fallbackAudioRef.current.onerror = null;
        fallbackAudioRef.current.pause();
        fallbackAudioRef.current.src = '';
      } catch {}
      fallbackAudioRef.current = null;
    }
    if (fallbackObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(fallbackObjectUrlRef.current);
      } catch {}
      fallbackObjectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (abortControllerRef.current) {
      try {
        abortControllerRef.current.abort();
      } catch {}
      abortControllerRef.current = null;
    }

    if (markInterrupted && currentOutputTurnIdRef.current) {
      const targetId = currentOutputTurnIdRef.current;
      setTranscript((prev) =>
        prev.map((item) => (item.id === targetId ? { ...item, interrupted: true } : item))
      );
    }
    currentOutputTurnIdRef.current = null;

    if (fromUserBargeIn) {
      // User just started speaking — NEVER drop their own speech! Instead drop stale AI audio frames.
      suppressUserSpeechUntilRef.current = 0;
      bargeInAudioGuardUntilRef.current = Date.now() + 950;
    } else if (wasSpeaking) {
      suppressUserSpeechUntilRef.current = Date.now() + 260;
    }

    if (voiceActiveRef.current) {
      setPhase('listening');
    } else if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') {
      setPhase('idle');
    }
  }, []);

  const handleManualInterrupt = useCallback(() => {
    stopAllOutputImmediately(true, true);
    setEmotion('empathetic');
    setEmotionReason(isZh ? '好的，我停下来啦，你慢慢说' : 'Paused — listening gently');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
      } catch {}
    }
  }, [isZh, stopAllOutputImmediately]);

  // Keep live Gemini session synced whenever user navigates or changes theme/music
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const timer = setTimeout(() => {
      try {
        ws.send(
          JSON.stringify({
            type: 'context',
            pageContext: getPageContext(),
          })
        );
      } catch {}
    }, 150);
    return () => clearTimeout(timer);
  }, [currentTab, theme, lang, isAuthenticated, player?.state.isPlaying, player?.currentTrack?.id, getPageContext]);

  const stopVoiceSession = useCallback(() => {
    voiceActiveRef.current = false;
    autoSpeakTextRef.current = false;
    setVoiceActive(false);
    clearFallbackProactiveTimer();
    fallbackProactiveCountRef.current = 0;
    try { recorderLoopRef.current?.stop(); } catch {}
    recorderLoopRef.current = null;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (speechSubmitTimerRef.current) {
      clearTimeout(speechSubmitTimerRef.current);
      speechSubmitTimerRef.current = null;
    }
    speechBufferRef.current = '';
    stopAllOutputImmediately(false);

    if (speechRecRef.current) {
      try {
        speechRecRef.current.onend = null;
        speechRecRef.current.onresult = null;
        speechRecRef.current.abort?.();
        speechRecRef.current.stop?.();
      } catch {}
      speechRecRef.current = null;
    }
    if (audioClientRef.current) {
      audioClientRef.current.dispose();
      audioClientRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
    setEnergySnapshot({ input: 0, output: 0 });
    setPhase('idle');
    resumeMusicIfPausedForVoice();
  }, [resumeMusicIfPausedForVoice, stopAllOutputImmediately]);

  // 单会话协调：AI 中心开语音时，悬浮伙伴让出麦克风
  useEffect(() => {
    const onStopCompanion = () => stopVoiceSession();
    window.addEventListener('one-stop-companion-voice', onStopCompanion);
    return () => window.removeEventListener('one-stop-companion-voice', onStopCompanion);
  }, [stopVoiceSession]);

  useEffect(() => {
    return () => {
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  // 夫妻通话一旦激活（自己拨出或接听对方来电），实时语音会话立刻让出麦克风/扬声器，
  // 避免 AI 的声音漏进通话、通话声音被 AI 麦克风收走造成回声。
  useEffect(() => {
    const onCallActive = () => stopVoiceSession();
    window.addEventListener('one-couple-call-active', onCallActive);
    return () => window.removeEventListener('one-couple-call-active', onCallActive);
  }, [stopVoiceSession]);

  // Speak via Gemini TTS (POST /api/ai/tts), expressive keyless server TTS phrases (GET /api/ai/tts), or SpeechSynthesis fallback
  const speakFallbackReply = useCallback(
    async (text: string, replyEmotion: CompanionEmotion) => {
      if (mutedOutputRef.current) {
        resumeMusicIfPausedForVoice();
        return;
      }
      const clean = stripCompanionMarkup(text).replace(/[*_#`>]/g, '').trim();

      if (!clean) {
        resumeMusicIfPausedForVoice();
        return;
      }

      const mySeq = ++speakSeqRef.current;
      pauseMusicForVoice(false);
      setPhase('speaking');

      // 用户定版（2026-11-27）：全站只用谷歌声音，浏览器机械合成音兜底已移除（取不到声音就不出声）
      const speakUttAndWait = (_phraseText: string): Promise<boolean> => Promise.resolve(false);

      const finishAll = () => {
        if (mySeq === speakSeqRef.current) {
          // Suppress residual speaker echo so fallback speech recognition doesn't hear the AI as the user.
          suppressUserSpeechUntilRef.current = Date.now() + 1500;
          setPhase(voiceActiveRef.current ? 'listening' : 'idle');
          resumeMusicIfPausedForVoice();
        }
      };

      unlockSteadyVoiceAudio();

      // 1. Primary natural human voice via Gemini TTS (POST /api/ai/tts — steady loudness-locked WAV)
      try {
        const res = await fetch(apiUrl('/api/ai/tts'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            emotion: replyEmotion,
            voiceName: voiceNameRef.current,
          }),
        });
        if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;
        if (res.ok) {
          const data = await res.json();
          if (data?.success && data.audioBase64) {
            setSteadyVoiceText(clean);
            const played = await playNormalizedBase64Audio(
              data.audioBase64,
              data.mimeType || 'audio/wav',
              () => mySeq === speakSeqRef.current && !mutedOutputRef.current
            );
            if (played) {
              finishAll();
              return;
            }
          }
        }
      } catch {
        // fall through to secondary normalized server TTS
      }

      if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;

      // 2. Fallback server TTS (GET /api/ai/tts) routed through steady loudness bus at locked 1.0x rate
      const voiceEmo = mapCompanionToVoiceEmotion(replyEmotion);
      const analysis = analyzeDialogueEmotion('', clean, voiceEmo);
      const phrases = buildExpressivePhrases(clean, analysis, 'audio');
      const phraseList =
        phrases.length > 0
          ? phrases
          : [
              {
                text: clean.slice(0, 220),
                emotion: voiceEmo,
                pitch: 1.0,
                rate: 1.0,
                baiduSpd: 5,
                audioPlaybackRate: 1.0,
                pauseAfterMs: 30,
              },
            ];

      for (let i = 0; i < phraseList.length; i++) {
        if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;
        const p = phraseList[i];
        let phrasePlayed = false;

        try {
          const ttsUrl = `${apiUrl('/api/ai/tts')}?text=${encodeURIComponent(p.text)}&lang=${isZh ? 'zh' : 'en'}&spd=5`;
          const getRes = await fetch(ttsUrl);
          if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;
          if (getRes.ok) {
            const ab = await getRes.arrayBuffer();
            if (ab.byteLength > 200) {
              setSteadyVoiceText(p.text);
              phrasePlayed = await playNormalizedArrayBuffer(
                ab,
                'audio/mpeg',
                () => mySeq === speakSeqRef.current && !mutedOutputRef.current
              );
            }
          }
        } catch {
          phrasePlayed = false;
        }

        if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;

        if (!phrasePlayed) {
          await speakUttAndWait(p.text);
        }

        if (mySeq !== speakSeqRef.current || mutedOutputRef.current) return;
        if (i < phraseList.length - 1) {
          await new Promise((r) => setTimeout(r, 30));
        }
      }

      finishAll();
    },
    [isZh, pauseMusicForVoice, resumeMusicIfPausedForVoice]
  );

  // Fallback text/action turn via /api/ai/companion-turn
  // opts.proactive（第 3 批）：兜底语音沉默主动问候——系统指令只发给模型，不冒充用户气泡
  const runCompanionTurnApi = useCallback(
    async (userPrompt: string, speakOut: boolean, opts?: { proactive?: boolean }) => {
      const clean = userPrompt.trim();
      if (!clean) return;

      stopAllOutputImmediately(true);
      setIsSendingText(true);
      setPhase('thinking');
      if (!opts?.proactive) {
        appendEntry('user', clean);
      }
      // 看电脑形态改真工具事件驱动（第 3 批）：此前靠关键词正则猜「要查资料」就
      // 提前摆出看电脑姿势（误切风险），现删除——只有真工具执行（tool_call/
      // tool_activity/响应里的 researchSources 与研究类 toolCalls）才看电脑，
      // 干完立刻转回面对用户。

      const recentHistory = transcript
        .filter((t) => t.role === 'user' || t.role === 'assistant')
        .slice(-14)
        .map((t) => ({ role: t.role as 'user' | 'assistant', content: t.text }));

      // Instant deterministic fast-path for crisp single commands (compound/emotional prompts go to Gemini)
      const isCompoundOrEmotional =
        clean.length > 18 ||
        /(?:有点|好累|疲惫|难过|开心|记住|顺便|并|并且|而且|然后|同时|顺手|\band\b|\bthen\b|\balso\b)/i.test(clean);
      const instant = isCompoundOrEmotional ? null : parseInstantAgentAction(clean, isZh, recentHistory);
      if (instant && instant.type !== 'none') {
        if (instant.type === 'play_music') {
          if (instant.control === 'stop' || instant.control === 'pause') {
            explicitStopMusicRef.current = true;
            pausedMusicForVoiceRef.current = false;
          } else {
            explicitStopMusicRef.current = false;
          }
          await executeGeminiToolCall(
            'control_music_player',
            instant.control
              ? { action: instant.control === 'prev' ? 'previous' : instant.control }
              : { action: 'play_query', query: instant.query },
            controlHandlersRef.current
          );
          setEmotion(instant.control === 'stop' ? 'calm' : 'happy');
        } else if (instant.type === 'watch_documentary') {
          await executeGeminiToolCall(
            'watch_cinema_video',
            { query: instant.query, platform: instant.platform, autoPlay: true },
            controlHandlersRef.current
          );
          setEmotion('excited');
        } else if (instant.type === 'open_book') {
          await executeGeminiToolCall('open_book_action', { query: instant.query }, controlHandlersRef.current);
          setEmotion('curious');
        } else if (instant.type === 'navigate_tab') {
          await executeGeminiToolCall('navigate_to_space', { space: instant.tab }, controlHandlersRef.current);
          setEmotion('focused');
        } else if (instant.type === 'close_browser') {
          const fb = await executeGeminiToolCall('close_browser', {}, controlHandlersRef.current);
          instant.reply = fb.summary;
          setEmotion('calm');
        } else if (instant.type === 'browser_search') {
          // 真工具执行期间看电脑，执行完转回（第 3 批）
          setIsResearching(true);
          await executeGeminiToolCall(
            'browser_and_search',
            { mode: 'browser_url_or_search', query: instant.query },
            controlHandlersRef.current
          );
          setIsResearching(false);
          setEmotion('curious');
        } else if (instant.type === 'fly_to') {
          await executeGeminiToolCall(
            'control_earth_globe',
            { action: 'fly_to', lat: instant.lat, lng: instant.lng, placeName: instant.place },
            controlHandlersRef.current
          );
          setEmotion('excited');
        } else if (instant.type === 'set_theme') {
          await executeGeminiToolCall('control_appearance', { theme: instant.theme }, controlHandlersRef.current);
          setEmotion('happy');
        } else if (instant.type === 'set_language') {
          await executeGeminiToolCall('control_appearance', { language: instant.lang }, controlHandlersRef.current);
          setEmotion('happy');
        }
        appendEntry('assistant', instant.reply, { emotion: emotionRef.current });
        setIsSendingText(false);
        if (speakOut) {
          void speakFallbackReply(instant.reply, emotionRef.current);
        } else {
          setPhase(voiceActiveRef.current ? 'listening' : 'idle');
        }
        return;
      }

      const ac = new AbortController();
      abortControllerRef.current = ac;

      const requestBody = JSON.stringify({
        prompt: clean,
        lang,
        sessionId: voiceSessionIdRef.current,
        profileKey: profileKeyRef.current,
        pageContext: getPageContext(),
        history: recentHistory,
      });

      const finalizeCompanionPayload = async (data: any, streamedEntryId: string | null) => {
        // 查资料完成：把来源填进小浏览器框
        if (Array.isArray(data?.researchSources) && data.researchSources.length > 0) {
          setWorkPanel((prev) => ({
            query: prev?.query || clean.slice(0, 80),
            steps: [...(prev?.steps || []), isZh ? `找到 ${data.researchSources.length} 个结果，读完了` : `Found ${data.researchSources.length} results`],
            results: data.researchSources,
            done: true,
          }));
          setIsResearching(false);
        } else {
          setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
          setIsResearching(false);
        }
        if (typeof data?.sessionId === 'string' && data.sessionId.trim()) {
          voiceSessionIdRef.current = data.sessionId.trim();
          try {
            localStorage.setItem(VOICE_SESSION_STORAGE_KEY, data.sessionId.trim());
          } catch {}
        }

        const distress = detectUserDistress(clean);
        let nextEmotion = (EMOTION_META[data.emotion as CompanionEmotion]
          ? data.emotion
          : 'calm') as CompanionEmotion;
        if (distress.distressed) {
          nextEmotion = 'empathetic';
        }

        const actionSummaries: string[] = [];
        if (Array.isArray(data.toolCalls)) {
          // 真工具事件驱动看电脑（第 3 批）：响应里真有研究类工具在执行才看电脑，
          // 执行完立刻转回面对用户（finally 里也会兜底清掉）
          if (data.toolCalls.some((tc: any) => RESEARCH_TOOLS.has(String(tc?.name || '')))) {
            setIsResearching(true);
          }
          for (const tc of data.toolCalls) {
            if (tc.name === 'control_music_player') {
              const act = String(tc.args?.action || '');
              if (act === 'stop' || act === 'pause') {
                explicitStopMusicRef.current = true;
                pausedMusicForVoiceRef.current = false;
              } else {
                explicitStopMusicRef.current = false;
              }
            }
            const fb = await executeGeminiToolCall(tc.name, tc.args || {}, controlHandlersRef.current);
            if (fb.summary) {
              actionSummaries.push(fb.summary);
              appendEntry('action', fb.summary, {
                ...(fb.movies?.length ? { movies: fb.movies } : {}),
                ...(fb.imageUrl ? { images: [fb.imageUrl] } : {}),
              });
            }
          }
        }

        // 工具执行完立刻转回面对用户（第 3 批）
        setIsResearching(false);

        const cleanedDataReply = typeof data.reply === 'string' ? stripCompanionMarkup(data.reply) : '';
        let finalReply =
          cleanedDataReply ||
          (actionSummaries.length > 0
            ? isZh
              ? `好的，已经为你处理好：${actionSummaries.join('、')}。`
              : `All set: ${actionSummaries.join(', ')}.`
            : resolveConversationalFallback(clean, isZh));
        if (distress.distressed) {
          const comfortLead = isZh
            ? '我听到你现在很难受，我在这里陪着你。'
            : "I can hear you're hurting. I'm here with you.";
          if (!/我在这里|陪着你|I'm here|with you/i.test(finalReply.slice(0, 40))) {
            finalReply = `${comfortLead} ${finalReply}`.trim();
          }
        }

        if (nextEmotion === 'calm') {
          const analyzed = analyzeDialogueEmotion(clean, finalReply);
          nextEmotion = mapVoiceEmotionToCompanion(analyzed.emotion);
          setEmotionIntensity(analyzed.intensity);
        } else if (distress.distressed) {
          setEmotionIntensity(Math.max(distress.intensity, 0.92));
        } else {
          setEmotionIntensity(typeof data.emotionIntensity === 'number' ? data.emotionIntensity : 0.78);
        }

        setEmotion(nextEmotion);
        setEmotionReason(
          distress.distressed
            ? (isZh ? '我听到你的情绪了，我在这里' : 'I hear you — I’m here')
            : (typeof data.emotionReason === 'string' ? data.emotionReason : '')
        );

        if (streamedEntryId) {
          setTranscript((prev) =>
            prev.map((item) =>
              item.id === streamedEntryId ? { ...item, text: finalReply, emotion: nextEmotion } : item
            )
          );
          currentOutputTurnIdRef.current = streamedEntryId;
        } else {
          currentOutputTurnIdRef.current = appendEntry('assistant', finalReply, { emotion: nextEmotion });
        }

        if (speakOut) {
          void speakFallbackReply(finalReply, nextEmotion);
        } else {
          setPhase(voiceActiveRef.current ? 'listening' : 'idle');
        }
      };

      try {
        // Primary ultra-fast SSE streaming path so replies start appearing within ~300-600ms
        const streamRes = await fetch(apiUrl('/api/ai/companion-turn-stream'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
          signal: ac.signal,
          body: requestBody,
        });

        const contentType = streamRes.headers.get('content-type') || '';
        if (streamRes.ok && contentType.includes('text/event-stream') && streamRes.body) {
          const reader = streamRes.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let streamedId: string | null = null;
          let streamedAcc = '';
          let donePayload: any = null;

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (ac.signal.aborted) {
              try {
                await reader.cancel();
              } catch {}
              return;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;
              try {
                const evt = JSON.parse(jsonStr);
                if (evt?.type === 'delta' && typeof evt.text === 'string' && evt.text) {
                  streamedAcc += evt.text;
                  const displaySoFar = stripCompanionMarkup(streamedAcc);
                  if (!displaySoFar) continue;
                  if (!streamedId) {
                    const id = `assistant_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                    streamedId = id;
                    currentOutputTurnIdRef.current = id;
                    setTranscript((prev) => [
                      ...prev.slice(-24),
                      { id, role: 'assistant', text: displaySoFar, emotion: 'focused' },
                    ]);
                  } else {
                    const targetId = streamedId;
                    setTranscript((prev) =>
                      prev.map((item) => (item.id === targetId ? { ...item, text: displaySoFar } : item))
                    );
                  }
                } else if (evt?.type === 'agent_step' && typeof evt.label === 'string' && evt.label) {
                  // 里程碑②：自主执行进度以动作条目展示（只报开始/规划/待确认，避免刷屏）
                  if (evt.status === 'started' || evt.status === 'planning' || evt.status === 'confirm_required') {
                    appendEntry('action', evt.label);
                  }
                } else if (evt?.type === 'done') {
                  donePayload = evt;
                }
              } catch {
                // ignore malformed partial frame
              }
            }
          }

          if (ac.signal.aborted) return;
          if (donePayload?.success) {
            await finalizeCompanionPayload(donePayload, streamedId);
            return;
          }
          if (streamedAcc.trim()) {
            await finalizeCompanionPayload(
              { success: true, reply: streamedAcc.trim(), emotion: 'calm', toolCalls: [] },
              streamedId
            );
            return;
          }
        }

        // Seamless JSON fallback if streaming endpoint is unavailable
        const res = await fetch(apiUrl('/api/ai/companion-turn'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: requestBody,
        });

        const data = await res.json().catch(() => ({}));
        if (ac.signal.aborted) return;

        if (res.ok && data?.success) {
          await finalizeCompanionPayload(data, null);
        } else {
          const fallback = resolveConversationalFallback(clean, isZh);
          setEmotion('concerned');
          setEmotionReason(isZh ? '网络波动' : 'Connection hiccup');
          appendEntry('assistant', fallback, { emotion: 'concerned' });
          setPhase(voiceActiveRef.current ? 'listening' : 'idle');
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          const fallback = resolveConversationalFallback(clean, isZh);
          setEmotion('concerned');
          appendEntry('assistant', fallback, { emotion: 'concerned' });
          setPhase(voiceActiveRef.current ? 'listening' : 'idle');
        }
      } finally {
        setIsSendingText(false);
        setIsResearching(false);
        setWorkPanel((prev) => (prev && !prev.done ? { ...prev, done: true, steps: [...prev.steps, isZh ? '查完了' : 'Done'] } : prev));
      }
    },
    [appendEntry, getPageContext, isZh, lang, speakFallbackReply, stopAllOutputImmediately, transcript]
  );

  // 兜底语音沉默主动问候（第 3 批）：AI 说完后用户沉默 14–26 秒随机间隔主动聊一句，
  // 每轮 ≤2 次，用户一开口立刻取消（各兜底回路在识别到用户说话时清掉），看视频时不触发。
  const armFallbackProactiveTimer = () => {
    clearFallbackProactiveTimer();
    if (fallbackProactiveCountRef.current >= 2) return;
    fallbackProactiveTimerRef.current = window.setTimeout(() => {
      fallbackProactiveTimerRef.current = null;
      if (!voiceActiveRef.current) return;
      if (watchingVideoRef.current) return;
      if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') return;
      fallbackProactiveCountRef.current += 1;
      void runCompanionTurnApi(
        isZh
          ? '[系统提示（不要念出来）：用户有一会儿没说话了。请自然地主动聊一句，或者轻轻问一句他在干什么、想什么；一两句就好。只输出你要说的话本身。]'
          : '[System note (do not read aloud): The user has been quiet for a while. Naturally start a short chat or gently ask what they are up to — one or two sentences. Output only what you would say.]',
        true,
        { proactive: true }
      ).then(() => armFallbackProactiveTimer());
    }, 14000 + Math.floor(Math.random() * 12000));
  };

  // Fallback Web SpeechRecognition loop when Gemini Live WS is unavailable
  // 录音兜底实时对话：浏览器没有听写时，用 MediaRecorder 录一句、发服务器转文字、AI 回复并出声，然后继续听
  const recorderLoopRef = useRef<{ stop: () => void } | null>(null);
  const startRecorderVoiceLoop = useCallback(async () => {
    setLiveModeEngine('companion-api');
    autoSpeakTextRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      appendEntry('action', isZh ? '需要麦克风权限才能语音对话，允许一下就能聊了。' : 'Microphone permission needed for voice chat.');
      voiceActiveRef.current = false;
      setVoiceActive(false);
      setPhase('idle');
      return;
    }
    setPhase('listening');
    setEmotion('happy');
    setEmotionReason(isZh ? '我在听呢，你说吧' : 'Listening — go ahead');
    // 开语音后一直没说话：14–26 秒随机主动问候（第 3 批）
    armFallbackProactiveTimer();
    let stopped = false;
    recorderLoopRef.current = {
      stop: () => {
        stopped = true;
        try { stream.getTracks().forEach((t) => t.stop()); } catch {}
      },
    };
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || '';
    while (!stopped && voiceActiveRef.current) {
      const blob: Blob | null = await new Promise((resolve) => {
        try {
          const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          const chunks: Blob[] = [];
          const ctx = new AudioContext();
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          let spoke = false;
          let silentMs = 0;
          let elapsed = 0;
          rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          rec.onstop = () => { try { ctx.close(); } catch {} resolve(chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null); };
          rec.start();
          const timer = window.setInterval(() => {
            elapsed += 120;
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += Math.abs(buf[i] - 128);
            const level = sum / buf.length;
            if (level > 6) {
              // 用户开口了：取消待触发的主动问候，计数清零（第 3 批）
              if (!spoke) {
                clearFallbackProactiveTimer();
                fallbackProactiveCountRef.current = 0;
              }
              spoke = true;
              silentMs = 0;
            } else if (spoke) silentMs += 120;
            // 2026-11-28 插话审查：兜底录音路径原 1.1 秒静默就截断发送，用户停顿想词会被抢话；拉长到 2 秒
            if ((spoke && silentMs >= 2000) || elapsed >= 30000 || stopped || !voiceActiveRef.current) {
              window.clearInterval(timer);
              try { rec.stop(); } catch { resolve(null); }
            }
          }, 120);
        } catch { resolve(null); }
      });
      if (stopped || !voiceActiveRef.current) break;
      if (!blob || blob.size < 1500) continue;
      setPhase('thinking');
      try {
        const b64 = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1] || '');
          r.onerror = reject;
          r.readAsDataURL(blob);
        });
        const resp = await fetch(apiUrl('/api/ai/voice-turn'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || 'audio/webm', lang }),
        });
        const data = await resp.json().catch(() => null);
        const heard = String(data?.text || '').trim();
        if (heard) {
          await runCompanionTurnApi(heard, true);
          // 等 AI 说完再继续听，避免把自己的声音录进去
          for (let i = 0; i < 120 && voiceActiveRef.current && (phaseRef.current === 'speaking' || phaseRef.current === 'thinking'); i++) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
      } catch {}
      if (voiceActiveRef.current && !stopped) {
        setPhase('listening');
        // 说完后排沉默主动问候（14–26 秒随机，用户开口即取消）
        armFallbackProactiveTimer();
      }
    }
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
  }, [isZh, lang, runCompanionTurnApi, appendEntry]);

  const startSpeechRecognitionFallback = useCallback(() => {
    setLiveModeEngine('companion-api');
    autoSpeakTextRef.current = true;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      // 没有浏览器听写（iPhone 主桌面模式常见）→ 走录音兜底，保证实时对话不断
      void startRecorderVoiceLoop();
      return;
    }

    setEmotion('happy');
    setEmotionReason(isZh ? 'One. 情绪伴侣在线 · 随时对话' : 'Emotional Companion Online');
    // 开语音后一直没说话：14–26 秒随机主动问候（第 3 批）
    armFallbackProactiveTimer();

    const launch = () => {
      if (!voiceActiveRef.current) return;
      try {
        const rec = new SpeechRec();
        rec.lang = isZh ? 'zh-CN' : 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onstart = () => {
          if (voiceActiveRef.current) setPhase('listening');
        };
        rec.onresult = (e: any) => {
          let finalText = '';
          let interimText = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
            else interimText += e.results[i][0].transcript;
          }
          const heard = interimText.trim() || finalText.trim();
          // 喊名字唤醒在外面玩的伴侣
          if (heard && companionEdition && roamPhaseRef.current !== 'in') {
            const lower = heard.toLowerCase();
            if (heard.includes(companionEdition.name) || lower.includes(companionEdition.nameEn.toLowerCase())) {
              wakeCompanionRef.current();
            }
          }
          // While AI is speaking, mic/SR will often pick up speaker output as "echo". Never treat it as a user turn.
          if (heard && phaseRef.current === 'speaking') {
            suppressUserSpeechUntilRef.current = Math.max(
              suppressUserSpeechUntilRef.current,
              Date.now() + 1200
            );
            return;
          }
          // Drop residual speaker echo tail after AI playback ends.
          if (Date.now() < suppressUserSpeechUntilRef.current) {
            return;
          }

          // 用户开口了：取消待触发的主动问候，计数清零（第 3 批）
          if (heard) {
            clearFallbackProactiveTimer();
            fallbackProactiveCountRef.current = 0;
          }

          // 只做情绪感知（界面表情），绝不在用户说话途中出声打断
          if (heard) {
            const distress = detectUserDistress(heard);
            if (distress.distressed) {
              distressHoldRef.current += 1;
              setEmotion('empathetic');
              setEmotionIntensity(Math.max(emotionIntensityRef.current, distress.intensity));
              setEmotionReason(isZh ? '听到你情绪不太好，我在这里' : 'I hear you — I’m here with you');
            } else {
              distressHoldRef.current = Math.max(0, distressHoldRef.current - 1);
            }
          }

          // 等用户说完再回应：累积文本，静默 1.6 秒后才提交这一轮
          if (heard) {
            speechBufferRef.current = finalText.trim() || heard;
            if (speechSubmitTimerRef.current) window.clearTimeout(speechSubmitTimerRef.current);
            speechSubmitTimerRef.current = window.setTimeout(() => {
              const text = speechBufferRef.current.trim();
              speechBufferRef.current = '';
              speechSubmitTimerRef.current = null;
              if (text && voiceActiveRef.current && phaseRef.current !== 'speaking') {
                distressHoldRef.current = 0;
                // 说完后排沉默主动问候（14–26 秒随机，用户开口即取消）
                void runCompanionTurnApi(text, true).then(() => armFallbackProactiveTimer());
              }
            }, 1600);
          }
        };
        rec.onend = () => {
          if (voiceActiveRef.current) {
            setTimeout(launch, 300);
          }
        };
        speechRecRef.current = rec;
        rec.start();
      } catch {
        setPhase('error');
      }
    };
    launch();
  }, [appendEntry, isZh, runCompanionTurnApi, speakFallbackReply, stopAllOutputImmediately]);

  // 点牌子上的伴侣：开/关语音对话（牌面同步聊天记录，伴侣头像同步口型）
  useEffect(() => {
    const onOpenVoice = () => {
      if (voiceActiveRef.current) {
        stopVoiceSession();
        setHudOpen(false);
      } else {
        void startLiveVoiceSession();
      }
    };
    window.addEventListener('one-open-live-companion-voice', onOpenVoice);
    return () => window.removeEventListener('one-open-live-companion-voice', onOpenVoice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 点导航正中间的 AI：进入原来的 AI 中心（只有一个入口，不另开聊天页）
  useEffect(() => {
    const onOpenAiChat = () => {
      props.onNavigateTab?.('aihub');
    };
    window.addEventListener('one-open-ai-chat', onOpenAiChat);
    return () => window.removeEventListener('one-open-ai-chat', onOpenAiChat);
  }, []);

  // 把说话状态同步给挂在牌子上的伴侣头像（口型/聆听/思考）
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('one-companion-phase', {
      detail: {
        phase: phase === 'connecting' ? 'thinking' : phase === 'error' ? 'idle' : phase,
        behavior: companionBehavior,
      },
    }));
  }, [phase, companionBehavior]);

  // 从其他 App 分享进来的内容：打开 AI 中心时自动接手处理
  useEffect(() => {
    if (!hudOpen) return;
    try {
      const raw = localStorage.getItem('eo_shared_content');
      if (!raw) return;
      localStorage.removeItem('eo_shared_content');
      const shared = JSON.parse(raw);
      const parts = [shared.title, shared.text, shared.url].filter(Boolean).join(' ');
      if (parts.trim()) {
        void runCompanionTurnApi(isZh ? `我从别的 App 分享了这个给你，帮我看看：${parts}` : `I shared this from another app, please handle it: ${parts}`, false);
      }
    } catch {}
  }, [hudOpen, isZh, runCompanionTurnApi]);

  // 庭院里对话时，把最近几条同步到学习牌牌面上显示
  useEffect(() => {
    if (!isGardenHome) return;
    const active = hudOpen || voiceActive;
    window.dispatchEvent(new CustomEvent('one-plaque-chat', {
      detail: {
        active,
        companionName: aiName,
        messages: transcript.filter((t) => t.role !== 'action').map((t) => ({ role: t.role, text: t.text })),
      },
    }));
  }, [isGardenHome, hudOpen, voiceActive, transcript, aiName]);

  // Start Gemini Live real-time full-duplex bidirectional voice session
  const startLiveVoiceSession = useCallback(async () => {
    // 单会话协调（Boss 2026-11-29 保活配套）：悬浮伙伴开语音时让 AI 中心的会话让出麦克风
    try {
      window.dispatchEvent(new Event('one-close-hub-live-voice'));
    } catch {}
    stopVoiceSession();
    voiceActiveRef.current = true;
    setVoiceActive(true);
    setHudOpen(true);
    setPhase('connecting');
    serverSpokeRef.current = false;
    // 点头像立刻有回应：连接慢时先本地出声打招呼，避免用户以为没反应。
    // 双招呼去重（第 3 批）：服务端已出声招呼过就不再本地招呼；
    // 本地招呼后上报 clientGreeted，服务端接通后也不再重复招呼。
    window.setTimeout(() => {
      if (voiceActiveRef.current && phaseRef.current === 'connecting' && !serverSpokeRef.current) {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'context', clientGreeted: true }));
          } catch {}
        }
        void speakFallbackReply(isZh ? '我在呢，你说吧。' : "I'm here, go ahead.", 'happy');
      }
    }, 2500);
    setEmotion('curious');
    setEmotionReason(isZh ? '正在建立实时全双工语音' : 'Connecting live duplex voice');

    const audioClient = new AudioLiveClient();
    audioClientRef.current = audioClient;

    const liveWsUrl = appendAiMemoryTokenParam(`${wsUrl('/ws/ai-live')}?profileKey=${encodeURIComponent(profileKeyRef.current)}`);
    const ws = new WebSocket(liveWsUrl);
    wsRef.current = ws;

    let liveFailed = false;

    ws.onopen = async () => {
      if (!voiceActiveRef.current) return;
      ws.send(
        JSON.stringify({
          type: 'init',
          lang,
          memberNumber: props.memberNumber || '',
          aiName,
          sessionId: voiceSessionIdRef.current,
          voiceName: voiceNameRef.current,
          profileKey: profileKeyRef.current,
          watchingVideo: watchingVideoRef.current,
          pageContext: getPageContext(),
        })
      );
      try {
        await audioClient.startMic({
          onMicPcmBase64: (b64) => {
            if (ws.readyState === WebSocket.OPEN && !liveFailed) {
              ws.send(JSON.stringify({ type: 'audio', data: b64 }));
            }
          },
          onLocalBargeIn: () => {
            // Instant <5ms local barge-in + immediate server interrupt so AI stops the second user speaks
            stopAllOutputImmediately(true, true);
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'interrupt' }));
              } catch {}
            }
            pauseMusicForVoice(true);
            setEmotion('empathetic');
            setEmotionReason(isZh ? '我在听呢，你慢慢说' : 'I hear you — go ahead');
          },
        });
      } catch {
        setPhase('error');
        setEmotion('concerned');
        setEmotionReason(isZh ? '需要麦克风权限' : 'Microphone permission needed');
        appendEntry(
          'action',
          isZh
            ? '还没有获取到麦克风权限呢，允许麦克风或直接在下方轻轻打字都可以和我聊。'
            : 'Microphone unavailable — type below anytime to talk gently with me.'
        );
        voiceActiveRef.current = false;
        setVoiceActive(false);
      }
    };

    ws.onmessage = async (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        if (msg.engine === 'deepseek' || msg.streaming) return;
        setLiveModeEngine('gemini-live');
        if (voiceActiveRef.current) {
          setPhase('listening');
          setEmotion('empathetic');
          setEmotionReason(isZh ? '温柔在线' : 'Gentle Live');
        }
        return;
      }

      if (msg.type === 'live_unavailable') {
        liveFailed = true;
        audioClient.stopMic();
        try {
          ws.close();
        } catch {}
        wsRef.current = null;
        startSpeechRecognitionFallback();
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        // 服务端已出声：本地兜底招呼不再重复（双招呼去重）
        serverSpokeRef.current = true;
        if (Date.now() < bargeInAudioGuardUntilRef.current) return;
        pauseMusicForVoice(false);
        if (!mutedOutputRef.current) {
          audioClient.setAssistantOutputting(true);
          audioClient.enqueuePcm24k(msg.data);
        }
        if (phaseRef.current !== 'speaking') {
          setPhase('speaking');
        }
        return;
      }

      if (msg.type === 'interrupted') {
        bargeInAudioGuardUntilRef.current = 0;
        stopAllOutputImmediately(true, true);
        setEmotion('empathetic');
        setEmotionReason(isZh ? '好呀，我先停下，你请讲' : 'Paused gently — listening');
        return;
      }

      if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
        bargeInAudioGuardUntilRef.current = 0;
        const piece = msg.text;
        if (!piece.trim()) return;

        // Ignore brief echo tail right after non-barge-in completion, never drop genuine user barge-in speech.
        const assistantPlaying =
          phaseRef.current === 'speaking' ||
          Boolean(audioClientRef.current?.isPlayingOutput());
        if (assistantPlaying || Date.now() < suppressUserSpeechUntilRef.current) {
          return;
        }

        const heardPiece = piece.trim();
        if (heardPiece) {
          // 自动实时感知用户说话内容与语气的情绪，直接驱动面部微表情（无需任何手动点击）
          const distress = detectUserDistress(heardPiece);
          if (distress.distressed) {
            distressHoldRef.current += 1;
            setEmotion('empathetic');
            setEmotionIntensity(Math.max(emotionIntensityRef.current, distress.intensity));
            setEmotionReason(isZh ? '听到你情绪不太好，我在这里' : 'I hear you — I’m here with you');
          } else {
            distressHoldRef.current = Math.max(0, distressHoldRef.current - 1);
            const analyzed = analyzeDialogueEmotion(heardPiece, '');
            if (analyzed.emotion !== 'calm') {
              setEmotion(mapVoiceEmotionToCompanion(analyzed.emotion));
              setEmotionIntensity(analyzed.intensity);
            }
          }
        }

        currentOutputTurnIdRef.current = null;
        setTranscript((prev) => {
          const existingId = currentInputTurnIdRef.current;
          if (existingId && prev.some((item) => item.id === existingId)) {
            return prev.map((item) =>
              item.id === existingId ? { ...item, text: item.text + piece } : item
            );
          }
          const newId = `user_${Date.now()}`;
          currentInputTurnIdRef.current = newId;
          return [...prev.slice(-24), { id: newId, role: 'user', text: piece }];
        });
        return;
      }

      if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
        // 服务端已出声：本地兜底招呼不再重复（双招呼去重）
        serverSpokeRef.current = true;
        const piece = stripCompanionMarkup(msg.text);
        if (!piece.trim()) return;
        // 自动跟随 AI 自己说话的情绪微调微表情
        const outAnalyzed = analyzeDialogueEmotion('', piece);
        if (outAnalyzed.emotion !== 'calm') {
          setEmotion(mapVoiceEmotionToCompanion(outAnalyzed.emotion));
          setEmotionIntensity(outAnalyzed.intensity);
        }
        currentInputTurnIdRef.current = null;
        setTranscript((prev) => {
          const existingId = currentOutputTurnIdRef.current;
          if (existingId && prev.some((item) => item.id === existingId)) {
            return prev.map((item) =>
              item.id === existingId
                ? { ...item, text: item.text + piece, emotion: emotionRef.current }
                : item
            );
          }
          const newId = `assistant_${Date.now()}`;
          currentOutputTurnIdRef.current = newId;
          return [
            ...prev.slice(-24),
            { id: newId, role: 'assistant', text: piece, emotion: emotionRef.current },
          ];
        });
        return;
      }

      // 轮次收尾兜底全文（用户定版 2026-11-28）：语音对话的文字必须进聊天框——
      // 服务端每轮结束会把用户与 AI 的完整文字再发一遍，这里据此把气泡补全，
      // 流式分片就算被过滤/丢失，聊天记录里也一定有完整对话。
      if (msg.type === 'input_transcript_final' && typeof msg.text === 'string') {
        const full = msg.text;
        if (!full.trim()) return;
        const fullAnalyzed = analyzeDialogueEmotion(full, '');
        if (fullAnalyzed.emotion !== 'calm') {
          setEmotion(mapVoiceEmotionToCompanion(fullAnalyzed.emotion));
          setEmotionIntensity(fullAnalyzed.intensity);
        }
        setTranscript((prev) => {
          const existingId = currentInputTurnIdRef.current;
          if (existingId && prev.some((item) => item.id === existingId)) {
            return prev.map((item) => (item.id === existingId ? { ...item, text: full } : item));
          }
          const newId = `user_${Date.now()}`;
          currentInputTurnIdRef.current = newId;
          return [...prev.slice(-24), { id: newId, role: 'user', text: full }];
        });
        return;
      }

      if (msg.type === 'output_transcript_final' && typeof msg.text === 'string') {
        const full = stripCompanionMarkup(msg.text);
        if (!full.trim()) return;
        const outFullAnalyzed = analyzeDialogueEmotion('', full);
        if (outFullAnalyzed.emotion !== 'calm') {
          setEmotion(mapVoiceEmotionToCompanion(outFullAnalyzed.emotion));
          setEmotionIntensity(outFullAnalyzed.intensity);
        }
        setTranscript((prev) => {
          const existingId = currentOutputTurnIdRef.current;
          if (existingId && prev.some((item) => item.id === existingId)) {
            return prev.map((item) =>
              item.id === existingId ? { ...item, text: full, emotion: emotionRef.current } : item
            );
          }
          const newId = `assistant_${Date.now()}`;
          currentOutputTurnIdRef.current = newId;
          return [
            ...prev.slice(-24),
            { id: newId, role: 'assistant', text: full, emotion: emotionRef.current },
          ];
        });
        return;
      }

      if (msg.type === 'couple_call_start') {
        // 用户对 AI 说了「打电话」：真拨夫妻通话；等 AI 说完确认句就停掉实时语音，
        // 把麦克风/扬声器让给通话（防回声、防 AI 在通话中抢话）
        void startCoupleVoiceCall(msg.video === true);
        window.setTimeout(() => stopVoiceSession(), 1600);
        return;
      }

      if (msg.type === 'proactive_line' && typeof msg.text === 'string' && msg.text.trim()) {
        // 兜底通道沉默主动问候（第 3 批）：服务端生成的主动话，进记录；
        // 语音会话进行中出声念出来（speakFallbackReply 自带回声抑制）
        const line = stripCompanionMarkup(msg.text).trim() || msg.text.trim();
        appendEntry('assistant', line, { emotion: 'happy' });
        if (voiceActiveRef.current) {
          void speakFallbackReply(line, 'happy');
        }
        return;
      }

      if (msg.type === 'emotion' && typeof msg.emotion === 'string') {
        const nextEmotion = (EMOTION_META[msg.emotion as CompanionEmotion]
          ? msg.emotion
          : 'calm') as CompanionEmotion;
        setEmotion(nextEmotion);
        if (typeof msg.intensity === 'number') setEmotionIntensity(msg.intensity);
        if (typeof msg.reason === 'string') setEmotionReason(msg.reason);
        return;
      }

      if (msg.type === 'tool_activity' && msg.activity === 'set_companion_avatar' && typeof msg.downloadUrl === 'string') {
        // 伙伴自换形象真上身：拉新形象图走既有五官校准流程，校准完头像立即换上
        void (async () => {
          try {
            const res = await fetch(apiUrl(msg.downloadUrl));
            if (!res.ok) return;
            const blob = await res.blob();
            const file = new File([blob], typeof msg.fileName === 'string' ? msg.fileName : 'companion-avatar.png', {
              type: blob.type || 'image/png',
            });
            await uploadAndCalibratePortrait(file);
          } catch {}
        })();
        return;
      }

      if (msg.type === 'tool_activity' && msg.activity === 'web_research') {
        // 查资料时伴侣拿电脑打字（studying 动作）；真工具事件驱动（第 3 批）：
        // start 进看电脑、step 续命、done 立刻转回面对用户，不再 7.5 秒硬退出；
        // 90 秒仅作防卡死兜底（done 丢失时不至于一直盯着电脑）。
        // 同时在聊天里打开一个小浏览器框，把查资料的过程一步步显示出来
        if (msg.status === 'start') {
          setIsResearching(true);
          const q = String(msg.query || msg.url || '').trim();
          setWorkPanel({
            query: q,
            steps: [isZh ? `正在搜索「${q}」…` : `Searching "${q}"…`],
            results: [],
            done: false,
          });
          if (researchingTimerRef.current) window.clearTimeout(researchingTimerRef.current);
          researchingTimerRef.current = window.setTimeout(() => setIsResearching(false), 90000);
        } else if (msg.status === 'step') {
          // 真进度事件续命：还在干活就继续看电脑，防卡死兜底重新计时
          setIsResearching(true);
          if (researchingTimerRef.current) window.clearTimeout(researchingTimerRef.current);
          researchingTimerRef.current = window.setTimeout(() => setIsResearching(false), 90000);
          setWorkPanel((prev) => {
            const base = prev || { query: '', steps: [], results: [], done: false };
            const steps = [...base.steps];
            let results = base.results;
            if (msg.step === 'results' && Array.isArray(msg.results)) {
              results = msg.results;
              steps.push(isZh ? `找到 ${msg.results.length} 个结果` : `Found ${msg.results.length} results`);
            } else if (msg.step === 'open') {
              steps.push(isZh ? `正在打开《${String(msg.title || msg.url || '')}》…` : `Opening "${String(msg.title || msg.url || '')}"…`);
            } else if (msg.step === 'read') {
              if (Array.isArray(msg.results) && msg.results.length) results = msg.results;
              steps.push(isZh ? '读完了，正在整理回答…' : 'Done reading, preparing the answer…');
            }
            return { ...base, steps, results };
          });
        } else {
          setIsResearching(false);
          setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
          if (researchingTimerRef.current) {
            window.clearTimeout(researchingTimerRef.current);
            researchingTimerRef.current = null;
          }
        }
        return;
      }

      if (msg.type === 'tool_call' && Array.isArray(msg.calls)) {
        setPhase('thinking');
        // 真工具事件驱动看电脑（第 3 批）：本轮真有研究类工具在执行才看电脑，
        // 全部执行完立刻转回面对用户
        if (msg.calls.some((c: any) => RESEARCH_TOOLS.has(String(c?.name || '')))) {
          setIsResearching(true);
        }
        const responses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];
        for (const call of msg.calls) {
          if (call.name === 'respond_to_partner_share') {
            const accept = call.args?.accept === true;
            if (accept) acceptPartnerShareRef.current();
            else declinePartnerShareRef.current();
            responses.push({ id: call.id, name: call.name, response: { ok: true, accepted: accept } });
            continue;
          }
          if (call.name === 'control_music_player') {
            const act = String(call.args?.action || '');
            if (act === 'stop' || act === 'pause') {
              explicitStopMusicRef.current = true;
              pausedMusicForVoiceRef.current = false;
            } else {
              explicitStopMusicRef.current = false;
            }
          }
          const fb = await executeGeminiToolCall(call.name, call.args || {}, controlHandlersRef.current);
          if (fb.summary) {
            appendEntry('action', fb.summary, {
              ...(fb.movies?.length ? { movies: fb.movies } : {}),
              ...(fb.imageUrl ? { images: [fb.imageUrl] } : {}),
            });
          }
          // 生图：图真渲染进对话记录后才回执 imageDisplayedInChat，没图一律 ok:false
          const response =
            call.name === 'generate_image'
              ? fb.imageUrl
                ? { ...fb.response, imageDisplayedInChat: true }
                : { ...fb.response, ok: false, imageDisplayedInChat: false }
              : fb.response;
          responses.push({
            id: call.id,
            name: call.name,
            response,
          });
        }
        // 工具执行完立刻转回面对用户（第 3 批）
        setIsResearching(false);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'tool_response', responses }));
        }
        return;
      }

      if (msg.type === 'turn_complete') {
        // 本轮结束：看电脑形态收尾，立刻转回面对用户（第 3 批）
        setIsResearching(false);
        if (researchingTimerRef.current) {
          window.clearTimeout(researchingTimerRef.current);
          researchingTimerRef.current = null;
        }
        // If we are still inside an echo-suppression window, discard any half-captured "user" transcript (likely AI echo).
        if (Date.now() < suppressUserSpeechUntilRef.current) {
          if (currentInputTurnIdRef.current) {
            const uid = currentInputTurnIdRef.current;
            setTranscript((prev) => prev.filter((item) => item.id !== uid));
          }
          currentInputTurnIdRef.current = null;
        }
        currentInputTurnIdRef.current = null;
        currentOutputTurnIdRef.current = null;
        audioClient.setAssistantOutputting(false);
        const finishTurn = () => {
          if (voiceActiveRef.current) {
            // echo tail guard before re-arming listening state
            suppressUserSpeechUntilRef.current = Math.max(
              suppressUserSpeechUntilRef.current,
              Date.now() + 800
            );
            setPhase('listening');
          }
          resumeMusicIfPausedForVoice();
        };
        if (!audioClient.isPlayingOutput()) {
          finishTurn();
        } else {
          const checkDone = setInterval(() => {
            if (!voiceActiveRef.current) {
              clearInterval(checkDone);
              return;
            }
            if (!audioClient.isPlayingOutput()) {
              clearInterval(checkDone);
              finishTurn();
            }
          }, 120);
        }
        return;
      }

      if (msg.type === 'live_error') {
        setEmotion('concerned');
        setEmotionReason(isZh ? '语音通道波动，随时重连' : 'Voice channel hiccup');
      }
    };

    ws.onerror = () => {
      if (!liveFailed && voiceActiveRef.current) {
        liveFailed = true;
        startSpeechRecognitionFallback();
      }
    };

    ws.onclose = () => {
      // Keep always-on voice active by auto-reconnecting seamlessly if session wasn't explicitly stopped
      if (voiceActiveRef.current && !liveFailed) {
        if (listeningModeRef.current === 'always-listening') {
          setPhase('connecting');
          reconnectTimerRef.current = setTimeout(() => {
            if (voiceActiveRef.current) {
              void startLiveVoiceSession();
            }
          }, 1200);
        } else {
          setPhase('idle');
          setVoiceActive(false);
        }
      }
    };
  }, [
    appendEntry,
    getPageContext,
    isZh,
    lang,
    pauseMusicForVoice,
    resumeMusicIfPausedForVoice,
    startSpeechRecognitionFallback,
    stopAllOutputImmediately,
    stopVoiceSession,
  ]);

  // Sample real-time input/output audio energy for HUD waveform bars
  useEffect(() => {
    if (!voiceActive && !hudOpen) return;
    const id = setInterval(() => {
      const e = audioClientRef.current?.getEnergies() || { input: 0, output: 0 };
      setEnergySnapshot(e);
    }, 50);
    return () => clearInterval(id);
  }, [voiceActive, hudOpen]);

  // Send text prompt (works in Live WS mode OR Companion HTTP mode; interrupts audio immediately!)
  // 伴侣主动说话：面板开着就语音说，关着就冒气泡
  const showCompanionLine = useCallback((phrase: string) => {
    appendEntry('assistant', phrase, { emotion: 'happy' });
    // 语音会话进行中绝不主动出声：避免麦克风把伴侣自己的话当成用户输入（自问自答）
    if (hudOpenRef.current && !voiceActiveRef.current) {
      void speakFallbackReply(phrase, 'happy');
    } else {
      setCheerBubble(phrase);
      setCheerSpeaking(true);
      window.setTimeout(() => setCheerSpeaking(false), 3600);
      window.setTimeout(() => setCheerBubble(null), 14000);
    }
  }, [appendEntry, speakFallbackReply]);

  // ── 夫妻互叫 + 互动分享：接收对方传来的叫人/书/歌/页面/留言 ──────────────
  const [pendingShare, setPendingShare] = useState<PartnerDelivery | null>(null);
  const pendingShareRef = useRef<PartnerDelivery | null>(null);
  pendingShareRef.current = pendingShare;
  const seenDeliveryIdsRef = useRef<Set<string>>(new Set());
  const partnerShareTimerRef = useRef(0);
  // 全局伙伴通知：悬浮球隐藏时（庭院主页/阅读器）也要弹出来，不绑在悬浮页上
  const [partnerNotice, setPartnerNotice] = useState<string | null>(null);
  const partnerNoticeTimerRef = useRef(0);
  const showPartnerNotice = useCallback((text: string, ms = 14000) => {
    setPartnerNotice(text);
    window.clearTimeout(partnerNoticeTimerRef.current);
    partnerNoticeTimerRef.current = window.setTimeout(() => setPartnerNotice(null), ms);
  }, []);

  // 夫妻聊天会话：邀请→同意→双方直接在聊天框里聊→任一方点结束
  const [coupleChatActive, setCoupleChatActive] = useState(false);
  const coupleChatActiveRef = useRef(false);
  coupleChatActiveRef.current = coupleChatActive;

  const sendPartnerKind = useCallback(
    (kind: PartnerDelivery['kind'], text?: string) => {
      const mn = (props.memberNumber || '').trim();
      if (mn !== '00001' && mn !== '00002') return;
      fetch(apiUrl('/api/partner/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberNumber: mn, kind, text }),
      }).catch(() => {});
    },
    [props.memberNumber]
  );

  const endCoupleChat = useCallback(
    (notifyPartner: boolean) => {
      if (!coupleChatActiveRef.current) return;
      setCoupleChatActive(false);
      if (notifyPartner) sendPartnerKind('chat-end');
      appendEntry('assistant', isZh ? '聊天结束啦，想聊的时候再叫我帮你邀请。' : 'Chat ended. Ask me anytime to invite again.', { emotion: 'calm' });
    },
    [appendEntry, isZh, sendPartnerKind]
  );
  const endCoupleChatRef = useRef(endCoupleChat);
  endCoupleChatRef.current = endCoupleChat;

  // 通知角标：主页中间 AI 上亮红点（HomeBottomNav 监听）
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('one-partner-notice-badge', { detail: { active: Boolean(partnerNotice || pendingShare) } })
    );
  }, [partnerNotice, pendingShare]);

  const announcePartnerLine = useCallback(
    (phrase: string) => {
      appendEntry('assistant', phrase, { emotion: 'happy' });
      showPartnerNotice(phrase);
      setCheerBubble(phrase);
      setCheerSpeaking(true);
      window.setTimeout(() => setCheerSpeaking(false), 3600);
      window.setTimeout(() => setCheerBubble((cur) => (cur === phrase ? null : cur)), 14000);
      // 语音会话进行中不出声（避免自问自答），只冒气泡+进记录
      if (!voiceActiveRef.current) void speakFallbackReply(phrase, 'happy');
    },
    [appendEntry, showPartnerNotice, speakFallbackReply]
  );

  const notifyShareResult = useCallback(
    (d: PartnerDelivery, accepted: boolean) => {
      const mn = (props.memberNumber || '').trim();
      if (mn !== '00001' && mn !== '00002') return;
      fetch(apiUrl('/api/partner/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberNumber: mn, kind: 'share-result', accepted, bookTitle: d.bookTitle, songTitle: d.songTitle }),
      }).catch(() => {});
    },
    [props.memberNumber]
  );

  const acceptPartnerShare = useCallback(() => {
    const d = pendingShareRef.current;
    if (!d) return;
    setPendingShare(null);
    window.clearTimeout(partnerShareTimerRef.current);
    setPartnerNotice(null);
    setCheerBubble(null);
    const senderLabel = d.from === '00001' ? '老公' : '老婆';
    if (d.kind === 'chat-invite') {
      sendPartnerKind('chat-accept');
      setCoupleChatActive(true);
      setHudOpen(true);
      announcePartnerLine(isZh ? `好，聊天开始啦，你直接跟${senderLabel}聊吧，我在旁边看着。` : 'Chat started — talk directly, I will be right here.');
      return;
    }
    if (d.kind === 'book') {
      dispatchAgentClientActions([
        d.bookId ? { type: 'open_book_by_id', bookId: d.bookId } : { type: 'open_book', query: d.bookTitle || '' },
      ]);
      announcePartnerLine(isZh ? '好，已经帮你打开啦。' : 'Okay, opening it for you.');
    } else if (d.kind === 'song') {
      dispatchAgentClientActions([
        { type: 'play_music', query: `${d.songTitle || ''} ${d.songArtist || ''}`.trim(), crawl: true },
      ]);
      announcePartnerLine(isZh ? '好，已经帮你放起来啦。' : 'Okay, playing it for you.');
    } else if (d.kind === 'page') {
      dispatchAgentClientActions([{ type: 'navigate_tab', tab: d.tab || 'globe' }]);
      announcePartnerLine(isZh ? '好，已经帮你打开啦。' : 'Okay, opening it for you.');
    } else if (d.kind === 'message') {
      announcePartnerLine(isZh ? `${senderLabel}说：${d.text || ''}` : `${senderLabel} says: ${d.text || ''}`);
    }
    notifyShareResult(d, true);
  }, [announcePartnerLine, isZh, notifyShareResult, sendPartnerKind]);
  const acceptPartnerShareRef = useRef(acceptPartnerShare);
  acceptPartnerShareRef.current = acceptPartnerShare;

  const declinePartnerShare = useCallback(() => {
    const d = pendingShareRef.current;
    if (!d) return;
    setPendingShare(null);
    window.clearTimeout(partnerShareTimerRef.current);
    setPartnerNotice(null);
    setCheerBubble(null);
    announcePartnerLine(isZh ? '好，那就不打扰啦。' : 'Okay, no problem.');
    if (d.kind === 'chat-invite') sendPartnerKind('chat-decline');
    else notifyShareResult(d, false);
  }, [announcePartnerLine, isZh, notifyShareResult, sendPartnerKind]);
  const declinePartnerShareRef = useRef(declinePartnerShare);
  declinePartnerShareRef.current = declinePartnerShare;

  const handlePartnerDelivery = useCallback(
    (d: PartnerDelivery) => {
      if (!d?.id || seenDeliveryIdsRef.current.has(d.id)) return;
      seenDeliveryIdsRef.current.add(d.id);
      try { navigator.vibrate?.([120, 60, 120]); } catch {}
      // 轻响提醒：两声柔和的提示音（浏览器没解锁音频时静默跳过）
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.07, ctx.currentTime + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
          gain.connect(ctx.destination);
          [880, 1174.66].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = freq;
            osc.connect(gain);
            osc.start(ctx.currentTime + i * 0.14);
            osc.stop(ctx.currentTime + i * 0.14 + 0.28);
          });
          window.setTimeout(() => void ctx.close().catch(() => {}), 800);
        }
      } catch {}
      const senderLabel = d.from === '00001' ? '老公' : '老婆';
      if (d.kind === 'call') {
        announcePartnerLine(d.text || (isZh ? `你${senderLabel}在找你` : `Your ${d.from === '00001' ? 'husband' : 'wife'} is looking for you`));
        return;
      }
      if (d.kind === 'share-result') {
        announcePartnerLine(
          d.accepted
            ? isZh
              ? `${senderLabel}接受啦，正在打开。`
              : `${senderLabel} accepted it.`
            : isZh
              ? `${senderLabel}说先不用啦，没关系。`
              : `${senderLabel} said not now, no worries.`
        );
        return;
      }
      if (d.kind === 'chat-accept') {
        setCoupleChatActive(true);
        setHudOpen(true);
        announcePartnerLine(isZh ? `${senderLabel}同意啦，聊天开始，你们直接聊吧。` : `${senderLabel} accepted — chat started.`);
        return;
      }
      if (d.kind === 'chat-decline') {
        announcePartnerLine(isZh ? `${senderLabel}说现在不方便，先不聊啦，没关系。` : `${senderLabel} is busy right now, no worries.`);
        return;
      }
      if (d.kind === 'chat-msg') {
        if (d.text) appendEntry('partner', d.text);
        return;
      }
      if (d.kind === 'chat-end') {
        endCoupleChatRef.current(false);
        return;
      }
      if (d.kind === 'voice-offer' || d.kind === 'voice-answer' || d.kind === 'voice-end') {
        // 语音通话已改走全局通话引擎（任何页面原地接/不接），不再经传话通道播报
        return;
      }
      // 分享类：出声询问是否接受
      const question = isZh
        ? d.kind === 'chat-invite'
          ? `你${senderLabel}想跟你聊天，你想聊吗？`
          : d.kind === 'book'
            ? `你${senderLabel}给你分享了一本书《${d.bookTitle || '一本书'}》，你要不要接受？`
            : d.kind === 'song'
              ? `你${senderLabel}给你分享了一首歌《${d.songTitle || '一首歌'}》，你要不要接受？`
              : d.kind === 'page'
                ? `你${senderLabel}给你分享了一个页面，你要不要接受？`
                : `你${senderLabel}给你留了一句话，要听吗？`
        : d.kind === 'chat-invite'
          ? `Your ${d.from === '00001' ? 'husband' : 'wife'} wants to chat with you. Join?`
          : `Your ${d.from === '00001' ? 'husband' : 'wife'} shared something with you. Accept?`;
      setPendingShare(d);
      appendEntry('assistant', question, { emotion: 'happy' });
      showPartnerNotice(question, 120000);
      setCheerBubble(question);
      setCheerSpeaking(true);
      window.setTimeout(() => setCheerSpeaking(false), 3600);
      window.clearTimeout(partnerShareTimerRef.current);
      partnerShareTimerRef.current = window.setTimeout(() => {
        setPendingShare(null);
        setPartnerNotice(null);
        setCheerBubble(null);
      }, 120000);
      if (voiceActiveRef.current && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        // 语音会话中：让实时模型出声问，用户回答后调 respond_to_partner_share
        try {
          wsRef.current.send(
            JSON.stringify({
              type: 'text',
              text: `（系统提示：${senderLabel}刚分享了东西给你，请你出声问用户：「${question}」用户说接受就调用 respond_to_partner_share 工具 accept=true，说拒绝就 accept=false，不要自己编造。）`,
            })
          );
        } catch {}
      } else {
        void speakFallbackReply(question, 'happy');
      }
    },
    [announcePartnerLine, appendEntry, isZh, showPartnerNotice, speakFallbackReply]
  );
  const handlePartnerDeliveryRef = useRef(handlePartnerDelivery);
  handlePartnerDeliveryRef.current = handlePartnerDelivery;

  // 轮询待送达消息 + 接收 App 上报响应带回的消息
  useEffect(() => {
    const mn = (props.memberNumber || '').trim();
    if (mn !== '00001' && mn !== '00002') return;
    let stopped = false;
    const pull = async () => {
      try {
        const res = await fetch(apiUrl(`/api/partner/pending?memberNumber=${mn}`));
        const data = await res.json();
        if (stopped) return;
        const deliveries = Array.isArray(data?.deliveries) ? data.deliveries : [];
        for (const d of deliveries) {
          handlePartnerDeliveryRef.current(d as PartnerDelivery);
          // 聊天/语音类同步给 AI 中心的夫妻聊天面板（它自己按 id 去重）
          const k = (d as PartnerDelivery)?.kind;
          if (typeof k === 'string' && (k.startsWith('chat-') || k.startsWith('voice-'))) {
            window.dispatchEvent(new CustomEvent('one-partner-delivery', { detail: d }));
          }
        }
      } catch {}
    };
    void pull();
    // 夫妻聊天中/邀请待确认时加快轮询，消息才跟得上
    let timer = 0;
    const loop = () => {
      timer = window.setTimeout(() => {
        void pull();
        loop();
      }, coupleChatActiveRef.current || pendingShareRef.current ? 2500 : 8000);
    };
    loop();
    const onEvent = (e: Event) => handlePartnerDeliveryRef.current((e as CustomEvent).detail as PartnerDelivery);
    window.addEventListener('one-partner-delivery', onEvent as EventListener);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('one-partner-delivery', onEvent as EventListener);
    };
  }, [props.memberNumber]);

  // 作息切换时打招呼（吃饭/睡觉/放松）
  useEffect(() => {
    if (!companionEdition) return;
    const prev = prevActivityRef.current;
    prevActivityRef.current = companionLife.activity;
    if (prev === companionLife.activity) return;
    const phrase = getActivityPhrase(companionEdition.id, companionLife.activity, isZh);
    if (phrase) showCompanionLine(phrase);
  }, [companionEdition, companionLife.activity, isZh, showCompanionLine]);

  // 唤醒伴侣：喊名字 / 点它 / 点悬浮入口 → 顺着绳子爬回来并打开聊天
  const wakeCompanion = useCallback(() => {
    if (roamPhaseRef.current === 'in') return;
    setRoamPhase('sliding-up');
    window.setTimeout(() => {
      setRoamPhase('in');
      handleLauncherClick();
      if (companionEdition) {
        const greet = isZh
          ? `${companionEdition.name}回来啦！想我了没？`
          : `${companionEdition.nameEn} is back! Miss me?`;
        showCompanionLine(greet);
      }
    }, 1100);
  }, [companionEdition, isZh, showCompanionLine]);
  const wakeCompanionRef = useRef(wakeCompanion);
  wakeCompanionRef.current = wakeCompanion;

  // 3D 庭院内已由真 3D 人物伴侣自主沿小路与石桥散步；非庭院页面保持停留在悬浮头像框内不遮挡阅读与对话
  useEffect(() => {
    if (!companionEdition) return;
    if (roamPhaseRef.current !== 'in') {
      setRoamPhase('in');
    }
  }, [companionEdition, isGardenHome, hudOpen, companionLife.activity]);

  // 定制伴侣：学习时定时逗对方开心（面板开着就说话，关着就冒气泡）
  useEffect(() => {
    if (!companionEdition) return;
    let timer = 0;
    let bubbleTimer = 0;
    let speakTimer = 0;
    const schedule = (first: boolean) => {
      const delay = first
        ? (5 + Math.random() * 4) * 60 * 1000
        : (10 + Math.random() * 8) * 60 * 1000;
      timer = window.setTimeout(fire, delay);
    };
    const fire = () => {
      const pool = isZh ? companionEdition.cheerPhrasesZh : companionEdition.cheerPhrasesEn;
      if (pool.length > 0) {
        const phrase = pool[cheerIdxRef.current % pool.length];
        cheerIdxRef.current += 1;
        showCompanionLine(phrase);
      }
      schedule(false);
    };
    schedule(true);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(bubbleTimer);
      window.clearTimeout(speakTimer);
    };
  }, [companionEdition, isZh, showCompanionLine]);

  const handleSendText = useCallback(
    async (overrideText?: string) => {
      const raw = (overrideText ?? textInput).trim();
      if (!raw) return;
      if (!overrideText) setTextInput('');

      // 夫妻分享待确认时，打字回答「接受/不要」直接生效，不走模型
      if (pendingShareRef.current) {
        if (/^(接受|好|要|打开|听|嗯|行|可以|好的|打开吧|想聊|聊)/.test(raw)) {
          appendEntry('user', raw);
          acceptPartnerShareRef.current();
          return;
        }
        if (/^(拒绝|不要|不用|算了|不)/.test(raw)) {
          appendEntry('user', raw);
          declinePartnerShareRef.current();
          return;
        }
      }

      // 夫妻聊天中：打的字直接发给对方，不走 AI；说「结束/不聊了」就结束
      if (coupleChatActiveRef.current) {
        appendEntry('user', raw);
        if (/^(结束|结束聊天|不聊了|先不聊了|拜拜|再见)$/.test(raw)) {
          endCoupleChatRef.current(true);
          return;
        }
        sendPartnerKind('chat-msg', raw);
        return;
      }

      // Interrupt any active speech immediately when user submits a command
      stopAllOutputImmediately(true);

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && liveModeEngine === 'gemini-live') {
        appendEntry('user', raw);
        setPhase('thinking');
        ws.send(JSON.stringify({ type: 'text', text: raw }));
        return;
      }

      await runCompanionTurnApi(raw, voiceActiveRef.current || autoSpeakTextRef.current);
    },
    [appendEntry, liveModeEngine, runCompanionTurnApi, sendPartnerKind, stopAllOutputImmediately, textInput]
  );

  // Draggable launcher orb positioning
  const ORB_SIZE = 48;
  const clampLauncherPos = useCallback((x: number, y: number) => {
    if (typeof window === 'undefined') return { x: 16, y: 120 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minX = vw >= 768 ? 82 : 10;
    const maxX = Math.max(minX, vw - ORB_SIZE - 10);
    const minY = 66;
    const maxY = Math.max(minY, vh - ORB_SIZE - (vw < 768 ? 86 : 76));
    return {
      x: Math.min(Math.max(x, minX), maxX),
      y: Math.min(Math.max(y, minY), maxY),
    };
  }, []);

  const [launcherPos, setLauncherPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 16, y: 120 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minX = vw >= 768 ? 82 : 10;
    const maxX = Math.max(minX, vw - ORB_SIZE - 10);
    const minY = 66;
    const maxY = Math.max(minY, vh - ORB_SIZE - (vw < 768 ? 92 : 82));
    // 悬浮 AI 固定坐在每日学习成绩牌上方（屏幕底部中央），不再拖动
    const defaultPos = {
      x: Math.max(minX, Math.round((vw - ORB_SIZE) / 2)),
      y: Math.max(minY, vh - ORB_SIZE - (vw < 768 ? 108 : 96)),
    };
    return defaultPos;
    return defaultPos;
  });

  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef({
    active: false,
    pointerId: null as number | null,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });
  const suppressClickRef = useRef(false);
  const [fabHintVisible, setFabHintVisible] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem('eo_fab_hint_seen_v1')) return;
      sessionStorage.setItem('eo_fab_hint_seen_v1', '1');
    } catch {
      // ignore storage errors
    }
    setFabHintVisible(true);
    const timer = window.setTimeout(() => setFabHintVisible(false), 2600);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onResize = () => setLauncherPos((p) => clampLauncherPos(p.x, p.y));
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    vv?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      vv?.removeEventListener('resize', onResize);
    };
  }, [clampLauncherPos]);

  // Lightweight botanical SVG lantern emblem replaces redundant secondary WebGLRenderer
  // so mobile/tablet GPUs stay dedicated to the main 3D garden scene.

  const handleLauncherClick = () => {
    if (suppressClickRef.current) return;
    player?.unlockAudio();
    // AI 中心语音保活中：点悬浮伙伴回 AI 中心接回同一个会话，不另开新会话
    if (hubVoiceActive && !voiceActive) {
      props.onOpenAIHub?.();
      return;
    }
    if (!voiceActive) {
      setHudOpen(true);
      void startLiveVoiceSession();
    } else {
      stopVoiceSession();
    }
  };

  const handleOrbPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    // 悬浮 AI 可拖动到任意位置（语言中心/图书馆等页面不占位置），点按仍打开聊天
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: launcherPos.x,
      origY: launcherPos.y,
      moved: false,
    };
    suppressClickRef.current = false;
  };

  const handleOrbPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const ds = dragStateRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    const dx = e.clientX - ds.startX;
    const dy = e.clientY - ds.startY;
    if (!ds.moved && Math.hypot(dx, dy) > 5) {
      ds.moved = true;
      setIsDragging(true);
    }
    if (ds.moved) {
      setLauncherPos(clampLauncherPos(ds.origX + dx, ds.origY + dy));
    }
  };

  const finishOrbDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const ds = dragStateRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    const wasMoved = ds.moved;
    ds.active = false;
    ds.pointerId = null;
    ds.moved = false;
    setIsDragging(false);
    if (wasMoved) {
      suppressClickRef.current = true;
      const finalPos = clampLauncherPos(
        ds.origX + (e.clientX - ds.startX),
        ds.origY + (e.clientY - ds.startY)
      );
      setLauncherPos(finalPos);
      try {
        localStorage.setItem(POS_KEY, JSON.stringify(finalPos));
      } catch {}
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  if (!showLauncher && !canRunAudioSession && !hudOpen && !voiceActive) return null;

  const emotionInfo = EMOTION_META[emotion] || EMOTION_META.calm;
  // 002 粉色范围定版：只有庭院主页是粉色，点进功能页后恢复原来的颜色；
  // 粉色跟账号走（妻子 002），不跟伴侣形象走
  const isPinkTheme = props.memberNumber === '00002' && isGardenHome;
  // Home screen always uses deep frosted glass matching Navbar & HomeBottomNav (rose-pink for 00002, obsidian-sapphire otherwise)
  const isDarkSurface = isGardenHome ? true : theme === 'dark';
  const launcherShellClass = isPinkTheme
    ? isGardenHome || isDarkSurface
      ? voiceActive || phase === 'thinking'
        ? 'border-pink-300/65 bg-[#46112d]/86 text-pink-50 shadow-[0_14px_38px_rgba(190,24,93,0.48),inset_0_1px_0_rgba(255,228,240,0.28)]'
        : 'border-pink-300/40 bg-[#46112d]/76 text-pink-50 shadow-[0_14px_36px_rgba(157,23,77,0.42),inset_0_1px_0_rgba(255,228,240,0.2)] hover:border-pink-200/65'
      : 'border-pink-300/75 bg-pink-50/92 text-rose-950 shadow-[0_10px_28px_rgba(244,114,182,0.22)] hover:border-pink-400'
    : isGardenHome
      ? voiceActive || phase === 'thinking'
        ? 'border-slate-300/55 bg-[#14110c]/82 text-[#f5f3ee] shadow-[0_14px_38px_rgba(20,17,12,0.62),inset_0_1px_0_rgba(255,255,255,0.22)]'
        : 'border-slate-300/26 bg-[#14110c]/74 text-[#f5f3ee] shadow-[0_14px_36px_rgba(20,17,12,0.56),inset_0_1px_0_rgba(255,255,255,0.16)] hover:border-slate-300/48'
      : isDarkSurface
        ? voiceActive || phase === 'thinking'
          ? 'border-slate-300/50 bg-[#1c1913]/90 text-[#f5f3ee] shadow-[0_14px_34px_rgba(20,17,12,0.58)]'
          : 'border-slate-300/22 bg-[#1c1913]/86 text-[#f5f3ee] shadow-[0_10px_28px_rgba(20,17,12,0.48)] hover:border-slate-300/42'
        : voiceActive || phase === 'thinking'
          ? 'border-slate-500/45 bg-white/92 text-[#211d17] shadow-[0_12px_30px_rgba(110,90,55,0.20)]'
          : 'border-slate-900/14 bg-white/88 text-[#211d17] shadow-[0_8px_24px_rgba(110,90,55,0.12)] hover:border-slate-500/35';
  const musicCtrlBtnClass = isPinkTheme
    ? isDarkSurface
      ? 'bg-pink-300/[0.16] text-pink-50 hover:bg-pink-300/[0.28]'
      : 'bg-pink-500/[0.10] text-rose-900 hover:bg-pink-500/[0.18]'
    : isDarkSurface
      ? 'bg-slate-300/[0.12] text-[#f5f3ee] hover:bg-slate-300/[0.22]'
      : 'bg-slate-900/[0.06] text-[#211d17] hover:bg-slate-900/[0.12]';
  const activeBorderClass = launcherShellClass;

  const phaseLabel = (() => {
    // 干活时显示具体动作（真实工具执行驱动），不一直挂着聆听；权限错误优先
    if (phase !== 'error' && liveActionLabel) return liveActionLabel;
    if (phase !== 'error' && isResearching) return isZh ? '正在查资料…' : 'Researching…';
    switch (phase) {
      case 'connecting':
        return isZh ? '正在连接' : 'Connecting';
      case 'listening':
        return isZh ? '全双工聆听中' : 'Duplex Listening';
      case 'thinking':
        return isZh ? '思考执行中' : 'Thinking';
      case 'speaking':
        return isZh ? '柔声回应中 · 开口我立刻停下' : 'Speaking · Speak to pause me';
      case 'error':
        return isZh ? '需麦克风权限' : 'Mic Needed';
      default:
        return isZh ? emotionInfo.zh : emotionInfo.en;
    }
  })();

  const activePillLabel = (() => {
    if (!voiceActive && phase !== 'error') {
      return showUnifiedMusicControls && currentTrack?.title ? currentTrack.title : 'One.';
    }
    return `One. · ${phaseLabel}`;
  })();

  const activeLevel = Math.max(energySnapshot.input, energySnapshot.output);
  const trackTitle = currentTrack?.title || (isZh ? '正在播放' : 'Now Playing');
  const trackArtist = currentTrack?.artist || 'ONE Music';
  const trackCover = currentTrack?.coverUrl || DEFAULT_MUSIC_COVER;
  const trackSource = currentTrack?.source || currentTrack?.playback.provider || 'YouTube / Bilibili';
  const displayCornerLeft =
    showUnifiedMusicControls && typeof window !== 'undefined'
      ? Math.min(launcherPos.x, Math.max(10, window.innerWidth - 260))
      : launcherPos.x;

  const renderMusicPopover = () =>
    showUnifiedMusicControls && musicPopoverOpen ? (
      <div className="i2-glass-strong mb-3 w-[min(88vw,288px)] rounded-2xl p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{trackTitle}</div>
            <div className="truncate text-xs text-slate-500 dark:text-slate-400">
              {trackArtist} · {trackSource}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMusicPopoverOpen(false)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            aria-label={isZh ? '关闭音乐卡片' : 'Close music card'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {liveEmbedSrc && showMiniVideo && (
          <div
            ref={popoverStageAnchorRef}
            className="mt-2.5 aspect-video w-full overflow-hidden rounded-xl bg-slate-950"
          />
        )}

        <div className="mt-3 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                explicitStopMusicRef.current = false;
                pausedMusicForVoiceRef.current = false;
                player?.playPrevious();
              }}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
              title={isZh ? '上一首' : 'Previous'}
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                explicitStopMusicRef.current = false;
                pausedMusicForVoiceRef.current = false;
                player?.unlockAudio();
                void player?.resumeAudioContext();
                player?.togglePlay();
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900 text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900"
              title={isMusicPlaying ? (isZh ? '暂停' : 'Pause') : (isZh ? '播放' : 'Play')}
            >
              {isMusicPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => {
                explicitStopMusicRef.current = false;
                pausedMusicForVoiceRef.current = false;
                player?.playNext();
              }}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
              title={isZh ? '下一首' : 'Next'}
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>
          <div className="flex items-center gap-1">
            {liveEmbedSrc && (
              <button
                type="button"
                onClick={() => setShowMiniVideo((v) => !v)}
                className={`flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl transition ${
                  showMiniVideo
                    ? 'bg-slate-50 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10'
                }`}
                title={isZh ? '切换画面' : 'Toggle video'}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMusicPopoverOpen(false);
                props.onNavigateTab?.('venus');
              }}
              className="flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-500/15 whitespace-nowrap"
            >
              <span>{isZh ? '打开音乐' : 'Open'}</span>
              <ExternalLink className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                explicitStopMusicRef.current = true;
                pausedMusicForVoiceRef.current = false;
                setMusicPopoverOpen(false);
                player?.stopAndHold();
              }}
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-rose-500 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/15"
              title={isZh ? '停止播放' : 'Stop'}
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <>
      {/* Persistent YouTube / Bilibili embed hosted cleanly across pages */}
      {canRunAudioSession && liveEmbedSrc && (
        <div
          style={
            stageRect
              ? {
                  position: 'fixed',
                  top: `${stageRect.top}px`,
                  left: `${stageRect.left}px`,
                  width: `${stageRect.width}px`,
                  height: `${stageRect.height}px`,
                  zIndex: isOnVenus ? 20 : 52,
                  pointerEvents: 'auto',
                }
              : {
                  position: 'fixed',
                  bottom: '8px',
                  left: '8px',
                  width: '2px',
                  height: '2px',
                  opacity: 0.01,
                  pointerEvents: 'none',
                  zIndex: 0,
                }
          }
          className={stageRect ? 'overflow-hidden rounded-2xl bg-slate-950' : 'overflow-hidden'}
        >
          <iframe
            ref={embedIframeRef}
            key={currentTrack?.id || liveEmbedSrc}
            title={trackTitle}
            src={liveEmbedSrc}
            onLoad={() => {
              if (!liveEmbedSrc || !liveEmbedSrc.includes('youtube')) return;
              const bindYtApi = () => {
                try {
                  const win = embedIframeRef.current?.contentWindow;
                  if (!win) return;
                  win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
                  win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }), '*');
                  win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }), '*');
                  sendYouTubeCmd(isMusicPlayingRef.current ? 'playVideo' : 'pauseVideo');
                } catch {}
              };
              bindYtApi();
              setTimeout(bindYtApi, 500);
            }}
            className="h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
            allowFullScreen
            referrerPolicy={liveEmbedSrc.includes('bilibili') ? 'no-referrer' : 'strict-origin-when-cross-origin'}
          />
        </div>
      )}

          {companionEdition && roamPhase !== 'in' && (
            <div className="pointer-events-none fixed inset-0 z-40">
              <style>{`
                @keyframes eo-rope-down-kf {
                  0% { transform: translateY(0) rotate(0deg); }
                  30% { transform: translateY(calc(var(--eo-drop) * 0.4)) rotate(4deg); }
                  60% { transform: translateY(calc(var(--eo-drop) * 0.75)) rotate(-3deg); }
                  100% { transform: translateY(var(--eo-drop)) rotate(0deg); }
                }
                @keyframes eo-rope-up-kf {
                  0% { transform: translateY(var(--eo-drop)) rotate(0deg); }
                  100% { transform: translateY(0) rotate(0deg); }
                }
                @keyframes eo-roam-walk-kf {
                  0%, 100% { transform: translateX(2vw) translateY(0) scaleX(1); }
                  24% { transform: translateX(34vw) translateY(-4px) scaleX(1); }
                  28% { transform: translateX(36vw) translateY(0) scaleX(-1); }
                  52% { transform: translateX(68vw) translateY(-4px) scaleX(-1); }
                  56% { transform: translateX(70vw) translateY(0) scaleX(1); }
                  80% { transform: translateX(36vw) translateY(-4px) scaleX(1); }
                  84% { transform: translateX(34vw) translateY(0) scaleX(-1); }
                }
                .eo-rope-down { animation: eo-rope-down-kf 1.5s ease-in forwards; }
                .eo-rope-up { animation: eo-rope-up-kf 1.1s ease-out forwards; }
                .eo-roam-walk { animation: eo-roam-walk-kf 24s ease-in-out infinite; }
                @media (prefers-reduced-motion: reduce) {
                  .eo-rope-down, .eo-rope-up, .eo-roam-walk { animation-duration: 0.01s; }
                }
              `}</style>
              {roamPhase === 'roaming' ? (
                <button
                  type="button"
                  onClick={() => wakeCompanionRef.current()}
                  aria-label={isZh ? `喊${companionEdition.name}回来` : `Call ${companionEdition.nameEn} back`}
                  className="eo-roam-walk pointer-events-auto absolute bottom-[96px] left-0 cursor-pointer"
                >
                  <CompanionAvatar edition={companionEdition} size={66} phase="idle" srcOverride={effectiveAvatarSrc} outfitKey={effectiveOutfitKey} activity={effectiveActivity} walking frameless behavior={companionBehavior === 'normal' ? 'walking' : companionBehavior} />
                </button>
              ) : (
                <div
                  className="absolute"
                  style={{
                    left: `${displayCornerLeft}px`,
                    top: `${launcherPos.y}px`,
                    ['--eo-drop' as string]: `${Math.max(120, (typeof window !== 'undefined' ? window.innerHeight : 800) - launcherPos.y - 190)}px`,
                  }}
                >
                  <div className={roamPhase === 'sliding-down' ? 'eo-rope-down relative' : 'eo-rope-up relative'}>
                    <span
                      aria-hidden="true"
                      className="absolute bottom-full left-1/2 w-px -translate-x-1/2 bg-white/45"
                      style={{ height: 'calc(var(--eo-drop) + 80px)' }}
                    />
                    <button
                      type="button"
                      onClick={() => wakeCompanionRef.current()}
                      aria-label={isZh ? `喊${companionEdition.name}回来` : `Call ${companionEdition.nameEn} back`}
                      className="pointer-events-auto block cursor-pointer"
                    >
                      <CompanionAvatar edition={companionEdition} size={66} phase="idle" srcOverride={effectiveAvatarSrc} outfitKey={effectiveOutfitKey} activity={effectiveActivity} walking frameless behavior={companionBehavior === 'normal' ? 'walking' : companionBehavior} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
      {/* Scene-Integrated Floating Sakura Lantern / Botanical Medallion AI Launcher */}
      {showLauncher && !readerOpen && !isGardenHome && (
        placement === 'center-bottom' ? (
          <div
            id="globe-ai-launcher"
            className="fixed bottom-[calc(5.1rem+env(safe-area-inset-bottom))] md:bottom-7 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center select-none"
          >
            {renderMusicPopover()}
            {hubVoiceActive && !voiceActive && (
              <div
                className="pointer-events-none mb-2 whitespace-nowrap rounded-full border border-white/20 bg-[#14110c]/78 px-3 py-1 text-[11px] font-medium text-[#f7f3ea] shadow-[var(--i2-shadow-md)] backdrop-blur-md"
                style={{ WebkitBackdropFilter: 'blur(12px)' }}
              >
                {isZh ? '语音进行中 · 点我回 AI 中心' : 'Voice on · tap to return'}
              </div>
            )}
            <div
              className={`inline-flex min-h-[46px] items-center gap-1.5 rounded-full border p-1 transition-[background-color,border-color] duration-300 ${activeBorderClass}`}
            >
              <button
                type="button"
                onClick={handleLauncherClick}
                aria-label="One."
                aria-pressed={voiceActive}
                title={activePillLabel}
                className="group relative inline-flex h-9 items-center gap-2 rounded-full pl-1 pr-3 transition-transform cursor-pointer hover:scale-[1.02] active:scale-[0.96]"
              >
                <GardenSpiritEmblem
                  size={32}
                  isGardenHome={isGardenHome}
                  isGardenDay={isGardenDay}
                  isDarkSurface={isDarkSurface}
                  voiceActive={voiceActive}
                  phase={phase}
                  energy={activeLevel}
                />
              </button>
              {showUnifiedMusicControls && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      explicitStopMusicRef.current = false;
                      pausedMusicForVoiceRef.current = false;
                      player?.unlockAudio();
                      void player?.resumeAudioContext();
                      player?.togglePlay();
                    }}
                    title={isMusicPlaying ? (isZh ? '暂停音乐' : 'Pause') : (isZh ? '播放音乐' : 'Play')}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${musicCtrlBtnClass}`}
                  >
                    {isMusicPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      explicitStopMusicRef.current = false;
                      pausedMusicForVoiceRef.current = false;
                      player?.playNext();
                    }}
                    title={isZh ? '换下一首' : 'Next song'}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${musicCtrlBtnClass}`}
                  >
                    <SkipForward className="h-3.5 w-3.5 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMusicPopoverOpen((o) => !o)}
                    title={isZh ? '音乐详情' : 'Music details'}
                    className="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-black/15 dark:border-white/15 bg-slate-900 cursor-pointer hover:scale-105 transition"
                  >
                    {trackCover ? (
                      <img
                        src={trackCover}
                        alt=""
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (!e.currentTarget.dataset.fallback) {
                            e.currentTarget.dataset.fallback = '1';
                            e.currentTarget.src = DEFAULT_MUSIC_COVER;
                          }
                        }}
                        className={`h-full w-full object-cover ${isMusicPlaying ? 'animate-[spin_10s_linear_infinite]' : ''}`}
                      />
                    ) : (
                      <Disc3 className={`h-4 w-4 text-amber-300 ${isMusicPlaying ? 'animate-spin' : ''}`} />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div
            id="globe-ai-launcher"
            style={{ left: `${displayCornerLeft}px`, top: `${launcherPos.y}px` }}
            className="fixed z-40 flex flex-col items-end select-none"
          >
            {renderMusicPopover()}
            {cheerBubble && companionEdition && !hudOpen && pendingShare && (
              <div
                className="mb-2 max-w-[260px] rounded-2xl rounded-br-sm border px-3 py-2.5 text-left text-[12.5px] font-medium leading-snug shadow-[var(--i2-shadow-md)] backdrop-blur-md"
                style={{
                  WebkitBackdropFilter: 'blur(12px)',
                  background: `linear-gradient(135deg, ${companionEdition.theme.from}E6, ${companionEdition.theme.to}E6)`,
                  borderColor: companionEdition.theme.ring,
                  color: companionEdition.theme.text,
                }}
              >
                <div>{cheerBubble}</div>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => acceptPartnerShareRef.current()}
                    className="rounded-full bg-white/85 px-3.5 py-1 text-[12px] font-semibold text-slate-900 shadow-sm transition hover:bg-white cursor-pointer"
                  >
                    {isZh ? '接受' : 'Accept'}
                  </button>
                  <button
                    type="button"
                    onClick={() => declinePartnerShareRef.current()}
                    className="rounded-full bg-black/15 px-3.5 py-1 text-[12px] font-semibold transition hover:bg-black/25 cursor-pointer"
                  >
                    {isZh ? '拒绝' : 'Decline'}
                  </button>
                </div>
              </div>
            )}
            {cheerBubble && companionEdition && !hudOpen && !pendingShare && (
              <button
                type="button"
                onClick={() => { setCheerBubble(null); handleLauncherClick(); }}
                className="mb-2 max-w-[240px] rounded-2xl rounded-br-sm border px-3 py-2 text-left text-[12px] font-medium leading-snug shadow-[var(--i2-shadow-md)] backdrop-blur-md transition hover:brightness-110 cursor-pointer"
                style={{
                  WebkitBackdropFilter: 'blur(12px)',
                  background: `linear-gradient(135deg, ${companionEdition.theme.from}E6, ${companionEdition.theme.to}E6)`,
                  borderColor: companionEdition.theme.ring,
                  color: companionEdition.theme.text,
                }}
              >
                {cheerBubble}
              </button>
            )}
            {fabHintVisible && !voiceActive && (
              <div
                className="pointer-events-none mb-2 whitespace-nowrap rounded-full border border-white/20 bg-[#14110c]/78 px-3 py-1 text-[11px] font-medium text-[#f7f3ea] shadow-[var(--i2-shadow-md)] backdrop-blur-md transition-opacity duration-300"
                style={{ WebkitBackdropFilter: 'blur(12px)' }}
              >
                {isZh ? '点击唤醒 ONE AI 语音' : 'Tap to wake ONE AI'}
              </div>
            )}
            {hubVoiceActive && !voiceActive && (
              <div
                className="pointer-events-none mb-2 whitespace-nowrap rounded-full border border-white/20 bg-[#14110c]/78 px-3 py-1 text-[11px] font-medium text-[#f7f3ea] shadow-[var(--i2-shadow-md)] backdrop-blur-md"
                style={{ WebkitBackdropFilter: 'blur(12px)' }}
              >
                {isZh ? '语音进行中 · 点我回 AI 中心' : 'Voice on · tap to return'}
              </div>
            )}
            <div
              className={`relative inline-flex items-center gap-1 rounded-full border p-1 transition-[background-color,border-color] duration-300 backdrop-blur-2xl ${activeBorderClass}`}
              style={{ WebkitBackdropFilter: 'blur(20px)' }}
            >
              <button
                type="button"
                onPointerDown={handleOrbPointerDown}
                onPointerMove={handleOrbPointerMove}
                onPointerUp={finishOrbDrag}
                onPointerCancel={finishOrbDrag}
                onClick={() => {
                  setFabHintVisible(false);
                  if (roamPhaseRef.current !== 'in') wakeCompanionRef.current();
                  else handleLauncherClick();
                }}
                style={{ touchAction: 'none' }}
                aria-label={isZh ? '唤醒 ONE AI 伴侣' : 'Wake ONE AI Companion'}
                aria-pressed={voiceActive}
                title={activePillLabel}
                className={`group relative flex h-14 w-14 items-center justify-center rounded-full ${
                  isDragging ? 'cursor-grabbing' : 'cursor-pointer'
                }`}
              >
                {companionEdition ? (
                  roamPhase === 'in' ? (
                    <CompanionAvatar edition={companionEdition} size={54} phase={cheerSpeaking ? 'speaking' : phase} srcOverride={effectiveAvatarSrc} outfitKey={effectiveOutfitKey} activity={effectiveActivity} behavior={companionBehavior} working={isResearching && phase !== 'speaking' && !cheerSpeaking} mouthLevelSource={() => Math.max(audioClientRef.current?.getEnergies().output ?? 0, getSteadyVoiceLevel())} visemeSource={visemeSourceRef.current} lipSyncSource={lipSyncSourceRef.current} prosodyEmotionSource={() => audioClientRef.current?.getDetectedUserProsody() ?? null} emotion={emotion} emotionIntensity={emotionIntensity} teethRig={HOLOGRAPHIC_3D_TEETH_RIG} />
                  ) : (
                    <span aria-hidden="true" className="relative flex h-10 w-10 items-center justify-center">
                      <span className="h-2 w-2 rounded-full" style={{ background: companionEdition.theme.from }} />
                      <span className="absolute left-1/2 top-full h-6 w-px -translate-x-1/2 bg-white/50" />
                    </span>
                  )
                ) : (
                  <GardenSpiritEmblem
                    size={34}
                    isGardenHome={isGardenHome}
                    isGardenDay={isGardenDay}
                    isDarkSurface={isDarkSurface}
                    voiceActive={voiceActive}
                    phase={phase}
                    energy={activeLevel}
                  />
                )}
              </button>
              {showUnifiedMusicControls && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      explicitStopMusicRef.current = false;
                      pausedMusicForVoiceRef.current = false;
                      player?.unlockAudio();
                      void player?.resumeAudioContext();
                      player?.togglePlay();
                    }}
                    title={isMusicPlaying ? (isZh ? '暂停音乐' : 'Pause') : (isZh ? '播放音乐' : 'Play')}
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition cursor-pointer ${musicCtrlBtnClass}`}
                  >
                    {isMusicPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      explicitStopMusicRef.current = false;
                      pausedMusicForVoiceRef.current = false;
                      player?.playNext();
                    }}
                    title={isZh ? '换下一首' : 'Next song'}
                    className={`flex h-9 w-9 items-center justify-center rounded-full transition cursor-pointer ${musicCtrlBtnClass}`}
                  >
                    <SkipForward className="h-3.5 w-3.5 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMusicPopoverOpen((o) => !o)}
                    title={trackTitle}
                    className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-black/15 dark:border-white/15 bg-slate-900 cursor-pointer hover:scale-105 transition"
                  >
                    {trackCover ? (
                      <img
                        src={trackCover}
                        alt=""
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (!e.currentTarget.dataset.fallback) {
                            e.currentTarget.dataset.fallback = '1';
                            e.currentTarget.src = DEFAULT_MUSIC_COVER;
                          }
                        }}
                        className={`h-full w-full object-cover ${isMusicPlaying ? 'animate-[spin_10s_linear_infinite]' : ''}`}
                      />
                    ) : (
                      <Disc3 className={`h-4 w-4 text-amber-300 ${isMusicPlaying ? 'animate-spin' : ''}`} />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        )
      )}

      {/* 全局伙伴通知：悬浮球隐藏时（庭院主页中间 AI 上方 / 阅读器）也弹出聊天框，不绑悬浮页 */}
      {companionEdition && !hudOpen && (isGardenHome || readerOpen || !showLauncher) && (pendingShare || partnerNotice) && (
        <div
          className="eo-partner-pop fixed left-1/2 z-[70] w-[min(88vw,340px)] max-w-[calc(100vw-24px)]"
          style={{ bottom: 'calc(5.4rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div
            className="rounded-3xl rounded-b-md border px-3.5 py-3 shadow-[var(--i2-shadow-lg)] backdrop-blur-md"
            style={{
              WebkitBackdropFilter: 'blur(12px)',
              background: `linear-gradient(135deg, ${companionEdition.theme.from}F2, ${companionEdition.theme.to}F2)`,
              borderColor: companionEdition.theme.ring,
              color: companionEdition.theme.text,
            }}
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0 overflow-hidden rounded-full bg-white/70">
                <CompanionAvatar edition={companionEdition} size={34} phase={cheerSpeaking ? 'speaking' : 'idle'} mouthLevelSource={() => Math.max(audioClientRef.current?.getEnergies().output ?? 0, getSteadyVoiceLevel())} visemeSource={visemeSourceRef.current} lipSyncSource={lipSyncSourceRef.current} emotion={emotion} emotionIntensity={emotionIntensity} />
              </span>
              <div className="min-w-0 flex-1 text-left text-[13px] font-medium leading-snug">
                {partnerNotice || cheerBubble}
              </div>
              {!pendingShare && (
                <button
                  type="button"
                  aria-label={isZh ? '关闭' : 'Close'}
                  onClick={() => setPartnerNotice(null)}
                  className="shrink-0 rounded-full bg-black/10 px-2 py-0.5 text-[11px] font-semibold transition hover:bg-black/20 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
            {pendingShare ? (
              <div className="mt-2.5 flex gap-2 pl-[44px]">
                <button
                  type="button"
                  onClick={() => acceptPartnerShareRef.current()}
                  className="rounded-full bg-white/90 px-4 py-1.5 text-[12.5px] font-semibold text-slate-900 shadow-sm transition hover:bg-white cursor-pointer"
                >
                  {isZh ? '接受' : 'Accept'}
                </button>
                <button
                  type="button"
                  onClick={() => declinePartnerShareRef.current()}
                  className="rounded-full bg-black/15 px-4 py-1.5 text-[12.5px] font-semibold transition hover:bg-black/25 cursor-pointer"
                >
                  {isZh ? '拒绝' : 'Decline'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPartnerNotice(null);
                  window.dispatchEvent(new CustomEvent('one-open-ai-chat'));
                }}
                className="mt-2 ml-[44px] rounded-full bg-white/85 px-3.5 py-1 text-[12px] font-semibold text-slate-900 shadow-sm transition hover:bg-white cursor-pointer"
              >
                {isZh ? '去看看' : 'Open'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expandable Floating Companion HUD — Rose-Pink Glass for 00002 / Obsidian-Sapphire Glass otherwise */}
      {(showLauncher || isGardenHome || fullscreenChat) && hudOpen && !(isGardenHome && companionEdition && !fullscreenChat) && (
        <section
          id="one-ai-hud"
          aria-label={`${aiName} Living AI Companion`}
          style={{ WebkitBackdropFilter: 'blur(24px)' }}
          className={`fixed z-[65] flex flex-col overflow-hidden rounded-[22px] border backdrop-blur-2xl transition-[background-color,border-color,color,box-shadow] duration-200 ${
            isPinkTheme
              ? isDarkSurface
                ? 'border-pink-300/40 bg-[#3a0f25]/88 text-pink-50 shadow-[0_22px_58px_rgba(157,23,77,0.56),inset_0_1px_0_rgba(255,224,238,0.22)]'
                : 'border-pink-300/75 bg-pink-50/94 text-rose-950 shadow-[0_18px_50px_rgba(244,114,182,0.25)]'
              : isDarkSurface
                ? 'border-slate-300/24 bg-[#14110c]/84 text-[#f5f3ee] shadow-[0_22px_58px_rgba(20,17,12,0.68),inset_0_1px_0_rgba(255,255,255,0.16)]'
                : 'border-[var(--i2-glass-border)] bg-[var(--i2-glass-bg-strong)] text-[var(--i2-text)] shadow-[var(--i2-shadow-lg)]'
          } ${
            fullscreenChat
              ? 'inset-0 h-[100dvh] w-full max-w-none max-h-none rounded-none border-0 md:px-[max(0px,calc((100vw-920px)/2))] xl:px-[max(0px,calc((100vw-1020px)/2))]'
              : `${
                  placement === 'center-bottom'
                    ? 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[4.5rem] left-1/2 -translate-x-1/2'
                    : isGardenHome
                      ? 'bottom-[calc(5.2rem+env(safe-area-inset-bottom))] md:bottom-20 right-3 md:right-6'
                      : 'bottom-[calc(1.25rem+env(safe-area-inset-bottom))] md:bottom-6 right-3 md:right-6'
                } w-[calc(100vw-1.5rem)] max-w-[368px] md:max-w-[430px] lg:max-w-[470px] max-h-[66dvh] md:max-h-[78dvh]`
          }`}
        >
          {/* 返回键统一用 App 左上角悬浮按钮，这里不再重复放 */}
          {/* Header with Unified ONE Glass Orb + Clean Status + Controls */}
          <div
            className={`flex ${fullscreenChat ? 'flex-col items-center gap-2 px-3.5 pt-6 pb-3' : 'items-center justify-between gap-2 px-3.5 py-2.5'} border-b ${isDarkSurface ? 'border-slate-300/16' : 'border-slate-900/10'}`}
            style={{ background: `linear-gradient(90deg, ${(companionEdition ?? resolveConsistentCompanionEdition(props.memberNumber, props.isBoss)).theme.from}33, ${(companionEdition ?? resolveConsistentCompanionEdition(props.memberNumber, props.isBoss)).theme.to}33)` }}
          >
            <div className={`flex ${fullscreenChat ? 'flex-col items-center gap-2' : 'items-center gap-2.5'} min-w-0`}>
              {companionEdition ? (
                fullscreenChat ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (voiceActiveRef.current) {
                          stopVoiceSession();
                        } else {
                          void startLiveVoiceSession();
                        }
                      }}
                      className="rounded-full cursor-pointer"
                      style={{
                        // 头像框静止定版（第 3 批）：去掉随电平呼吸缩放的光环，
                        // 框安静不动，动的是角色本身（眨眼/口型/头部小动作）
                        boxShadow: 'var(--i2-shadow-sm), inset 0 0 0 1px var(--i2-border)',
                      }}
                      aria-label={isZh ? (voiceActive ? '点我结束语音' : '点我开始说话') : (voiceActive ? 'Tap to end voice' : 'Tap to talk')}
                      title={isZh ? (voiceActive ? '点我结束语音' : '点我开始说话') : (voiceActive ? 'Tap to end voice' : 'Tap to talk')}
                    >
                      {/* 头像框静止定版（第 3 批）：去掉语音开启时 112→200 的尺寸跳变，固定尺寸 */}
                      <CompanionAvatar edition={companionEdition ?? resolveConsistentCompanionEdition(props.memberNumber, props.isBoss)} size={152} phase={cheerSpeaking ? 'speaking' : phase} activity={effectiveActivity} behavior={companionBehavior} working={isResearching && phase !== 'speaking' && !cheerSpeaking} mouthLevel={voiceActive ? energySnapshot.output : undefined} mouthLevelSource={() => Math.max(audioClientRef.current?.getEnergies().output ?? 0, getSteadyVoiceLevel())} visemeSource={visemeSourceRef.current} lipSyncSource={lipSyncSourceRef.current} inputLevelSource={() => audioClientRef.current?.getEnergies().input ?? 0} prosodyEmotionSource={() => audioClientRef.current?.getDetectedUserProsody() ?? null} emotion={emotion} emotionIntensity={emotionIntensity} teethRig={HOLOGRAPHIC_3D_TEETH_RIG} livePortrait />
                    </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (voiceActiveRef.current) {
                        stopVoiceSession();
                      } else {
                        void startLiveVoiceSession();
                      }
                    }}
                    className="cursor-pointer"
                    aria-label={isZh ? (voiceActive ? '点我结束语音' : '点我开始说话') : (voiceActive ? 'Tap to end voice' : 'Tap to talk')}
                    title={isZh ? (voiceActive ? '点我结束语音' : '点我开始说话') : (voiceActive ? 'Tap to end voice' : 'Tap to talk')}
                  >
                    <CompanionAvatar edition={companionEdition ?? resolveConsistentCompanionEdition(props.memberNumber, props.isBoss)} size={46} phase={cheerSpeaking ? 'speaking' : phase} activity={effectiveActivity} behavior={companionBehavior} working={isResearching && phase !== 'speaking' && !cheerSpeaking} mouthLevelSource={() => Math.max(audioClientRef.current?.getEnergies().output ?? 0, getSteadyVoiceLevel())} visemeSource={visemeSourceRef.current} lipSyncSource={lipSyncSourceRef.current} prosodyEmotionSource={() => audioClientRef.current?.getDetectedUserProsody() ?? null} emotion={emotion} emotionIntensity={emotionIntensity} teethRig={HOLOGRAPHIC_3D_TEETH_RIG} />
                  </button>
                )
              ) : (
                <div
                  className={`relative h-8 w-8 shrink-0 rounded-full flex items-center justify-center border ${
                    isDarkSurface
                      ? 'border-slate-300/35 bg-gradient-to-br from-slate-400/25 via-cyan-500/15 to-[#241f16]/90'
                      : 'border-slate-500/25 bg-slate-500/10'
                  }`}
                >
                  <GardenSpiritEmblem
                    size={26}
                    isGardenHome={isGardenHome}
                    isGardenDay={isGardenDay}
                    isDarkSurface={isDarkSurface}
                    voiceActive={voiceActive}
                    phase={phase}
                    energy={activeLevel}
                  />
                </div>
              )}
              <div className={`min-w-0 ${fullscreenChat ? 'flex flex-col items-center text-center' : ''}`}>
                <div className={`flex items-center gap-1.5 text-xs font-semibold tracking-wide ${isDarkSurface ? 'text-[#f5f3ee]' : 'text-[#211d17]'}`}>
                  {companionEdition ? (
                    <FixedCompanionPicker
                      selectedId={companionEdition.id}
                      onSelect={setSelectedCompanionId}
                      displayName={aiName}
                      isZh={isZh}
                      variant={fullscreenChat ? 'pill' : 'compact'}
                      isDark={isDarkSurface}
                      align={fullscreenChat ? 'center' : 'left'}
                    />
                  ) : (
                    <span>{aiName}</span>
                  )}
                  {!fullscreenChat && (
                    <>
                      <span className="opacity-40">·</span>
                      <span className="inline-flex items-center gap-1 font-medium opacity-85 truncate">
                        <EmotionIcon emotion={emotion} />
                        <span>{isZh ? emotionInfo.zh : emotionInfo.en}</span>
                      </span>
                    </>
                  )}
                </div>
                <div className={`flex items-center gap-1.5 text-[11px] truncate ${fullscreenChat ? 'mt-1 justify-center' : ''} ${isDarkSurface ? 'text-slate-200/70' : 'text-slate-500'}`}>
                  {(liveActionLabel || isResearching) && phase !== 'error' && <WorkingDots className="shrink-0 text-slate-500" />}
                  <span className="truncate">
                    {liveActionLabel ? liveActionLabel : emotionReason ? `${emotionReason} · ${phaseLabel}` : phaseLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMutedOutput((v) => !v)}
                title={mutedOutput ? (isZh ? '取消静音' : 'Unmute AI') : (isZh ? '静音 AI 语音' : 'Mute AI')}
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  isDarkSurface ? 'text-slate-200/75 hover:bg-slate-300/[0.12] hover:text-white' : 'text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-900'
                }`}
              >
                {mutedOutput ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setShowVoiceMenu((v) => !v)}
                title={isZh ? '声线与双工模式设置' : 'Voice & Duplex Settings'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  isDarkSurface ? 'text-slate-200/75 hover:bg-slate-300/[0.12] hover:text-white' : 'text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => { setHudOpen(false); setFullscreenChat(false); }}
                title={isZh ? '收起面板' : 'Minimize'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  isDarkSurface ? 'text-slate-200/75 hover:bg-slate-300/[0.12] hover:text-white' : 'text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-900'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Voice Timbre + Duplex Mode Drawer */}
          {showVoiceMenu && (
            <div className={`border-b px-3.5 py-2.5 space-y-2.5 ${isDarkSurface ? 'border-slate-300/14 bg-slate-400/[0.04]' : 'border-slate-900/10 bg-white/55'}`}>
              <div>
                <div className={`text-[11px] font-medium mb-1.5 ${isDarkSurface ? 'text-slate-200/70' : 'text-slate-500'}`}>
                  {isZh ? '通话与召唤模式' : 'Summon & Listening Mode'}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      writeVoiceListeningMode('always-listening');
                      setListeningMode('always-listening');
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                      listeningMode === 'always-listening'
                        ? isDarkSurface
                          ? 'border-slate-400/60 bg-slate-400/20 text-slate-100'
                          : 'border-slate-500 bg-slate-500/15 text-slate-900'
                        : isDarkSurface
                          ? 'border-slate-300/14 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                          : 'border-slate-900/10 bg-white/65 text-slate-700 hover:bg-white'
                    }`}
                  >
                    {isZh ? '全双工 · 随时打断/召唤' : 'Always-On Duplex'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      writeVoiceListeningMode('click-to-speak');
                      setListeningMode('click-to-speak');
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors cursor-pointer ${
                      listeningMode === 'click-to-speak'
                        ? isDarkSurface
                          ? 'border-slate-400/60 bg-slate-400/20 text-slate-100'
                          : 'border-slate-500 bg-slate-500/15 text-slate-900'
                        : isDarkSurface
                          ? 'border-slate-300/14 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                          : 'border-slate-900/10 bg-white/65 text-slate-700 hover:bg-white'
                    }`}
                  >
                    {isZh ? '手动开关对话' : 'Manual Mic Toggle'}
                  </button>
                </div>
              </div>

              <div>
                <div className={`text-[11px] font-medium mb-1.5 ${isDarkSurface ? 'text-slate-200/70' : 'text-slate-500'}`}>
                  {isZh ? `选择 ${aiName} 声线` : 'Voice Persona'}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {VOICE_OPTIONS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setVoiceName(v.id);
                        voiceNameRef.current = v.id;
                        uiStateManager.setVoiceName(v.id);
                        setShowVoiceMenu(false);
                        if (voiceActive) {
                          void startLiveVoiceSession();
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                        voiceName === v.id
                          ? isDarkSurface
                            ? 'border-slate-400/60 bg-slate-400/20 text-slate-100'
                            : 'border-slate-500 bg-slate-500/15 text-slate-900'
                          : isDarkSurface
                            ? 'border-slate-300/14 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                            : 'border-slate-900/10 bg-white/65 text-slate-700 hover:bg-white'
                      }`}
                    >
                      {isZh ? v.labelZh : v.labelEn}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Live Audio Energy Bar + Instant Interrupt Control */}
          {(voiceActive || phase === 'speaking') && (
            <div className={`flex items-center justify-between gap-2 border-b px-3.5 py-2 ${isDarkSurface ? 'border-slate-300/14 bg-slate-400/[0.05]' : 'border-slate-900/10 bg-slate-500/[0.05]'}`}>
              <div className="flex items-center gap-1 h-5 flex-1">
                {[0.45, 0.75, 1.0, 0.8, 0.6, 0.9, 0.5, 0.7, 0.4].map((w, idx) => {
                  const scale = Math.max(0.22, Math.min(1, 0.22 + activeLevel * w * 1.15));
                  return (
                    <span
                      key={idx}
                      style={{
                        transform: `scaleY(${scale})`,
                        backgroundColor: emotionInfo.cssAccent,
                      }}
                      className="h-4 w-1 rounded-full transition-transform duration-75 origin-center"
                    />
                  );
                })}
                <span className={`ml-2 text-[11px] truncate ${isDarkSurface ? 'text-slate-100/80' : 'text-slate-600'}`}>
                  {phase === 'speaking'
                    ? isZh
                      ? '直接开口即可打断并切换'
                      : 'Speak anytime to interrupt'
                    : isZh
                      ? '全双工实时听写 · 随时召唤'
                      : 'Live duplex listening'}
                </span>
              </div>
              {phase === 'speaking' && (
                <button
                  type="button"
                  onClick={handleManualInterrupt}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 transition-colors cursor-pointer shrink-0"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>{isZh ? '打断' : 'Interrupt'}</span>
                </button>
              )}
            </div>
          )}

          {/* Conversation & Executed Actions Stream */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 min-h-[148px] max-h-[272px] md:max-h-[46dvh] lg:max-h-[52dvh]">
            {transcript.length === 0 ? (
              <div className={`space-y-1.5 py-2 text-xs leading-relaxed ${isDarkSurface ? 'text-slate-100/80' : 'text-slate-600'}`}>
                <p className={`font-medium ${isDarkSurface ? 'text-[#f5f3ee]' : 'text-[#211d17]'}`}>
                  {isZh
                    ? `你好，我是 ${aiName}。`
                    : `Hi, I am ${aiName}.`}
                </p>
                <p className={isDarkSurface ? 'text-slate-200/65' : 'text-slate-500'}>
                  {isZh
                    ? '直接提问，或点麦克风说话。我也能帮你放音乐、找书、练语言。'
                    : 'Type, or tap the mic to talk. I can also play music, find books, and practice languages with you.'}
                </p>
              </div>
            ) : (
              transcript.map((item) => {
                if (item.role === 'action') {
                  return (
                    <div key={item.id} className="space-y-1.5">
                      <div
                        className={`flex items-center gap-1.5 text-[11px] px-1 ${isDarkSurface ? 'text-cyan-300' : 'text-slate-600'}`}
                      >
                        <Zap className="h-3 w-3 shrink-0" />
                        <span>{item.text}</span>
                      </div>
                      {item.images && item.images.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pb-1 pl-1">
                          {item.images.map((src, i) => (
                            <img
                              key={`${item.id}-img-${i}`}
                              src={src}
                              alt=""
                              loading="lazy"
                              className="max-h-64 w-auto shrink-0 rounded-xl border border-white/15 object-contain"
                            />
                          ))}
                        </div>
                      )}
                      {item.movies && item.movies.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pb-1 pl-1">
                          {item.movies.map((m) => (
                            <button
                              key={`${m.mediaType}-${m.id}`}
                              type="button"
                              onClick={() =>
                                window.dispatchEvent(
                                  new CustomEvent('one-open-movie-detail', {
                                    detail: { mediaType: m.mediaType, id: m.id, title: m.title },
                                  })
                                )
                              }
                              className={`w-20 shrink-0 overflow-hidden rounded-xl border text-left ${
                                isDarkSurface ? 'border-white/15 bg-white/5' : 'border-slate-200 bg-white'
                              }`}
                            >
                              {m.posterUrl ? (
                                <img src={m.posterUrl} alt={m.title} loading="lazy" className="aspect-[2/3] w-full object-cover" />
                              ) : (
                                <div className="flex aspect-[2/3] w-full items-center justify-center bg-slate-800 text-[10px] text-slate-400">
                                  {m.mediaType === 'tv' ? 'TV' : 'FILM'}
                                </div>
                              )}
                              <div className="p-1.5">
                                <p className="line-clamp-1 text-[10px] font-semibold">{m.title}</p>
                                <p className="text-[9px] opacity-70">
                                  {m.year || '—'}{m.rating > 0 ? ` · ★${m.rating.toFixed(1)}` : ''}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }
                const isUser = item.role === 'user';
                const isPartner = item.role === 'partner';
                return (
                  <div
                    key={item.id}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? isDarkSurface
                            ? 'bg-slate-400/20 border border-slate-300/28 text-[#f5f3ee]'
                            : 'bg-slate-500/15 border border-slate-500/25 text-[#211d17]'
                          : isPartner
                            ? isDarkSurface
                              ? 'bg-rose-400/15 border border-rose-300/30 text-rose-50'
                              : 'bg-rose-100/80 border border-rose-300/50 text-rose-950'
                            : isDarkSurface
                              ? 'bg-white/[0.06] border border-slate-300/14 text-slate-100'
                              : 'bg-white/80 border border-slate-900/10 text-slate-800'
                      }`}
                    >
                      {isPartner && (
                        <span className="mb-0.5 block text-[10px] font-semibold opacity-70">
                          {props.memberNumber === '00001' ? (isZh ? '老婆' : 'Wife') : isZh ? '老公' : 'Husband'}
                        </span>
                      )}
                      <span>{item.text}</span>
                      {item.interrupted && (
                        <span className="ml-1.5 text-[10px] opacity-65">
                          {isZh ? '· 已打断' : '· Interrupted'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {isSendingText && phase === 'thinking' && transcript[transcript.length - 1]?.role !== 'assistant' && (
              <div className="flex justify-start">
                <div
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                    isDarkSurface
                      ? 'border-slate-300/18 bg-slate-400/[0.08] text-slate-200'
                      : 'border-slate-500/20 bg-slate-50/90 text-slate-700'
                  }`}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                  <span>{isZh ? '正在思考…' : 'Thinking…'}</span>
                </div>
              </div>
            )}
            {browserView && (
              <div className={`overflow-hidden rounded-xl border ${isDarkSurface ? 'border-slate-300/25 bg-[#1c1913]' : 'border-slate-500/25 bg-white'}`}>
                <div className={`flex items-center gap-2 border-b px-3 py-2 ${isDarkSurface ? 'border-slate-300/15 bg-white/[0.04]' : 'border-slate-900/10 bg-slate-50'}`}>
                  <span className="flex gap-1">
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                  </span>
                  <span className={`min-w-0 flex-1 truncate rounded-md px-2 py-0.5 text-[11px] ${isDarkSurface ? 'bg-white/[0.06] text-slate-100' : 'bg-white text-slate-600'}`}>
                    {browserView.label || browserView.url}
                  </span>
                  <a href={browserView.url} target="_blank" rel="noreferrer" className={`shrink-0 text-[11px] ${isDarkSurface ? 'text-slate-300/70 hover:text-slate-100' : 'text-slate-400 hover:text-slate-700'}`}>
                    {isZh ? '外部打开' : 'Open'}
                  </a>
                  <button type="button" onClick={() => setBrowserView(null)} className={`shrink-0 text-[11px] ${isDarkSurface ? 'text-slate-300/70 hover:text-slate-100' : 'text-slate-400 hover:text-slate-700'}`}>
                    {isZh ? '关闭' : 'Close'}
                  </button>
                </div>
                <iframe
                  title={browserView.label || 'browser'}
                  src={apiUrl(`/api/browser/page?url=${encodeURIComponent(browserView.url)}`)}
                  className="h-[380px] w-full bg-white"
                  sandbox="allow-scripts allow-forms allow-popups"
                  onLoad={() => {
                    const pending = pendingOpenAckRef.current;
                    if (pending && pending.url === browserView.url) {
                      pendingOpenAckRef.current = null;
                      window.dispatchEvent(
                        new CustomEvent('eo-open-ack', {
                          detail: { requestId: pending.requestId, ok: true, visible: true, url: browserView.url },
                        })
                      );
                    }
                  }}
                />
              </div>
            )}
            {workPanel && (
              <div className={`overflow-hidden rounded-xl border ${isDarkSurface ? 'border-slate-300/25 bg-[#1c1913]' : 'border-slate-500/25 bg-white'}`}>
                <div className={`flex items-center gap-2 border-b px-3 py-2 ${isDarkSurface ? 'border-slate-300/15 bg-white/[0.04]' : 'border-slate-900/10 bg-slate-50'}`}>
                  <span className="flex gap-1">
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                    <span className="h-2 w-2 rounded-full bg-slate-400/80" />
                  </span>
                  <span className={`min-w-0 flex-1 truncate rounded-md px-2 py-0.5 text-[11px] ${isDarkSurface ? 'bg-white/[0.06] text-slate-100' : 'bg-white text-slate-600'}`}>
                    {workPanel.query || (isZh ? '正在查资料' : 'Researching')}
                  </span>
                  {!workPanel.done && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />}
                  <button type="button" onClick={() => setWorkPanel(null)} className={`shrink-0 text-[11px] ${isDarkSurface ? 'text-slate-300/70 hover:text-slate-100' : 'text-slate-400 hover:text-slate-700'}`}>
                    {isZh ? '收起' : 'Hide'}
                  </button>
                </div>
                <div className="space-y-1.5 px-3 py-2.5">
                  {workPanel.steps.map((s, i) => (
                    <div key={i} className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${isDarkSurface ? 'text-slate-100/85' : 'text-slate-600'}`}>
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${i === workPanel.steps.length - 1 && !workPanel.done ? 'bg-slate-400' : 'bg-emerald-400'}`} />
                      <span>{s}</span>
                    </div>
                  ))}
                  {workPanel.results.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {workPanel.results.map((r, i) => (
                        <a
                          key={i}
                          href={r.url}
                          target="_blank"
                          rel="noreferrer"
                          className={`block truncate rounded-lg border px-2.5 py-1.5 text-[11px] transition ${isDarkSurface ? 'border-slate-300/18 bg-slate-400/[0.06] text-slate-100 hover:bg-slate-400/[0.14]' : 'border-slate-900/10 bg-slate-50/70 text-slate-800 hover:bg-slate-100'}`}
                        >
                          {r.title || r.url}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
            <div ref={transcriptEndRef} />
          </div>

          {!isGardenHome && proactiveSuggestions.length > 0 && (
            <div className={`flex items-center gap-1.5 overflow-x-auto border-t px-3 py-2 [scrollbar-width:none] ${isDarkSurface ? 'border-slate-300/14' : 'border-slate-900/10'}`}>
              {proactiveSuggestions.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => void handleSendText(s.prompt)}
                  className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isDarkSurface
                      ? 'border-slate-300/20 bg-slate-400/[0.08] text-slate-100 hover:bg-slate-400/[0.18] hover:border-slate-300/45'
                      : 'border-slate-900/12 bg-white/75 text-slate-700 hover:bg-slate-50 hover:border-slate-400/50'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {pendingShare && (
            <div
              className={`flex items-center gap-2 border-t px-3 py-2 ${
                isDarkSurface ? 'border-slate-300/14 bg-slate-400/[0.06]' : 'border-slate-900/10 bg-slate-50/80'
              }`}
            >
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                {partnerNotice || cheerBubble}
              </span>
              <button
                type="button"
                onClick={() => acceptPartnerShareRef.current()}
                className="shrink-0 rounded-full bg-[var(--i2-brand)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--i2-on-brand)] shadow-sm transition hover:bg-[var(--i2-brand-hover)] cursor-pointer"
              >
                {isZh ? '接受' : 'Accept'}
              </button>
              <button
                type="button"
                onClick={() => declinePartnerShareRef.current()}
                className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer ${
                  isDarkSurface ? 'bg-white/10 text-slate-100 hover:bg-white/20' : 'bg-slate-900/5 text-slate-700 hover:bg-slate-900/10'
                }`}
              >
                {isZh ? '拒绝' : 'Decline'}
              </button>
            </div>
          )}

          {coupleChatActive && (
            <div
              className={`flex items-center gap-2 border-t px-3 py-2 ${
                isDarkSurface ? 'border-rose-300/20 bg-rose-400/[0.08]' : 'border-rose-300/40 bg-rose-50/90'
              }`}
            >
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                {isZh
                  ? `夫妻聊天中，你打的字直接发给${props.memberNumber === '00001' ? '老婆' : '老公'}`
                  : 'Couple chat on — your messages go straight to your partner'}
              </span>
              <button
                type="button"
                onClick={() => endCoupleChat(true)}
                className="shrink-0 rounded-full bg-rose-500 px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-rose-400 cursor-pointer"
              >
                {isZh ? '结束聊天' : 'End chat'}
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendText();
            }}
            className={`flex items-center gap-2 border-t px-3 py-2.5 ${
              isDarkSurface ? 'border-slate-300/14 bg-slate-400/[0.03]' : 'border-slate-900/10 bg-white/60'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                player?.unlockAudio();
                if (voiceActive) stopVoiceSession();
                else void startLiveVoiceSession();
              }}
              title={voiceActive ? (isZh ? '关闭实时语音' : 'Stop Voice') : (isZh ? '开启全双工实时语音' : 'Start Live Duplex Voice')}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                voiceActive
                  ? 'border-slate-400 bg-slate-500/25 text-slate-200'
                  : isDarkSurface
                    ? 'border-slate-300/20 bg-white/[0.05] text-slate-200/80 hover:bg-white/[0.1] hover:text-white'
                    : 'border-slate-900/14 bg-white/80 text-slate-700 hover:bg-white'
              }`}
            >
              {voiceActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            </button>

            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                coupleChatActive
                  ? isZh
                    ? `跟${props.memberNumber === '00001' ? '老婆' : '老公'}说点什么…`
                    : 'Say something to your partner…'
                  : isZh
                    ? '直接说或输入任何指令 / 问题…'
                    : 'Speak or type any command or question…'
              }
              className={`min-w-0 flex-1 h-9 rounded-xl border px-3 text-xs outline-none ${
                isDarkSurface
                  ? 'border-slate-300/20 bg-white/[0.06] text-[#f5f3ee] placeholder:text-slate-200/45 focus:border-slate-400'
                  : 'border-slate-900/14 bg-white/85 text-[#211d17] placeholder:text-slate-400 focus:border-slate-500'
              }`}
            />

            <button
              type="submit"
              disabled={!textInput.trim() || isSendingText}
              aria-label={isZh ? '发送' : 'Send'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--i2-brand)] text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>
      )}
    </>
  );
};

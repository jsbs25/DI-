import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import './ai-center-experience.css';
import { Language, type User } from '../../types/index.ts';
import { ProfileAvatarButton } from '../layout/ProfileAvatarButton.tsx';
import {
  readAIStream,
  type AIAgentStepEvent,
  type AIRecalledMemorySummary,
  type AIResearchProgress,
  type AIResearchSource,
  type AIWorkspaceAction,
} from '../../utils/aiStream.ts';
import { aiMemoryTokenHeaders, appendAiMemoryTokenParam, getAiProfileKey } from '../../utils/aiProfile.ts';
import { loadAIConversationHistory, saveAIConversationHistory } from '../../utils/aiSessionHistory.ts';
import { analyzeDialogueEmotion, buildExpressivePhrases } from '../../utils/emotionEngine.ts';
import {
  getSteadyVoiceLevel,
  playNormalizedArrayBuffer,
  playNormalizedBase64Audio,
  setSteadyVoiceText,
  stopSteadyVoice,
  unlockSteadyVoiceAudio,
} from '../../utils/steadyVoicePlayer.ts';
import { OneAiAdminConsole } from './OneAiAdminConsole.tsx';
import { AgentWorkspacePanel } from './AgentWorkspacePanel.tsx';
import { ComputerUseViewportDrawer } from './ComputerUseViewportDrawer.tsx';
import { MemoryLedgerDrawer } from './MemoryLedgerDrawer.tsx';
import { AiCenterStudioDrawer, type AiStudioTab } from './AiCenterStudioDrawer.tsx';
import { AiSlashCommandMenu, filterSlashCommands, type SlashCommandItem } from './AiSlashCommandMenu.tsx';
import {
  AiChatMessageRow,
  generateContextualFollowUps,
  parseThoughtAndAnswerRich,
  sanitizeAiRichReply,
  type AiChatMessage,
  type AiMessageVersion,
} from './AiChatMessageRow.tsx';
import { MuseSidebarDrawer } from './MuseSidebarDrawer.tsx';
import { MuseFeedIdeasSurface } from './MuseFeedIdeasSurface.tsx';
import { MuseGoalsSurface } from './MuseGoalsSurface.tsx';
import { MuseSpacesSurface } from './MuseSpacesSurface.tsx';
import { MuseCloudVmSurface } from './MuseCloudVmSurface.tsx';
import {
  loadMuseThreads,
  loadPersonalSpaces,
  saveMuseThreads,
  savePersonalSpaces,
  upsertMuseThread,
  type MusePersonalSpace,
  type MuseSubtaskInfo,
  type MuseSurface,
  type MuseThread,
} from '../../utils/museThreads.ts';
import { FlightLiveMap, type FlightMapSeed } from './FlightLiveMap.tsx';
import { OsirisLiveCard, type OsirisCard } from './OsirisLiveCards.tsx';
import {
  deleteMuseSpaceBackend,
  deleteMuseThreadBackend,
  getLearningLoopSummary,
  getOrchestratorRun,
  getRuntimeHealth,
  listMuseSpaces,
  listMuseThreads,
  listRuntimeNotifications,
  listRuntimeTasks,
  pickArray,
  runOrchestratorTask,
  saveMuseSpaceBackend,
  upsertMuseThreadBackend,
} from './agentWorkspaceApi.ts';
import { AudioLiveClient } from './audioLiveClient.ts';
// 站内键盘 OneKeyboard 已于 2026-12-01 按用户要求下线（恢复苹果系统键盘）；
// 组件代码保留在 src/components/keyboard/OneKeyboard.tsx，仅摘入口，不再 import/渲染。
import {
  AiWorkspaceDock,
  type WorkspaceActivityPanel,
  type WorkspaceSearchResult,
  type WorkspaceTab,
} from './AiWorkspaceDock.tsx';
import { apiUrl, wsUrl } from '../../apiBase.ts';
import { WorkingDots } from './WorkingDots.tsx';
import { TaskTimeline, type TimelineStep, type TimelinePlanItem } from './TaskTimeline.tsx';
import { LIVE_ACTION_EVENT, emitLiveAction, liveActionLabelForTool } from './liveAction.ts';
import { useConsistentCompanionEdition } from './companionEditions.ts';
import { useAgentUiState } from '../../agent/uiStateManager.ts';
import { useOptionalPlayerContext } from '../../music/PlayerContext.tsx';
import { executeGeminiToolCall, type WebsiteControlHandlers } from '../../utils/oneAgentController.ts';
import { uploadAndCalibratePortrait } from './customAvatarStore.ts';
import { collectLivePageContext } from '../../utils/pageContextEngine.ts';
import { sanitizeAiPlainReply } from '../../utils/aiPlainText.ts';
import {
  AIHUB_CONTEXT_EVENT,
  clearPendingAiBridgeContext,
  openLanguageCenterWithTarget,
  publishAiContinuity,
  readPendingAiBridgeContext,
  saveBridgePhraseToSrsAndRecord,
  type AiBridgeContext,
} from '../../services/oneStudyBridge.ts';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  Languages,
  Laptop,
  Loader2,
  Mic,
  PanelLeftOpen,
  Paperclip,
  Plane,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Star,
  Terminal,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

/** 从「帮我查一下X」这类话里抠出真正要搜的词 */
function extractSearchQueryFromText(text: string): string {
  const cleaned = text
    .replace(/^(帮我|请|麻烦|帮忙)?\s*(用|在)?\s*(小浏览器|浏览器)?\s*(上网|在线)?\s*(搜一下|查一下|查一查|搜索|查查|搜搜|查|搜)\s*/i, '')
    .replace(/^(帮我|请|麻烦|帮忙)\s*/i, '')
    .trim();
  return (cleaned.length >= 2 ? cleaned : text).slice(0, 100);
}

interface AIHubProps {
  lang: Language;
  memberNumber?: string;
  isBoss?: boolean;
  onBack?: () => void;
  onNavigateTab?: (tab: string) => void;
  currentUser?: (Partial<User> & { memberNumber?: string }) | null;
  onOpenProfile?: () => void;
}

type AiCapabilityMode = 'general' | 'deep' | 'research' | 'code' | 'translate' | 'browser';
type Message = AiChatMessage;

const AI_EDITORIAL_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";

interface MemoryItem {
  id: string;
  category: 'goal' | 'project' | 'habit' | 'preference' | 'decision' | 'fact' | 'relationship';
  summary: string;
  importance: number;
  timesRecalled: number;
  updatedAt: number;
}

const SESSION_STORAGE_KEY = 'earth-one-ai-hub-session:v1';
const TASK_STORAGE_KEY = 'earth-one-ai-hub-task:v1';

function createAgentTaskId(): string {
  return `agt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const CATEGORY_LABELS: Record<MemoryItem['category'], { zh: string; en: string }> = {
  goal: { zh: '目标', en: 'Goal' },
  project: { zh: '项目', en: 'Project' },
  habit: { zh: '习惯', en: 'Habit' },
  preference: { zh: '偏好', en: 'Pref' },
  decision: { zh: '决策', en: 'Decision' },
  fact: { zh: '背景', en: 'Fact' },
  relationship: { zh: '关系', en: 'Relation' },
};

function createLocalSessionId(): string {
  return `hub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function guessExtFromCodeLang(langTag: string): string {
  const clean = langTag.trim().toLowerCase();
  if (clean === 'html' || clean === 'htm') return 'html';
  if (clean === 'svg') return 'svg';
  if (clean === 'js' || clean === 'javascript') return 'js';
  if (clean === 'ts' || clean === 'typescript') return 'ts';
  if (clean === 'tsx') return 'tsx';
  if (clean === 'jsx') return 'jsx';
  if (clean === 'py' || clean === 'python') return 'py';
  if (clean === 'json') return 'json';
  if (clean === 'css') return 'css';
  if (clean === 'sql') return 'sql';
  if (clean === 'md' || clean === 'markdown') return 'md';
  if (clean === 'sh' || clean === 'bash') return 'sh';
  return 'txt';
}

function normalizeUserBrowserInput(raw: string): { url?: string; query?: string } {
  const clean = raw.trim();
  if (!clean) return {};
  if (/^https?:\/\//i.test(clean)) {
    try {
      const u = new URL(clean);
      const host = u.hostname.replace(/^www\.|^m\./, '');
      // 谷歌搜索页直转站内极速搜索；其余网站（含必应/百度/知乎/维基/GitHub/Reddit 等）直接交给三层顶级代理浏览器打开
      if (host.startsWith('google.')) {
        const q = u.searchParams.get('q') || u.searchParams.get('query') || '';
        return q ? { query: q } : { url: clean };
      }
      // YouTube 根路径直接进入内置视频探索与播放，不停在空搜索框
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/' || u.pathname === '') {
          return { url: 'https://www.youtube.com/results?search_query=%E7%83%AD%E9%97%A8%E7%A7%91%E6%8A%80%E4%BA%BA%E6%96%87&eo_platform=auto' };
        }
        if (u.pathname === '/results' && !(u.searchParams.get('search_query') || '').trim()) {
          return { url: 'https://www.youtube.com/results?search_query=%E7%83%AD%E9%97%A8%E7%A7%91%E6%8A%80%E4%BA%BA%E6%96%87&eo_platform=auto' };
        }
      }
    } catch {}
    return { url: clean };
  }
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{2,})+(?:\/[^\s]*)?$/i.test(clean) && !/\s/.test(clean)) {
    return { url: `https://${clean}` };
  }
  // 裸词命中已知站点直达 URL（第 1 批）：此前「GitHub」被判成站内搜索，搜索模式不发
  // browserActivity、小框不出现，用户什么都看不到还被告知「已经打开好了」。
  const KNOWN_SITES: Record<string, string> = {
    github: 'https://github.com',
    youtube: 'https://www.youtube.com',
    bilibili: 'https://www.bilibili.com',
    'b站': 'https://www.bilibili.com',
    baidu: 'https://www.baidu.com',
    '百度': 'https://www.baidu.com',
    google: 'https://www.google.com',
    '谷歌': 'https://www.google.com',
    wikipedia: 'https://zh.wikipedia.org',
    '维基百科': 'https://zh.wikipedia.org',
    '维基': 'https://zh.wikipedia.org',
    twitter: 'https://twitter.com',
    x: 'https://x.com',
    instagram: 'https://www.instagram.com',
    '抖音': 'https://www.douyin.com',
    douyin: 'https://www.douyin.com',
    '知乎': 'https://www.zhihu.com',
    zhihu: 'https://www.zhihu.com',
    '微博': 'https://weibo.com',
    weibo: 'https://weibo.com',
  };
  const known = KNOWN_SITES[clean.toLowerCase()];
  if (known) return { url: known };
  return { query: clean };
}

const stripAiTags = (t: string, preserveCodeBlocks = true) =>
  sanitizeAiPlainReply(String(t || ''), { preserveCodeBlocks });

/** Clean structured renderer for assistant prose & fenced code blocks with 1-click Mini Computer save/preview. */
const FormattedMessageContent: React.FC<{
  text: string;
  isZh: boolean;
  onSaveCodeToComputer?: (code: string, codeLang: string) => void;
}> = ({ text, isZh, onSaveCodeToComputer }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [savedIdx, setSavedIdx] = useState<number | null>(null);
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-[15px] leading-[1.78] break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const inner = part.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const codeLang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const codeBody = firstNl > -1 ? inner.slice(firstNl + 1) : inner;
          const isHtmlOrJs = /^(html|htm|svg|js|javascript)$/i.test(codeLang);
          return (
            <div key={idx} className="overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[#17191C] text-[#F1F2F3]">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2 text-[11px] text-[#B3B9C1]">
                <span className="font-mono">{codeLang || 'code'}</span>
                <div className="flex items-center gap-1.5">
                  {onSaveCodeToComputer && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveCodeToComputer(codeBody, codeLang);
                        setSavedIdx(idx);
                        setTimeout(() => setSavedIdx(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-[#E4E7EB] hover:bg-white/15 cursor-pointer"
                    >
                      {savedIdx === idx ? <Check className="h-3 w-3 text-emerald-300" /> : <Laptop className="h-3 w-3" />}
                      <span>
                        {savedIdx === idx
                          ? isZh ? '已打开' : 'Opened'
                          : isHtmlOrJs
                            ? isZh ? '在小电脑运行' : 'Run in Computer'
                            : isZh ? '存到小电脑' : 'Save to Computer'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        void navigator.clipboard.writeText(codeBody);
                        setCopiedIdx(idx);
                        setTimeout(() => setCopiedIdx(null), 1800);
                      } catch {}
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#E4E7EB] hover:bg-white/10 cursor-pointer"
                  >
                    {copiedIdx === idx ? <Check className="h-3 w-3 text-[#a3bc8c]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedIdx === idx ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-6">
                <code>{codeBody}</code>
              </pre>
            </div>
          );
        }
        const trimmed = part.trim();
        if (!trimmed) return null;
        return (
          <div key={idx} className="whitespace-pre-wrap">
            {part}
          </div>
        );
      })}
    </div>
  );
};

export const AIHub: React.FC<AIHubProps> = ({ lang, memberNumber, isBoss, onBack, onNavigateTab, currentUser, onOpenProfile }) => {
  const [isSpeaking, setIsSpeaking] = useState(false);
  // 客户端工具执行（放音乐/导航等）：服务端下发的 clientToolCalls 必须真正在本页执行
  const player = useOptionalPlayerContext();
  // 小浏览器导航函数在下方定义，先用 ref 占位，定义后回填，供工具执行器调用
  const miniBrowserNavRef = useRef<(input: string, openDock?: boolean) => Promise<void>>(async () => {});
  const controlHandlersRef = useRef<WebsiteControlHandlers>({
    lang,
    theme: 'light',
    player,
    getPageContext: () => collectLivePageContext({ currentTab: 'aihub', theme: 'light', lang, isAuthenticated: true }),
  });
  controlHandlersRef.current = {
    lang,
    theme: 'light',
    player,
    getPageContext: () =>
      collectLivePageContext({
        currentTab: 'aihub',
        theme: 'light',
        lang,
        isAuthenticated: true,
        memberNumber: memberNumber || undefined,
        music: player
          ? {
              isPlaying: player.state.isPlaying,
              title: player.currentTrack?.title,
              artist: player.currentTrack?.artist,
              volume: Math.round((player.state.volume ?? 0.8) * 100),
              muted: player.state.muted,
            }
          : undefined,
      }),
    onNavigateTab,
    onBrowserSearchAction: (query) => {
      void miniBrowserNavRef.current(query || '', true);
    },
    onWatchDocumentaryAction: (_opts) => {
      // 2026-12-11 视频下线：本站没有视频功能，看不了视频/纪录片，如实告知，不打开视频搜索页。
      setMessages((prev) => [
        ...prev,
        {
          id: `novideo_${Date.now()}`,
          role: 'assistant' as const,
          content: '本站现在没有视频功能了，看不了视频。',
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    onPlayMusicAction: (_opts) => {
      // 2026-12-11 音乐下线：本站没有音乐功能，不播放。
    },
  };
  const [hubCompanionEdition] = useConsistentCompanionEdition(memberNumber, isBoss);
  useAgentUiState();
  const isZh = lang === 'zh';

  const [sessionId, setSessionId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {}
    const fresh = createLocalSessionId();
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, fresh);
    } catch {}
    return fresh;
  });

  const [capabilityMode, setCapabilityMode] = useState<AiCapabilityMode>('general');
  // 里程碑③ 任务持久化：未完成任务 id（暂停/等确认时下轮带回续跑）与待确认卡片
  const [unfinishedTaskId, setUnfinishedTaskId] = useState<string | null>(null);
  const [pendingTaskConfirm, setPendingTaskConfirm] = useState<{
    taskId: string;
    confirmToken: string;
    summary: string;
    tool: string;
  } | null>(null);
  const [taskConfirmBusy, setTaskConfirmBusy] = useState(false);
  const [promptInput, setPromptInput] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [attachedDocs, setAttachedDocs] = useState<Array<{ name: string; size: number; content: string }>>([]);
  const [attachedMedia, setAttachedMedia] = useState<Array<{ kind: 'video' | 'document'; name: string; size: number; mimeType: string; dataUrl: string; previewUrl?: string }>>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const mediaObjectUrlsRef = useRef<Set<string>>(new Set());
  const [isDragOver, setIsDragOver] = useState(false);
  const [museThreads, setMuseThreads] = useState<MuseThread[]>(() => loadMuseThreads());
  const [personalSpaces, setPersonalSpaces] = useState<MusePersonalSpace[]>(() => loadPersonalSpaces(lang !== 'en'));
  const [activeSurface, setActiveSurface] = useState<MuseSurface>('chat');
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [draftSpaceIdea, setDraftSpaceIdea] = useState('');
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(false);
  const [showPlusMenu, setShowPlusMenu] = useState<boolean>(false);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const [contemplatingMode, setContemplatingMode] = useState<boolean>(false);
  const [unreadFeedCount, setUnreadFeedCount] = useState<number>(0);
  const [activeGoalsCount, setActiveGoalsCount] = useState<number>(0);
  const [expandedOrchCards, setExpandedOrchCards] = useState<Record<string, boolean>>({});
  const [strictPrivacyMode, setStrictPrivacyMode] = useState(false);
  const [showComputerUseDrawer, setShowComputerUseDrawer] = useState(false);
  const [showMemoryLedgerDrawer, setShowMemoryLedgerDrawer] = useState(false);
  useEffect(() => {
    if (!showPlusMenu) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(ev.target as Node)) {
        setShowPlusMenu(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setShowPlusMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showPlusMenu]);
  useEffect(() => {
    if (!currentUser?.id) return;
    void fetch('/api/perception/page-event', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        route: `/ai/${activeSurface}`,
        module: 'aihub',
        title: `${activeSurface}:${capabilityMode}`,
        action: 'surface_change',
      }),
    }).catch(() => {});
  }, [activeSurface, capabilityMode, currentUser?.id]);
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [incomingBridgeCtx, setIncomingBridgeCtx] = useState<AiBridgeContext | null>(() => readPendingAiBridgeContext());
  const [savedFlashcardId, setSavedFlashcardId] = useState<string | null>(null);
  const [voiceOutput, setVoiceOutput] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [liveVoiceActive, setLiveVoiceActive] = useState(false);
  const [livePhase, setLivePhase] = useState<'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'>('idle');
  const [liveStatusNote, setLiveStatusNote] = useState('');
  // 实时动作状态：工具真执行时显示「正在干什么」，结束切回聆听/说话（与悬浮伙伴共用事件通道）
  const [liveActionLabel, setLiveActionLabel] = useState('');
  const liveActionLabelRef = useRef('');
  useEffect(() => {
    const onLiveAction = (e: Event) => {
      const label = (e as CustomEvent).detail?.label;
      const text = typeof label === 'string' ? label : '';
      liveActionLabelRef.current = text;
      setLiveActionLabel(text);
    };
    window.addEventListener(LIVE_ACTION_EVENT, onLiveAction as EventListener);
    return () => window.removeEventListener(LIVE_ACTION_EVENT, onLiveAction as EventListener);
  }, []);
  // 主页问候区聊天入口带过来的文字：挂载时读一次，填进输入框并聚焦（Boss 定版）
  useEffect(() => {
    try {
      const prefill = sessionStorage.getItem('eo-aihub-prefill');
      if (prefill !== null) {
        sessionStorage.removeItem('eo-aihub-prefill');
        if (prefill) setPromptInput(prefill);
        window.setTimeout(() => inputRef.current?.focus(), 160);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onCtx = (e: Event) => {
      const detail = (e as CustomEvent<AiBridgeContext>).detail || readPendingAiBridgeContext();
      if (detail) {
        setIncomingBridgeCtx(detail);
        if (detail.prompt) setPromptInput(detail.prompt);
      }
    };
    window.addEventListener(AIHUB_CONTEXT_EVENT, onCtx as EventListener);
    return () => window.removeEventListener(AIHUB_CONTEXT_EVENT, onCtx as EventListener);
  }, []);
  // 侧栏实时角标轮询：动态未读数 + 运行中/排队中云端目标数（轻量 30s 周期 + 切页立即刷新）
  useEffect(() => {
    if (!currentUser) {
      setUnreadFeedCount(0);
      setActiveGoalsCount(0);
      return;
    }
    let cancelled = false;
    const pollBadges = async () => {
      try {
        const [notifRes, taskRes, loopRes] = await Promise.all([
          listRuntimeNotifications(),
          listRuntimeTasks(),
          getLearningLoopSummary(),
        ]);
        if (cancelled) return;
        let feedUnread = 0;
        if (notifRes.ok) {
          const allNotifs = pickArray(notifRes.data, ['notifications', 'items', 'data']);
          feedUnread += allNotifs.filter((n: any) => !n?.readAt && !n?.read).length;
        }
        if (loopRes.ok && typeof loopRes.data?.snapshot?.unreadPaperCount === 'number') {
          feedUnread += loopRes.data.snapshot.unreadPaperCount;
        }
        setUnreadFeedCount(feedUnread);
        if (taskRes.ok) {
          const tasks = pickArray(taskRes.data, ['tasks', 'items', 'data']);
          const active = tasks.filter((t: any) => t?.status === 'running' || t?.status === 'queued').length;
          setActiveGoalsCount(active);
        }
      } catch {
        // silent background poll
      }
    };
    void pollBadges();
    const timer = window.setInterval(() => {
      void pollBadges();
    }, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentUser, activeSurface]);
  // 语音「思考中」：用户说完（转写到达）后模型还没出声时显示，出声/工具/轮次结束即清
  const [voiceThinking, setVoiceThinking] = useState(false);
  const voiceThinkTimerRef = useRef<number | null>(null);
  const activityClearTimerRef = useRef<number | null>(null);
  const clearVoiceThinking = useCallback(() => {
    if (voiceThinkTimerRef.current) {
      window.clearTimeout(voiceThinkTimerRef.current);
      voiceThinkTimerRef.current = null;
    }
    setVoiceThinking(false);
  }, []);
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveEnergy, setLiveEnergy] = useState({ input: 0, output: 0 });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdminConsole, setShowAdminConsole] = useState(false);
  const [showAgentWorkspace, setShowAgentWorkspace] = useState(false);
  const [agentRuntimeEnabled, setAgentRuntimeEnabled] = useState(false);
  const [showStudioDrawer, setShowStudioDrawer] = useState(false);
  const [studioTab, setStudioTab] = useState<AiStudioTab>('tools');
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);

  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<MemoryItem['category']>('preference');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryText, setEditingMemoryText] = useState('');
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});

  const [showHubMenu, setShowHubMenu] = useState(false);
  const hubMenuRef = useRef<HTMLDivElement>(null);

  // Built-in Mini Browser & Mini Computer Workspace state (opens cleanly on demand or when AI opens a site/file)
  const [workspaceOpen, setWorkspaceOpen] = useState<boolean>(false);
  // 实时航班地图（2026-12-03 Boss 拍板）：查航班时聊天流里出小地图，飞机实时动
  const [flightMapOpen, setFlightMapOpen] = useState(false);
  const [flightMapSeed, setFlightMapSeed] = useState<FlightMapSeed | null>(null);
  // OSIRIS 第二批小框卡片（2026-12-03 Boss 点名九功能）：雷达/摄像头/卫星/冲突/到站/礼拜/快递/附近/机票
  const [osirisCard, setOsirisCard] = useState<OsirisCard | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('browser');
  const [workspaceExpanded, setWorkspaceExpanded] = useState(false);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserHistory, setBrowserHistory] = useState<string[]>([]);
  const [browserHistoryIdx, setBrowserHistoryIdx] = useState(-1);
  const [browserSearchResults, setBrowserSearchResults] = useState<WorkspaceSearchResult[]>([]);
  const [browserSearching, setBrowserSearching] = useState(false);
  const [browserSearchQuery, setBrowserSearchQuery] = useState('');
  const [workPanel, setWorkPanel] = useState<WorkspaceActivityPanel | null>(null);
  // ONE NEXT §6.3：结构化执行时间线（与 workPanel 字符串清单并行，数据源同为真实 agent_step 事件）
  const [liveTimeline, setLiveTimeline] = useState<TimelineStep[]>([]);
  const [livePlan, setLivePlan] = useState<TimelinePlanItem[] | undefined>(undefined);
  const liveTimelineRef = useRef<TimelineStep[]>([]);
  const livePlanRef = useRef<TimelinePlanItem[] | undefined>(undefined);
  // 聊天流里的小浏览器小框：AI 干活时在聊天里能看见它在干什么，点一下才展开完整界面
  const [browserActivity, setBrowserActivity] = useState<{
    kind: string;
    platform?: string;
    query?: string;
    url?: string;
    videoId?: string;
    title?: string;
    thumb?: string;
    playerState?: number;
    currentTime?: number;
    duration?: number;
    quality?: string;
    muted?: boolean;
    loading?: boolean;
    shorts?: boolean;
  } | null>(null);
  // 聊天小框真画面模式（用户定版 2026-11-28）：有视频在播且工作台没展开时，
  // Dock 本体以 compact 形态贴到聊天流小框槽位上，画面直接在小框里动着播；
  // 播放器元素不搬家、不重载，点小框展开还是同一个播放器。
  const miniVideoActive = !workspaceOpen && browserActivity?.kind === 'yt-video';
  // 竖屏短视频：小框改竖屏比例（9:16），不拉伸变形、不留大黑边
  const miniPortrait = Boolean(browserActivity?.shorts);
  // 小框「点开看完整画面」提示：出现几秒后自动淡出，不长期挡画面
  const [miniHintVisible, setMiniHintVisible] = useState(true);
  useEffect(() => {
    if (!browserActivity || workspaceOpen) return;
    setMiniHintVisible(true);
    const t = window.setTimeout(() => setMiniHintVisible(false), 4000);
    return () => window.clearTimeout(t);
  }, [browserActivity?.videoId, browserActivity?.kind, workspaceOpen]);
  // 小框画面定位：工作台本体常驻挂载，收起时把本体贴到聊天流小框占位的位置真播画面，
  // 展开/收起只改定位样式、不换节点，视频不重载不断播
  const miniBoxRef = useRef<HTMLDivElement>(null);
  const [miniBoxRect, setMiniBoxRect] = useState<{ left: number; top: number; width: number; height: number; visible: boolean; clipPath: string } | null>(null);
  const browserActivityRef = useRef<typeof browserActivity>(null);
  browserActivityRef.current = browserActivity;
  const miniBoxRectRef = useRef<typeof miniBoxRect>(null);
  miniBoxRectRef.current = miniBoxRect;
  const browserSearchResultsRef = useRef<WorkspaceSearchResult[]>([]);
  browserSearchResultsRef.current = browserSearchResults;
  // 小浏览器真实状态（给 pageContext 与 ack 回读共用）：开没开/网址/加载完没/用户看得见没
  const buildMiniBrowserState = useCallback(() => {
    const act = browserActivityRef.current;
    const open = Boolean(browserUrlRef.current) || Boolean(act && act.kind !== 'none');
    return {
      open,
      url: act?.url || browserUrlRef.current || undefined,
      title: act?.title || undefined,
      loading: act?.kind === 'page' ? act.loading === true : act?.kind === 'yt-search',
      visible: workspaceOpenRef.current || miniBoxRectRef.current?.visible === true,
      kind: act?.kind || undefined,
    };
  }, []);
  // 打开类工具真回执（第 1 批）：等小浏览器上报「页面加载完/视频在播」且用户看得见才算打开；
  // 加载完但不在视野里先把小框滚进视野再确认；超时/被拦如实回失败，绝不先回 ok。
  const waitForMiniBrowserAck = useCallback(
    async (timeoutMs = 20000): Promise<{ ok: boolean; visible: boolean; url?: string; title?: string; reason?: string }> => {
      const startedAt = Date.now();
      let scrolled = false;
      while (Date.now() - startedAt < timeoutMs) {
        const act = browserActivityRef.current;
        const visible = workspaceOpenRef.current || miniBoxRectRef.current?.visible === true;
        const pageLoaded = act?.kind === 'page' && act.loading === false && Boolean(act.url);
        const videoReady = act?.kind === 'yt-video' && (act.playerState === 1 || act.playerState === 3);
        if (pageLoaded || videoReady) {
          if (visible) {
            return { ok: true, visible: true, url: act?.url || browserUrlRef.current || undefined, title: act?.title || undefined };
          }
          if (!scrolled) {
            scrolled = true;
            try {
              miniBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch {}
          }
        }
        await new Promise((r) => window.setTimeout(r, 300));
      }
      const act = browserActivityRef.current;
      const loadedButHidden =
        (act?.kind === 'page' && act.loading === false) || act?.kind === 'yt-video';
      return {
        ok: false,
        visible: false,
        url: act?.url || browserUrlRef.current || undefined,
        reason: loadedButHidden
          ? '页面加载了但不在用户当前视野里，没确认用户看见'
          : '小浏览器没在时限内确认页面加载完成（可能被站点拦截或网络慢）',
      };
    },
    []
  );
  const [activeFileName, setActiveFileName] = useState<string | null>(null);
  const [fileRefreshTick, setFileRefreshTick] = useState(0);
  const [workspaceFileCount, setWorkspaceFileCount] = useState(0);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const streamRafRef = useRef<number | null>(null);
  const streamPendingRef = useRef<{ id: string; content: string; thinkingMs?: number } | null>(null);
  const thinkingStartRef = useRef<number | null>(null);
  const [streamingThinkingSec, setStreamingThinkingSec] = useState(0);

  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 96;
    isNearBottomRef.current = near;
    setShowScrollToBottom((prev) => (prev === !near ? prev : !near));
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = chatScrollRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);
  // 键盘贴合（2026-12-01 用户截图实证：输入框与键盘间缝隙大、聊天区被占满）：
  // 以 visualViewport 为准判键盘开合；开时去安全区底边占位、收头像区、
  // 聊天区滚到最新消息，输入框贴键盘上方无缝。站内键盘已下线（2026-12-01），
  // 现在只剩苹果系统键盘这一条路，布局由 App 层 vv 高度容器钉住（见 App.tsx
  // --one-vvh/.one-workspace-fixed），键盘弹起只缩聊天区，不顶飞整个界面。
  const [sysKbOpen, setSysKbOpen] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;
    const scrollToLatest = () => {
      const el = chatScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    const update = () => {
      const open = window.innerWidth < 1024 && window.innerHeight - vv.height > 140;
      setSysKbOpen((prev) => {
        if (open && !prev) {
          window.requestAnimationFrame(scrollToLatest);
          // 键盘升起动画约 300ms，动画落定后容器高度才是最终值，再补滚一次，
          // 避免最新消息被输入框/键盘挡住或界面跳一下（2026-12-01 用户实测要求）。
          window.setTimeout(scrollToLatest, 320);
        }
        return open;
      });
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const miniVideoSlotRef = useRef<HTMLDivElement>(null);
  const miniDockRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const urls = mediaObjectUrlsRef.current;
    return () => {
      urls.forEach((u) => {
        try { URL.revokeObjectURL(u); } catch {}
      });
      urls.clear();
    };
  }, []);
  const requestAbortRef = useRef<AbortController | null>(null);
  const browserSearchAbortRef = useRef<AbortController | null>(null);
  const browserSearchCacheRef = useRef(new Map<string, { results: WorkspaceSearchResult[]; at: number }>());
  const autoSearchedQueryRef = useRef('');
  const hubTtsAbortRef = useRef<AbortController | null>(null);
  const liveActiveRef = useRef(false);
  const livePhaseRef = useRef<'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'>('idle');
  const liveMutedRef = useRef(false);
  const liveWsRef = useRef<WebSocket | null>(null);
  // 安静形态（用户 2026-11-28 20:14 定版三形态之③）：小框视频真正在播时上报服务端，
  // 暂停主动问候/续说，用户开口叫它才回应；视频停了恢复正常。
  const watchingVideoNow = browserActivity?.kind === 'yt-video' && browserActivity.playerState === 1;
  const watchingVideoRef = useRef(false);
  watchingVideoRef.current = watchingVideoNow;
  useEffect(() => {
    const ws = liveWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        // 小浏览器真实状态随每轮 context 回传模型（第 1 批）：开没开/网址/加载完没/看得见没，
        // 模型据此说话，不许凭印象说已打开。
        ws.send(
          JSON.stringify({
            type: 'context',
            watchingVideo: watchingVideoNow,
            pageContext: collectLivePageContext({
              currentTab: 'aihub',
              theme: 'light',
              lang,
              isAuthenticated: true,
              memberNumber: memberNumber || undefined,
              miniBrowser: buildMiniBrowserState(),
            }),
          })
        );
      } catch {}
    }
    // 视频真播起来：清掉残留的「正在打开视频」动作标签，不等 30 秒兜底，
    // 免得头像在播视频时还被判成干活、侧身看电脑（用户 2026-11-28 20:57 截图）
    if (watchingVideoNow && /打开视频|Opening video/.test(liveActionLabelRef.current)) {
      emitLiveAction('');
    }
  }, [watchingVideoNow, browserActivity?.url, browserActivity?.loading, browserActivity?.kind, buildMiniBrowserState, lang, memberNumber]);
  const liveAudioRef = useRef<AudioLiveClient | null>(null);
  const liveEngineRef = useRef<'none' | 'gemini-live' | 'fallback'>('none');
  const liveSpeechRecRef = useRef<any>(null);
  const liveSpeechTimerRef = useRef<number | null>(null);
  // 兜底语音沉默主动问候（第 3 批）：非 Live 通道同样补上——AI 说完后用户沉默
  // 14–26 秒随机间隔主动聊一句，每轮 ≤2 次，用户一开口立刻取消，看视频时不触发。
  const hubProactiveTimerRef = useRef<number | null>(null);
  const hubProactiveCountRef = useRef(0);
  const clearHubProactiveTimer = () => {
    if (hubProactiveTimerRef.current) {
      window.clearTimeout(hubProactiveTimerRef.current);
      hubProactiveTimerRef.current = null;
    }
  };
  const armHubProactiveTimer = () => {
    clearHubProactiveTimer();
    if (hubProactiveCountRef.current >= 2) return;
    hubProactiveTimerRef.current = window.setTimeout(() => {
      hubProactiveTimerRef.current = null;
      if (!liveActiveRef.current || liveEngineRef.current !== 'fallback') return;
      if (watchingVideoRef.current) return;
      if (liveTurnBusyRef.current || isSpeakingRef.current) return;
      hubProactiveCountRef.current += 1;
      void handleSendRef
        .current(
          isZh
            ? '[系统提示（不要念出来）：用户有一会儿没说话了。请自然地主动聊一句，或者轻轻问一句他在干什么、想什么；一两句就好。只输出你要说的话本身。]'
            : '[System note (do not read aloud): The user has been quiet for a while. Naturally start a short chat or gently ask what they are up to — one or two sentences. Output only what you would say.]',
          undefined,
          { forceSpeak: true, proactive: true }
        )
        .then(() => armHubProactiveTimer());
    }, 14000 + Math.floor(Math.random() * 12000));
  };
  const liveSpeechBufferRef = useRef('');
  const liveRecorderStopRef = useRef<(() => void) | null>(null);
  // 防重复回复（2026-12-01）：handleSend 同步防重入——isLoading 是状态，
  // 同一 tick 内连点/回车+点击会双双通过检查，各发一轮、各回一条。
  const sendingRef = useRef(false);
  // 录音兜底防双开：两条录音循环同跑会把同一句话送两遍。
  const liveRecorderRunningRef = useRef(false);
  const liveInputMsgIdRef = useRef<string | null>(null);
  const liveOutputMsgIdRef = useRef<string | null>(null);
  const liveSuppressUntilRef = useRef(0);
  const liveBargeGuardUntilRef = useRef(0);
  const liveTurnBusyRef = useRef(false);
  const liveCheckIdleTimerRef = useRef<number | null>(null);
  const isSpeakingRef = useRef(false);
  livePhaseRef.current = livePhase;
  liveMutedRef.current = liveMuted;
  isSpeakingRef.current = isSpeaking;

  const [messages, setMessages] = useState<Message[]>(() => {
    const saved = loadAIConversationHistory('earth-one-ai-hub:v1', (value): value is Message =>
      !!value && typeof value === 'object' &&
      typeof (value as Message).id === 'string' &&
      ((value as Message).role === 'user' || (value as Message).role === 'assistant') &&
      typeof (value as Message).content === 'string' &&
      typeof (value as Message).timestamp === 'string'
    );
    return saved.filter((m) => m.id !== 'msg_welcome' && !m.id.startsWith('msg_init_'));
  });

  useEffect(() => {
    saveAIConversationHistory('earth-one-ai-hub:v1', messages);
    if (messages.length > 0) {
      setMuseThreads((prev) => upsertMuseThread(prev, sessionId, messages as any, capabilityMode, isZh));
    }
    const lastMsg = [...messages].reverse().find((m) => (m.content || '').trim().length > 0);
    const activeThread = museThreads.find((t) => t.id === sessionId);
    publishAiContinuity({
      threadId: sessionId,
      threadTitle: activeThread?.title || (isZh ? 'ONE AI 对话' : 'ONE AI Dialogue'),
      lastSnippet: (lastMsg?.content || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      spacesCount: personalSpaces.length,
      updatedAt: Date.now(),
    });
  }, [messages, sessionId, capabilityMode, isZh, personalSpaces.length]);

  // Hydrate Muse Spaces & Multi-Thread history from SQLite backend (/api/muse/*) when signed in
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [spacesRes, threadsRes] = await Promise.all([listMuseSpaces(), listMuseThreads()]);
        if (cancelled) return;
        if (spacesRes.ok && Array.isArray(spacesRes.data?.spaces)) {
          const serverSpaces = spacesRes.data.spaces as MusePersonalSpace[];
          if (serverSpaces.length > 0) {
            setPersonalSpaces((prev) => {
              const byId = new Map<string, MusePersonalSpace>();
              for (const s of serverSpaces) byId.set(s.id, s);
              for (const s of prev) {
                if (!byId.has(s.id)) byId.set(s.id, s);
              }
              const merged = [...byId.values()];
              savePersonalSpaces(merged);
              return merged;
            });
          }
        }
        if (threadsRes.ok && Array.isArray(threadsRes.data?.threads)) {
          const serverThreads = threadsRes.data.threads as MuseThread[];
          if (serverThreads.length > 0) {
            setMuseThreads((prev) => {
              const byId = new Map<string, MuseThread>();
              for (const t of serverThreads) byId.set(t.id, t);
              for (const t of prev) {
                const ex = byId.get(t.id);
                if (!ex || (t.updatedAt || 0) > (ex.updatedAt || 0)) byId.set(t.id, t);
              }
              const merged = [...byId.values()].sort((a, b) => {
                if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
                return (b.updatedAt || 0) - (a.updatedAt || 0);
              });
              saveMuseThreads(merged);
              return merged;
            });
          }
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced server-side sync for active Muse thread whenever messages settle
  useEffect(() => {
    if (!sessionId || messages.length === 0) return;
    const active = museThreads.find((t) => t.id === sessionId);
    if (!active) return;
    const timer = window.setTimeout(() => {
      void upsertMuseThreadBackend({
        id: active.id,
        title: active.title,
        preview: active.preview,
        mode: active.mode,
        pinned: Boolean(active.pinned),
        messages: active.messages,
        createdAt: active.createdAt,
        updatedAt: active.updatedAt,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [sessionId, messages.length, museThreads]);

  useEffect(() => {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    } catch {}
  }, [sessionId]);

  const fetchMemories = useCallback(async () => {
    setMemoryLoading(true);
    try {
      const profileKey = getAiProfileKey();
      const res = await fetch(`/api/ai/memories?profileKey=${encodeURIComponent(profileKey)}`, {
        headers: aiMemoryTokenHeaders(),
      });
      const d = await res.json().catch(() => null);
      if (d?.success && Array.isArray(d.memories)) {
        setMemories(d.memories);
      }
    } catch {
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMemories();
  }, [fetchMemories]);

  useEffect(() => {
    if (showMemoryDrawer) void fetchMemories();
  }, [showMemoryDrawer, fetchMemories]);

  useEffect(() => {
    fetch('/api/one-ai/quota')
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setIsAdmin(Boolean(d.isAdmin));
      })
      .catch(() => {});
  }, []);

  // 自主智能体工作台入口：后台未启用（404/失败）时整个入口不显示，零变化
  useEffect(() => {
    let cancelled = false;
    void getRuntimeHealth().then((res) => {
      if (!cancelled && res.ok) setAgentRuntimeEnabled(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionId || messages.length > 0) return;
    fetch(`/api/ai/sessions/${encodeURIComponent(sessionId)}/messages?profileKey=${encodeURIComponent(getAiProfileKey())}`, {
      headers: aiMemoryTokenHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.messages) && d.messages.length > 0) {
          setMessages(
            d.messages.map((m: any) => ({
              id: m.id,
              role: m.role === 'user' ? 'user' : 'assistant',
              content: m.content,
              model: m.model || 'ONE AI',
              timestamp: m.createdAt
                ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : isZh ? '历史' : 'History',
            }))
          );
        }
      })
      .catch(() => {});
  }, [isZh, sessionId, messages.length]);

  // 里程碑③：重连/重开后按 taskId 恢复任务进度（等确认则恢复确认卡，暂停则下轮自动续跑）
  useEffect(() => {
    let savedTaskId = '';
    try {
      savedTaskId = localStorage.getItem(TASK_STORAGE_KEY) || '';
    } catch {}
    if (!savedTaskId) return;
    fetch(`/api/ai/agent/task/${encodeURIComponent(savedTaskId)}?profileKey=${encodeURIComponent(getAiProfileKey())}`, {
      headers: aiMemoryTokenHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const task = d?.task;
        if (!task) return;
        if (task.status === 'waiting_confirm' && task.pendingConfirmation) {
          setUnfinishedTaskId(savedTaskId);
          setPendingTaskConfirm({
            taskId: savedTaskId,
            confirmToken: String(task.pendingConfirmation.confirmToken || ''),
            summary: String(task.pendingConfirmation.summary || ''),
            tool: String(task.pendingConfirmation.tool || ''),
          });
        } else if (task.status === 'paused' || task.status === 'failed' || task.status === 'running') {
          setUnfinishedTaskId(savedTaskId);
          setWorkPanel({
            query: String(task.intentSummary || '').slice(0, 80),
            steps: [isZh ? `上次的任务停在第 ${Number(task.stepCursor || 0)} 步，你说一声我就接着做` : `Last task paused at step ${Number(task.stepCursor || 0)} — say the word and I will continue`],
            results: [],
            done: false,
          });
        } else {
          try {
            localStorage.removeItem(TASK_STORAGE_KEY);
          } catch {}
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 伙伴 Agent 主动汇报（2026-12-01）：后台任务在用户离开界面时跑完，汇报已
  // 落盘；打开 AI 中心时拉取未投递汇报呈现为助手消息，呈现后 ack，打开期间
  // 每 20 秒轮询一次。每条按 id 只呈现一次，正文与已有消息完全相同的跳过
  // 呈现但照样 ack（防双回复，#349 铁律）。AIHub 未连通讯 /ws，故走拉取+轮询。
  const seenProactiveIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    const pullProactive = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await fetch(`/api/ai/proactive?profileKey=${encodeURIComponent(getAiProfileKey())}`, {
          headers: aiMemoryTokenHeaders(),
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const list = Array.isArray(data?.messages) ? data.messages : [];
        if (list.length === 0) return;
        const fresh = list.filter((m: any) => m?.id && !seenProactiveIdsRef.current.has(String(m.id)));
        for (const m of fresh) seenProactiveIdsRef.current.add(String(m.id));
        if (fresh.length > 0) {
          const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          setMessages((prev) => {
            const existingTexts = new Set(prev.map((p) => p.content.trim()));
            const additions = fresh
              .map((m: any) => ({
                id: `ai_proactive_msg_${String(m.id)}`,
                role: 'assistant' as const,
                content: stripAiTags(String(m.text || ''), false).trim() || String(m.text || '').trim(),
                model: 'ONE AI',
                timestamp: nowTime,
              }))
              .filter((a: any) => a.content && !existingTexts.has(a.content.trim()));
            return additions.length > 0 ? [...prev, ...additions] : prev;
          });
        }
        void fetch('/api/ai/proactive/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
          body: JSON.stringify({ ids: list.map((m: any) => String(m.id)), profileKey: getAiProfileKey() }),
        }).catch(() => {});
      } catch {}
    };
    void pullProactive();
    const timer = window.setInterval(() => void pullProactive(), 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = chatScrollRef.current;
    if (!el) return;
    if (streamingMessageId) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, isLoading, streamingMessageId]);

  useEffect(() => {
    if (!isLoading || !streamingMessageId) {
      setStreamingThinkingSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      const started = thinkingStartRef.current;
      if (started) {
        setStreamingThinkingSec(Math.max(0, (Date.now() - started) / 1000));
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [isLoading, streamingMessageId]);

  useEffect(() => {
    return () => {
      if (streamRafRef.current !== null) {
        window.cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
      }
    };
  }, []);

  const speakText = (text: string): Promise<void> => {
    unlockSteadyVoiceAudio();
    hubTtsAbortRef.current?.abort(); ttsGenRef.current += 1;
    hubTtsAbortRef.current = new AbortController();
    const signal = hubTtsAbortRef.current.signal;
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}

    const clean = stripAiTags(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!clean) return Promise.resolve();
    if (liveMutedRef.current) return Promise.resolve();
    setIsSpeaking(true);
    isSpeakingRef.current = true;
    const spokenText = clean.slice(0, 360);
    const analysis = analyzeDialogueEmotion('', spokenText);

    // 用户定版（2026-11-27）：全站只用谷歌声音，浏览器机械合成音兜底已移除（取不到声音就不出声）
    const playBrowserFallback = (): Promise<void> => Promise.resolve();

    return (async () => {
      try {
        const res = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: spokenText, lang: isZh ? 'zh' : 'en', voiceName: hubCompanionEdition.voiceName || 'Charon' }),
          signal,
        });
        if (res.ok && !signal.aborted) {
          const data = await res.json();
          if (data?.audioBase64 && !signal.aborted) {
            setSteadyVoiceText(spokenText);
            const played = await playNormalizedBase64Audio(
              data.audioBase64,
              data.mimeType || 'audio/wav',
              () => !signal.aborted
            );
            if (played) return;
          }
        }
      } catch {
        if (signal.aborted) return;
      }

      const phrases = buildExpressivePhrases(spokenText.slice(0, 260), analysis, 'audio');
      for (const p of phrases) {
        if (signal.aborted) return;
        try {
          const r = await fetch(`/api/ai/tts?text=${encodeURIComponent(p.text)}&lang=${isZh ? 'zh' : 'en'}&spd=5`, { signal });
          if (!r.ok) {
            await playBrowserFallback();
            return;
          }
          const buf = await r.arrayBuffer();
          setSteadyVoiceText(p.text);
          await playNormalizedArrayBuffer(buf, r.headers.get('content-type') || 'audio/mpeg', () => !signal.aborted);
        } catch {
          if (!signal.aborted) await playBrowserFallback();
          return;
        }
      }
    })().finally(() => {
      if (!signal.aborted) {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
      }
    });
  };

  // 提速（Boss 2026-11-30）：语音流水线。流式出字时按句切分，凑满一句就排队朗读，
  // 不等全文出完再合成（旧行为：全文到齐才开始 TTS，长回复首声慢十几秒）。
  // 段与段之间不互相打断（speakText 会 abort 前一段，故另起队列）；新一轮发送
  // 或用户叫停时 ttsGenRef 自增，旧队列全部作废。
  const ttsQueueRef = useRef<Promise<void>>(Promise.resolve());
  const ttsGenRef = useRef(0);
  const enqueueSpeakSegment = (text: string, gen: number) => {
    const clean = stripAiTags(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!clean || liveMutedRef.current) return;
    ttsQueueRef.current = ttsQueueRef.current.then(async () => {
      if (gen !== ttsGenRef.current) return;
      setIsSpeaking(true);
      isSpeakingRef.current = true;
      try {
        const res = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean.slice(0, 360), lang: isZh ? 'zh' : 'en', voiceName: hubCompanionEdition.voiceName || 'Charon' }),
        });
        if (gen !== ttsGenRef.current) return;
        if (res.ok) {
          const data = await res.json();
          if (data?.audioBase64 && gen === ttsGenRef.current) {
            setSteadyVoiceText(clean);
            await playNormalizedBase64Audio(data.audioBase64, data.mimeType || 'audio/wav', () => gen === ttsGenRef.current);
          }
        }
      } catch {}
    });
    const tail = ttsQueueRef.current;
    void tail.then(() => {
      if (gen === ttsGenRef.current && ttsQueueRef.current === tail) {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
      }
    });
  };

  const handleCopy = useCallback((id: string, text: string) => {
    try {
      const clean = parseThoughtAndAnswerRich(text).answer || sanitizeAiRichReply(text).trim();
      void navigator.clipboard.writeText(clean);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {}
  }, []);

  const handleSaveAssistantToFlashcard = useCallback((id: string, text: string) => {
    const clean = (parseThoughtAndAnswerRich(text).answer || sanitizeAiRichReply(text)).replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const firstLine = clean.split(/\n|。|\./)[0]?.trim() || clean.slice(0, 100);
    const hasArabic = /[\u0600-\u06FF]/.test(clean);
    saveBridgePhraseToSrsAndRecord({
      sourceText: firstLine.slice(0, 110),
      translatedText: clean.slice(0, 160),
      sourceLanguage: hasArabic ? 'ar' : isZh ? 'zh' : 'en',
      targetLanguage: isZh ? 'zh' : 'en',
      example: clean.slice(0, 180),
      mode: 'aihub',
    });
    setSavedFlashcardId(id);
    window.setTimeout(() => setSavedFlashcardId((prev) => (prev === id ? null : prev)), 2200);
  }, [isZh]);

  const handleAbort = () => {
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
    setIsLoading(false);
    setStreamingMessageId(null);
    emitLiveAction('');
  };

  // 发图前先压缩：手机原图动不动好几 MB，原样 base64 发过去会超服务端上限被静默丢弃
  // （AI 还会说「你没发图」）。统一缩到最长边 1600px、JPEG 0.82，单张控制在 ~1MB 内再发。
  const compressImageFile = async (file: File): Promise<string | null> => {
    const rawDataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!rawDataUrl) return null;
    // 小图（<700KB）原样发，不折腾画质
    if (file.size <= 700_000 && file.type !== 'image/heic' && file.type !== 'image/heif') return rawDataUrl;
    try {
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = rawDataUrl;
      });
      if (!img || !img.naturalWidth) return rawDataUrl.length <= 5_500_000 ? rawDataUrl : null;
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return rawDataUrl.length <= 5_500_000 ? rawDataUrl : null;
      ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/jpeg', 0.82);
      return out.length <= 5_500_000 ? out : null;
    } catch {
      return rawDataUrl.length <= 5_500_000 ? rawDataUrl : null;
    }
  };

  const showAttachmentNotice = (msg: string) => {
    setAttachmentNotice(msg);
    window.setTimeout(() => {
      setAttachmentNotice((curr) => (curr === msg ? null : curr));
    }, 3600);
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error || new Error('read failed'));
      reader.readAsDataURL(file);
    });

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const textExtRe = /\.(txt|md|markdown|csv|tsv|json|js|jsx|ts|tsx|py|html|htm|css|scss|sql|yaml|yml|xml|sh|bash|log|env\.example|ini|toml|rb|go|rs|java|c|cpp|h|swift|kt)$/i;
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) {
        if (file.size > 15_000_000) {
          showAttachmentNotice(isZh ? `图片「${file.name}」超过 15MB 限制` : `Image "${file.name}" exceeds 15MB limit`);
          continue;
        }
        const dataUrl = await compressImageFile(file);
        if (dataUrl) setAttachedImages((prev) => (prev.length < 4 ? [...prev, dataUrl] : prev));
        continue;
      }
      if (file.type.startsWith('video/')) {
        if (file.size > 18_000_000) {
          showAttachmentNotice(isZh ? `视频「${file.name}」超过 18MB 限制` : `Video "${file.name}" exceeds 18MB limit`);
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const previewUrl = URL.createObjectURL(file);
          mediaObjectUrlsRef.current.add(previewUrl);
          if (dataUrl) {
            setAttachedMedia((prev) =>
              prev.length < 4
                ? [...prev, { kind: 'video', name: file.name, size: file.size, mimeType: file.type || 'video/mp4', dataUrl, previewUrl }]
                : prev
            );
          }
        } catch {}
        continue;
      }
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (file.size > 12_000_000) {
          showAttachmentNotice(isZh ? `文件「${file.name}」超过 12MB 限制` : `File "${file.name}" exceeds 12MB limit`);
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          if (dataUrl) {
            setAttachedMedia((prev) =>
              prev.length < 4
                ? [...prev, { kind: 'document', name: file.name, size: file.size, mimeType: 'application/pdf', dataUrl }]
                : prev
            );
          }
        } catch {}
        continue;
      }
      if (file.type.startsWith('text/') || textExtRe.test(file.name) || file.type === 'application/json') {
        if (file.size > 2_000_000) {
          showAttachmentNotice(isZh ? `文件「${file.name}」超过 2MB 文本限制` : `Text file "${file.name}" exceeds 2MB limit`);
          continue;
        }
        try {
          const rawText = await file.text();
          const trimmed = rawText.slice(0, 48_000);
          setAttachedDocs((prev) =>
            prev.length < 4 ? [...prev, { name: file.name, size: file.size, content: trimmed }] : prev
          );
        } catch {}
      }
    }
  };

  const navigateMiniBrowser = useCallback(async (rawInput: string, openDock = true) => {
    const parsed = normalizeUserBrowserInput(rawInput);
    if (openDock) {
      // 呈现定版（2026-11-28 用户再确认，桌面手机一致）：AI 打开网页/播视频只在聊天流里出小框，
      // 右侧停靠面板不许自动弹出；只有用户点小框才展开（小浏览器本体保持挂载，搜索/播放照常进行）。
      setWorkspaceTab('browser');
      (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = true;
    }
    if (parsed.url) {
      const nextUrl = parsed.url;
      // 状态行：真在打开页面/视频时显示，交给小浏览器加载后清掉（不假装还在打开）
      const openLabel = /youtube|youtu\.be|bilibili/i.test(nextUrl)
        ? isZh
          ? '正在打开视频…'
          : 'Opening video…'
        : isZh
          ? '正在打开网页…'
          : 'Opening page…';
      emitLiveAction(openLabel);
      // 不再 2.5 秒无条件清掉：页面加载常要好几秒，清早了状态行就假装没事干。
      // 真实加载状态由小浏览器上报（browserActivity.loading），这里只留 30 秒防卡死兜底。
      if (activityClearTimerRef.current) window.clearTimeout(activityClearTimerRef.current);
      activityClearTimerRef.current = window.setTimeout(() => {
        if (liveActionLabelRef.current === openLabel) emitLiveAction('');
      }, 30000);
      setBrowserUrl(nextUrl);
      setBrowserSearchQuery('');
      // 无痕标签不记历史（Dock 在 window 上打标记，学 Chrome 无痕窗口不留痕）
      const inPrivateTab = Boolean((window as unknown as { __eoBrowserPrivateTab?: boolean }).__eoBrowserPrivateTab);
      if (!inPrivateTab) {
        setBrowserHistory((prev) => {
          const sliced = browserHistoryIdx >= 0 ? prev.slice(0, browserHistoryIdx + 1) : [];
          if (sliced[sliced.length - 1] === nextUrl) return sliced;
          const next = [...sliced, nextUrl].slice(-25);
          setBrowserHistoryIdx(next.length - 1);
          return next;
        });
      }
      return;
    }
    if (parsed.query) {
      const q = parsed.query;
      setBrowserUrl('');
      setBrowserSearchQuery(q);
      // 同一关键词 5 分钟内搜过就直接用缓存结果，不再重复请求
      const cacheKey = `${isZh ? 'zh' : 'en'}|${q.toLowerCase()}`;
      const cachedSearch = browserSearchCacheRef.current.get(cacheKey);
      if (cachedSearch && Date.now() - cachedSearch.at < 5 * 60 * 1000) {
        setBrowserSearchResults(cachedSearch.results);
        setBrowserSearching(false);
        return;
      }
      // 新搜索取消上一次还没回来的旧搜索，避免结果串台
      browserSearchAbortRef.current?.abort();
      const searchAbort = new AbortController();
      browserSearchAbortRef.current = searchAbort;
      setBrowserSearching(true);
      const searchLabel = isZh ? `正在搜索「${q.slice(0, 24)}」…` : `Searching "${q.slice(0, 24)}"…`;
      emitLiveAction(searchLabel);
      try {
        const res = await fetch(
          apiUrl(`/api/browser/search?q=${encodeURIComponent(q)}&lang=${isZh ? 'zh' : 'en'}`),
          { signal: searchAbort.signal }
        );
        const data = await res.json().catch(() => null);
        if (searchAbort.signal.aborted) return;
        if (data?.success && Array.isArray(data.results)) {
          const mapped = data.results.map((r: any) => ({
            title: String(r.title || r.url || ''),
            url: String(r.url || ''),
            snippet: typeof r.snippet === 'string' ? r.snippet : '',
          })).filter((r: WorkspaceSearchResult) => /^https?:\/\//i.test(r.url));
          browserSearchCacheRef.current.set(cacheKey, { results: mapped, at: Date.now() });
          setBrowserSearchResults(mapped);
        } else {
          setBrowserSearchResults([]);
        }
      } catch {
        if (!searchAbort.signal.aborted) setBrowserSearchResults([]);
      } finally {
        if (!searchAbort.signal.aborted) {
          setBrowserSearching(false);
          if (liveActionLabelRef.current === searchLabel) emitLiveAction('');
        }
      }
    }
  }, [browserHistoryIdx, isZh]);
  miniBrowserNavRef.current = navigateMiniBrowser;

  // open_browser 工具（文字+语音）在 AI 中心内真打开：此前只有悬浮伙伴监听 eo-open-browser，
  // AI 中心全屏里没人接，工具说了「已打开」其实没打开。现在 AI 中心自己的小浏览器接住。
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (typeof detail.url === 'string' && detail.url) {
        void miniBrowserNavRef.current(detail.url, true);
        // 带 requestId 的打开请求（悬浮伙伴/文字工具走 oneAgentController）要等真回执：
        // 页面真加载+可见才回 eo-open-ack ok:true，超时回 ok:false，不许派发即成功。
        if (typeof detail.requestId === 'string' && detail.requestId) {
          const requestId = detail.requestId;
          void waitForMiniBrowserAck(20000).then((ack) => {
            window.dispatchEvent(
              new CustomEvent('eo-open-ack', {
                detail: { requestId, ok: ack.ok, visible: ack.visible, url: ack.url, title: ack.title, note: ack.reason || '' },
              })
            );
          });
        }
      }
    };
    window.addEventListener('eo-open-browser', onOpen as EventListener);
    return () => window.removeEventListener('eo-open-browser', onOpen as EventListener);
  }, [waitForMiniBrowserAck]);

  // close_browser 工具（文字+语音）：用户说关就真关——收起工作台、清掉页面（视频随之停）。
  const workspaceOpenRef = useRef(false);
  workspaceOpenRef.current = workspaceOpen;
  const browserUrlRef = useRef('');
  browserUrlRef.current = browserUrl;
  useEffect(() => {
    const onClose = () => {
      setWorkspaceOpen(false);
      setWorkspaceExpanded(false);
      setBrowserUrl('');
      setBrowserActivity(null);
      (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = false;
    };
    window.addEventListener('eo-close-browser', onClose as EventListener);
    return () => window.removeEventListener('eo-close-browser', onClose as EventListener);
  }, []);

  // 小浏览器活动同步 → 聊天流小框（真实状态，不谎报）
  useEffect(() => {
    const onActivity = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.kind === 'none') {
        setBrowserActivity(null);
        return;
      }
      if (typeof d.kind === 'string' && d.kind) {
        setBrowserActivity((prev) => ({ ...(prev || {}), ...d }));
      }
    };
    window.addEventListener('eo-browser-activity', onActivity as EventListener);
    return () => window.removeEventListener('eo-browser-activity', onActivity as EventListener);
  }, []);

  // 小框真画面：把 Dock 本体（compact，只剩播放器）每帧贴到聊天流槽位的位置上。
  // 只改容器 CSS 位置/裁剪，iframe 本身不动 → 展开/收起不断播、不重载。
  useEffect(() => {
    if (!miniVideoActive) return;
    let raf = 0;
    const sync = () => {
      const slot = miniVideoSlotRef.current;
      const dock = miniDockRef.current;
      const split = splitContainerRef.current;
      if (dock) {
        if (!slot || !split) {
          dock.style.visibility = 'hidden';
        } else {
          const r = slot.getBoundingClientRect();
          const c = split.getBoundingClientRect();
          const s = chatScrollRef.current?.getBoundingClientRect();
          if (r.width < 10 || r.height < 10) {
            dock.style.visibility = 'hidden';
          } else {
            dock.style.left = `${r.left - c.left}px`;
            dock.style.top = `${r.top - c.top}px`;
            dock.style.width = `${r.width}px`;
            dock.style.height = `${r.height}px`;
            if (s) {
              const ix1 = Math.max(r.left, s.left);
              const iy1 = Math.max(r.top, s.top);
              const ix2 = Math.min(r.right, s.right);
              const iy2 = Math.min(r.bottom, s.bottom);
              if (ix2 <= ix1 || iy2 <= iy1) {
                dock.style.visibility = 'hidden';
              } else {
                dock.style.visibility = 'visible';
                dock.style.clipPath = `inset(${iy1 - r.top}px ${r.right - ix2}px ${r.bottom - iy2}px ${ix1 - r.left}px round 16px)`;
              }
            } else {
              dock.style.visibility = 'visible';
              dock.style.clipPath = 'inset(0 round 16px)';
            }
          }
        }
      }
      raf = window.requestAnimationFrame(sync);
    };
    raf = window.requestAnimationFrame(sync);
    return () => {
      window.cancelAnimationFrame(raf);
      const dock = miniDockRef.current;
      if (dock) {
        dock.style.left = '';
        dock.style.top = '';
        dock.style.width = '';
        dock.style.height = '';
        dock.style.clipPath = '';
        dock.style.visibility = '';
      }
    };
  }, [miniVideoActive]);

  // 把工作台本体贴到聊天流小框占位上：滚动/缩放/新消息/键盘弹起都跟上
  useEffect(() => {
    if (workspaceOpen || !browserActivity) return;
    let raf = 0;
    const measure = () => {
      const el = miniBoxRef.current;
      if (!el) return;
      // 占位框高度强制按比例定死：只靠 CSS aspect-ratio 在 Safari 的 flex 列里会塌陷
      // 成一条扁带（2026-11-28 实测）。每次量之前先按宽度×比例把高度写死，
      // 横屏 16:9、竖屏 9:16（竖屏高度封顶 72vh），任何浏览器都不塌。
      const portrait = Boolean(browserActivity?.shorts);
      const w = el.clientWidth;
      if (w > 0) {
        let h = portrait ? (w * 16) / 9 : (w * 9) / 16;
        if (portrait) h = Math.min(h, window.innerHeight * 0.72);
        const targetH = `${Math.round(h)}px`;
        if (el.style.height !== targetH) el.style.height = targetH;
      }
      const r = el.getBoundingClientRect();
      // 小框本体是 fixed 定位，必须裁剪在聊天滚动区内：占位滚出滚动区上沿时
      // 不能压到滚动区外面的夫妻聊天面板按钮上（2026-11-28 实测遮挡）。
      // 用 clip-path 裁剪、绝不缩高——缩高会把播放器压成扁带（同日实测）。
      const s = chatScrollRef.current?.getBoundingClientRect();
      let visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
      let clipPath = 'inset(0 round 16px)';
      if (s) {
        const ix1 = Math.max(r.left, s.left);
        const iy1 = Math.max(r.top, s.top);
        const ix2 = Math.min(r.right, s.right);
        const iy2 = Math.min(r.bottom, s.bottom);
        if (ix2 <= ix1 || iy2 <= iy1) visible = false;
        else clipPath = `inset(${Math.max(0, iy1 - r.top)}px ${Math.max(0, r.right - ix2)}px ${Math.max(0, r.bottom - iy2)}px ${Math.max(0, ix1 - r.left)}px round 16px)`;
      }
      setMiniBoxRect((prev) =>
        prev &&
        Math.abs(prev.left - r.left) < 0.5 &&
        Math.abs(prev.top - r.top) < 0.5 &&
        Math.abs(prev.width - r.width) < 0.5 &&
        Math.abs(prev.height - r.height) < 0.5 &&
        prev.visible === visible &&
        prev.clipPath === clipPath
          ? prev
          : { left: r.left, top: r.top, width: r.width, height: r.height, visible, clipPath }
      );
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    measure();
    const timer = window.setInterval(measure, 400);
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
    };
  }, [workspaceOpen, browserActivity]);

  // 真关小浏览器：收起工作台并清掉页面（视频随之停）；与「收起回小框继续播」区分
  const closeMiniBrowserFully = () => {
    setWorkspaceOpen(false);
    setWorkspaceExpanded(false);
    setBrowserUrl('');
    setBrowserActivity(null);
    (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = false;
  };

  const handleBrowserBack = useCallback(() => {
    if (browserHistoryIdx <= 0) return;
    const nextIdx = browserHistoryIdx - 1;
    setBrowserHistoryIdx(nextIdx);
    setBrowserUrl(browserHistory[nextIdx] || '');
  }, [browserHistory, browserHistoryIdx]);

  const handleBrowserForward = useCallback(() => {
    if (browserHistoryIdx < 0 || browserHistoryIdx >= browserHistory.length - 1) return;
    const nextIdx = browserHistoryIdx + 1;
    setBrowserHistoryIdx(nextIdx);
    setBrowserUrl(browserHistory[nextIdx] || '');
  }, [browserHistory, browserHistoryIdx]);

  const handleBrowserHome = useCallback(() => {
    setBrowserUrl('');
    setBrowserSearchQuery('');
    setBrowserSearchResults([]);
  }, []);

  // AI 操控小浏览器导航（control_browser 工具）：后退/前进/主页真执行并回执，
  // 没历史可退时如实回失败，不许假报已操控。refresh 由小浏览器本体接住。
  useEffect(() => {
    const onControl = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const action = String(d.action || '');
      if (!['back', 'forward', 'home'].includes(action)) return;
      const ack = (ok: boolean, note: string) =>
        window.dispatchEvent(new CustomEvent('eo-control-ack', { detail: { requestId: String(d.requestId || ''), ok, note } }));
      if (action === 'back') {
        if (browserHistoryIdx <= 0) ack(false, '已经是最早打开的页面了，没法再后退');
        else {
          handleBrowserBack();
          ack(true, '已后退到上一页');
        }
      } else if (action === 'forward') {
        if (browserHistoryIdx < 0 || browserHistoryIdx >= browserHistory.length - 1) ack(false, '没有下一页可以前进');
        else {
          handleBrowserForward();
          ack(true, '已前进到下一页');
        }
      } else {
        handleBrowserHome();
        ack(true, '已回到小浏览器主页');
      }
    };
    window.addEventListener('eo-browser-control', onControl as EventListener);
    return () => window.removeEventListener('eo-browser-control', onControl as EventListener);
  }, [browserHistory, browserHistoryIdx, handleBrowserBack, handleBrowserForward, handleBrowserHome]);

  const handleSaveCodeBlockToComputer = useCallback(async (code: string, codeLang: string) => {
    const ext = guessExtFromCodeLang(codeLang);
    const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const fileName = `snippet-${stamp}.${ext}`;
    try {
      const res = await fetch(apiUrl('/api/ai/files'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fileName,
          content: code,
          profileKey: getAiProfileKey(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success && data.file?.name) {
        setActiveFileName(data.file.name);
        setFileRefreshTick((t) => t + 1);
        setWorkspaceOpen(true);
        setWorkspaceTab('computer');
      }
    } catch {}
  }, []);

  const applyWorkspaceAction = useCallback((action?: AIWorkspaceAction, sources?: AIResearchSource[]) => {
    if (action?.createdFile?.name) {
      // 不自动弹面板：聊天里有文件卡，用户点「小电脑打开」才展开
      setActiveFileName(action.createdFile.name);
      setFileRefreshTick((t) => t + 1);
      setWorkspaceTab('computer');
    }
    if (action?.openUrl) {
      void navigateMiniBrowser(action.openUrl, !action?.createdFile?.name);
    } else if (action?.searchQuery) {
      if (Array.isArray(sources) && sources.length > 0) {
        setBrowserSearchQuery(action.searchQuery);
        setBrowserSearchResults(sources.map((s) => ({ title: s.title, url: s.url })));
        // 直接把 AI 读过的第一个来源页面打开在小浏览器里，用户能亲眼看到它看了什么
        if (!action?.createdFile?.name) {
          void navigateMiniBrowser(sources[0].url, true);
        }
      } else if (autoSearchedQueryRef.current !== action.searchQuery) {
        void navigateMiniBrowser(action.searchQuery, !action?.createdFile?.name);
      } else if (!action?.createdFile?.name) {
        setWorkspaceTab('browser');
      }
    }
  }, [navigateMiniBrowser]);

  const handleSend = async (
    overrideText?: string,
    overrideMode?: AiCapabilityMode,
    // proactive（第 3 批）：兜底语音沉默主动问候——系统指令只发给模型，不冒充用户气泡
    options?: {
      forceSpeak?: boolean;
      displayText?: string;
      proactive?: boolean;
      skipAppendUserMsg?: boolean;
      replaceAssistantId?: string;
      historyOverride?: Message[];
    }
  ): Promise<string> => {
    const textToSend = (overrideText ?? promptInput).trim();
    const imagesToSend = overrideText ? [] : attachedImages;
    const docsToSend = overrideText ? [] : attachedDocs;
    const mediaToSend = overrideText ? [] : attachedMedia;
    const activeMode = overrideMode || capabilityMode;
    if ((!textToSend && imagesToSend.length === 0 && docsToSend.length === 0 && mediaToSend.length === 0) || isLoading) return '';
    // 同步防重入：一轮没回完绝不并发第二轮（防「问一句回两条」）
    if (sendingRef.current) return '';
    sendingRef.current = true;
    if (!overrideText) {
      setPromptInput('');
      setAttachedImages([]);
      setAttachedDocs([]);
      setAttachedMedia([]);
      if (inputRef.current) inputRef.current.style.height = 'auto';
    }
    const docsContextBlock =
      docsToSend.length > 0
        ? `\n\n${docsToSend
            .map(
              (d) =>
                `[Attached File: ${d.name} (${Math.max(1, Math.round(d.size / 1024))}KB)]\n\`\`\`\n${d.content}\n\`\`\``
            )
            .join('\n\n')}`
        : '';
    const effectivePromptText =
      (textToSend ||
        (docsToSend.length > 0
          ? isZh
            ? '请阅读并分析我发送的文档内容，给出清晰的重点总结和建议。'
            : 'Please read and analyze the attached document(s) and summarize the key takeaways.'
          : mediaToSend.some((m) => m.kind === 'video')
            ? isZh
              ? '请观看并详细分析我上传的视频内容。'
              : 'Please watch and analyze the attached video.'
            : mediaToSend.length > 0
              ? isZh
                ? '请阅读并分析我上传的文件内容。'
                : 'Please analyze the attached file.'
              : '')) + docsContextBlock;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      // 内部指令（如读页提炼全文）只许内部传递：气泡只显示人话 displayText
      content:
        options?.displayText ||
        textToSend ||
        (docsToSend.length > 0
          ? isZh
            ? `请帮我阅读并分析 ${docsToSend.map((d) => d.name).join('、')}`
            : `Please analyze ${docsToSend.map((d) => d.name).join(', ')}`
          : isZh
            ? '[已发送图片]'
            : '[Image attached]'),
      images: imagesToSend.length > 0 ? imagesToSend : undefined,
      videos: mediaToSend.filter((m) => m.kind === 'video').length > 0
        ? mediaToSend.filter((m) => m.kind === 'video').map((m) => ({ name: m.name, size: m.size, previewUrl: m.previewUrl }))
        : undefined,
      files:
        docsToSend.length > 0 || mediaToSend.some((m) => m.kind === 'document')
          ? [
              ...docsToSend.map((d) => ({ name: d.name, size: d.size })),
              ...mediaToSend.filter((m) => m.kind === 'document').map((d) => ({ name: d.name, size: d.size })),
            ]
          : undefined,
      mode: activeMode,
      timestamp: nowTime,
    };

    const modePrefixMap: Record<AiCapabilityMode, string> = {
      general: '',
      deep: isZh ? '请进行深度思考并给出结构化、可执行的结论：\n' : 'Think deeply and provide a structured, actionable answer:\n',
      research: isZh ? '请结合最新联网检索结果给出有明确来源的调研结论：\n' : 'Research online and provide a well-sourced synthesis:\n',
      code: isZh ? '请作为资深架构师给出严谨的技术方案与可运行代码（若需直接保存成文件请附带 [[CREATE_FILE:文件名]]...[[/CREATE_FILE]]）：\n' : 'Act as a senior architect and provide rigorous production code (include [[CREATE_FILE:filename]]...[[/CREATE_FILE]] when saving to workspace):\n',
      translate: isZh ? '请进行高质量翻译/润色，并在需要时解释关键用词：\n' : 'Provide high-quality translation/polish and explain key wording when needed:\n',
      browser: isZh ? '请使用云端真浏览器真实打开网页完成任务，并把看到的内容和截图带回来：\n' : 'Use the cloud real browser to actually open web pages and bring back what you saw with screenshots:\n',
    };
    const promptPrefix = modePrefixMap[activeMode];

    const isExplicitRealBrowserRequest = /(真浏览器|云端浏览器|云端真浏览器)/.test(textToSend);
    const looksLikeWebTask =
      !isExplicitRealBrowserRequest &&
      (activeMode === 'research' ||
        activeMode === 'browser' ||
        /(https?:\/\/|查一下|查一查|搜一下|搜索|上网|打开浏览器|小浏览器|打开百度|打开知乎|打开维基|打开github|最新|新闻|帮我找|调研)/i.test(textToSend));
    if (looksLikeWebTask) {
      const autoQuery = extractSearchQueryFromText(textToSend);
      const firstStep = isZh
        ? `正在小浏览器里搜索「${autoQuery.slice(0, 40)}」…`
        : `Searching "${autoQuery.slice(0, 40)}" in the mini browser…`;
      emitLiveAction(firstStep);
      setWorkPanel({
        query: (options?.displayText || textToSend).slice(0, 80),
        steps: [firstStep],
        results: [],
        done: false,
      });
      // 不用等用户说「打开浏览器」：查资料类任务直接弹出小浏览器，在里面真实搜索、打开页面
      const urlInText = textToSend.match(/https?:\/\/[^\s"'<>，。]+/i)?.[0];
      autoSearchedQueryRef.current = autoQuery;
      void navigateMiniBrowser(urlInText || autoQuery, true);
    }

    const priorMessages = (options?.historyOverride ?? messages).slice(-16);
    if (!options?.proactive && !options?.skipAppendUserMsg) {
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
      setMessages((prev) => [...prev, userMsg]);
    } else if (!options?.proactive) {
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
    }
    setIsLoading(true);
    let activeStreamId: string | null = null;
    const abortCtrl = new AbortController();
    requestAbortRef.current = abortCtrl;
    const idempotencyKey = `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    // 里程碑③：有未完成任务（暂停/等确认）就带回同一 taskId 续跑，否则新建任务 id
    const taskIdForSend = unfinishedTaskId || createAgentTaskId();
    try {
      localStorage.setItem(TASK_STORAGE_KEY, taskIdForSend);
    } catch {}
    try {
      const payload: any = {
        prompt: `${promptPrefix}${effectivePromptText || (isZh ? '请分析这张图片的内容。' : 'Please analyze this image.')}`,
        sessionId,
        taskId: taskIdForSend,
        channel: options?.forceSpeak ? 'voice' : 'hub',
        profileKey: getAiProfileKey(),
        modelId: 'one-ai',
        mode: activeMode === 'deep' ? 'reasoning' : activeMode,
        privacyMode: strictPrivacyMode ? 'strict_zdr' : 'standard',
        idempotencyKey,
        // 真实页面上下文：必须带 isAuthenticated/memberNumber，否则服务端会误判用户还在登录界面
        pageContext: {
          ...collectLivePageContext({
            currentTab: 'aihub',
            theme: 'light',
            lang,
            isAuthenticated: true,
            memberNumber: memberNumber || undefined,
            music: player
              ? {
                  isPlaying: player.state.isPlaying,
                  title: player.currentTrack?.title,
                  artist: player.currentTrack?.artist,
                  volume: Math.round((player.state.volume ?? 0.8) * 100),
                  muted: player.state.muted,
                }
              : undefined,
          }),
          capabilityMode: activeMode,
          miniBrowser: buildMiniBrowserState(),
          activeBrowserUrl: browserUrl || undefined,
          activeComputerFile: activeFileName || undefined,
        },
        history: priorMessages.map((m) => ({ role: m.role, content: m.content })),
        attachments: [
          ...imagesToSend.map((img) => ({ type: 'image_url', imageUrl: img })),
          ...mediaToSend.map((m) => ({ type: 'media_url', mediaUrl: m.dataUrl, mimeType: m.mimeType, name: m.name })),
        ],
        stream: true,
      };
      const requestStartMs = Date.now();
      thinkingStartRef.current = requestStartMs;
      setStreamingThinkingSec(0);
      let measuredThinkingMs: number | undefined;

      const streamTimeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      // ONE NEXT §6.3：每轮发送前清空结构化时间线
      liveTimelineRef.current = [];
      livePlanRef.current = undefined;
      setLiveTimeline([]);
      setLivePlan(undefined);

      const isRegenerating = Boolean(options?.replaceAssistantId);
      if (isRegenerating && options?.replaceAssistantId) {
        activeStreamId = options.replaceAssistantId;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== activeStreamId) return m;
            const existingVersions: AiMessageVersion[] =
              Array.isArray(m.versions) && m.versions.length > 0
                ? [...m.versions]
                : [
                    {
                      content: m.content,
                      model: m.model,
                      timestamp: m.timestamp,
                      tokens: m.tokens,
                      recalledMemories: m.recalledMemories,
                      sources: m.sources,
                      createdFile: m.createdFile,
                      savedCount: m.savedCount,
                      movies: m.movies,
                      mediaPlayer: m.mediaPlayer,
                      images: m.images,
                      timeline: m.timeline,
                      timelinePlan: m.timelinePlan,
                      orchestratorSubtasks: m.orchestratorSubtasks,
                      thinkingMs: m.thinkingMs,
                      followUps: m.followUps,
                    },
                  ];
            const draftVersion: AiMessageVersion = {
              content: '',
              model: 'ONE AI',
              timestamp: streamTimeLabel,
            };
            const nextVersions = [...existingVersions, draftVersion];
            return {
              ...m,
              content: '',
              sources: undefined,
              createdFile: undefined,
              movies: undefined,
              mediaPlayer: undefined,
              images: undefined,
              timeline: undefined,
              timelinePlan: undefined,
              orchestratorSubtasks: undefined,
              thinkingMs: undefined,
              followUps: undefined,
              timestamp: streamTimeLabel,
              versions: nextVersions,
              activeVersionIndex: nextVersions.length - 1,
            };
          })
        );
      } else {
        activeStreamId = `ai_${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          { id: activeStreamId!, role: 'assistant', content: '', model: 'ONE AI', mode: activeMode, timestamp: streamTimeLabel },
        ]);
      }
      // 占位气泡建好就立刻标记为流式目标（2026-12-02 双气泡根因修复）：
      // 此前只在首个 delta 到达时才 setStreamingMessageId，首字等待期间
      // 占位气泡与独立状态卡同时渲染，用户看到两个「正在思考…」。
      setStreamingMessageId(activeStreamId);

      // Multi-Agent Contemplating Mode: dispatch directly to real /api/agent-orchestrator/run
      // and gracefully fall back to normal /api/one-ai/chat (deep) if unauthenticated or unavailable.
      if (
        contemplatingMode &&
        !overrideMode &&
        !options?.proactive &&
        imagesToSend.length === 0 &&
        docsToSend.length === 0 &&
        textToSend.length >= 2
      ) {
        emitLiveAction(
          isZh
            ? '多智能体并行拆解与协作中…'
            : 'Multi-agent team contemplating & executing…'
        );
        // 进度回传（2026-12-04）：预生成 runId，POST 执行期间并行轮询
        // GET /runs/:id，把每个子任务的实时状态刷进气泡折叠卡，不再干等全部跑完
        const clientRunId = `orch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        let orchPollTimer: ReturnType<typeof setInterval> | null = null;
        const stopOrchPoll = () => {
          if (orchPollTimer) {
            clearInterval(orchPollTimer);
            orchPollTimer = null;
          }
        };
        orchPollTimer = setInterval(() => {
          void (async () => {
            try {
              const runRes = await getOrchestratorRun(clientRunId);
              if (!runRes.ok) return;
              const liveSubtasks = Array.isArray(runRes.data?.subtasks) ? runRes.data.subtasks : [];
              if (liveSubtasks.length === 0) return;
              const liveNormalized: MuseSubtaskInfo[] = liveSubtasks.map((st: any, idx: number) => ({
                id: String(st?.id || `sub_${idx}`),
                role: String(st?.role || 'worker'),
                title: String(st?.title || `Subtask ${idx + 1}`),
                status: String(st?.status || 'pending'),
                summary: typeof st?.summary === 'string' ? st.summary : undefined,
                error: typeof st?.error === 'string' ? st.error : undefined,
              }));
              const doneCount = liveNormalized.filter((s) => s.status === 'completed' || s.status === 'failed' || s.status === 'skipped').length;
              emitLiveAction(
                isZh
                  ? `多智能体协作中：${doneCount}/${liveNormalized.length} 个子任务已完成…`
                  : `Multi-agent working: ${doneCount}/${liveNormalized.length} subtasks done…`
              );
              setMessages((prev) =>
                prev.map((m) => (m.id === activeStreamId ? { ...m, orchestratorSubtasks: liveNormalized } : m))
              );
            } catch {}
          })();
        }, 2000);
        const orchRes = await runOrchestratorTask({
          goal: textToSend,
          sessionId,
          lang: isZh ? 'zh' : 'en',
          maxSubtasks: 5,
          runId: clientRunId,
        }).finally(stopOrchPoll);
        if (orchRes.ok && orchRes.data?.report) {
          const rawSubtasks = Array.isArray(orchRes.data.subtasks) ? orchRes.data.subtasks : [];
          const normalizedSubtasks: MuseSubtaskInfo[] = rawSubtasks.map((st: any, idx: number) => ({
            id: String(st?.id || `sub_${idx}`),
            role: String(st?.role || 'worker'),
            title: String(st?.title || st?.goal || `Subtask ${idx + 1}`),
            status: String(st?.status || 'completed'),
            summary: typeof st?.summary === 'string'
              ? st.summary
              : typeof st?.output === 'string'
                ? st.output.slice(0, 260)
                : undefined,
            error: typeof st?.error === 'string' ? st.error : undefined,
          }));
          const finalReport = sanitizeAiRichReply(String(orchRes.data.report)).trim();
          const orchThinkingMs = Math.max(100, Date.now() - requestStartMs);
          thinkingStartRef.current = null;
          const orchFollowUps = generateContextualFollowUps(textToSend, finalReport, undefined, 'deep', isZh);
          const orchModel = isZh ? 'ONE AI · 多智能体协同' : 'ONE AI · Multi-Agent';
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== activeStreamId) return m;
              const nextVersions =
                Array.isArray(m.versions) && m.versions.length > 0
                  ? m.versions.map((v, vIdx) =>
                      vIdx === (m.activeVersionIndex ?? m.versions!.length - 1)
                        ? {
                            ...v,
                            content: finalReport,
                            model: orchModel,
                            orchestratorSubtasks: normalizedSubtasks,
                            thinkingMs: orchThinkingMs,
                            followUps: orchFollowUps,
                          }
                        : v
                    )
                  : m.versions;
              return {
                ...m,
                content: finalReport,
                mode: 'deep',
                model: orchModel,
                orchestratorSubtasks: normalizedSubtasks,
                thinkingMs: orchThinkingMs,
                followUps: orchFollowUps,
                versions: nextVersions,
              };
            })
          );
          return finalReport;
        }
        // If 401/503/other error, cleanly fall through to standard deep chat so user never hits a dead end
        payload.mode = 'reasoning';
        emitLiveAction(isZh ? '正在切换深度对话继续处理…' : 'Continuing with deep reasoning…');
      }

      let replyContent = '';
      // 语音流水线（Boss 2026-11-30）：流式出字时凑满一句就先朗读，不等全文
      const ttsGen = ++ttsGenRef.current;
      const SPOKEN_CAP = 600;
      let spokenUpTo = 0;
      let spokeAny = false;
      let lastSpokenText = '';
      const tryFlushSpokenSentences = () => {
        if (!(voiceOutput || options?.forceSpeak) || spokenUpTo >= SPOKEN_CAP) return;
        const display = stripAiTags(replyContent, true);
        const tail = display.slice(spokenUpTo);
        const m = tail.match(/^[\s\S]*?[。！？!?；;\n]/);
        if (!m) return;
        const seg = m[0].trim();
        if (seg.length < 2) return;
        spokenUpTo += m[0].length;
        spokeAny = true;
        lastSpokenText = seg;
        enqueueSpeakSegment(seg, ttsGen);
      };
      const handleResearchProgress = (p: AIResearchProgress) => {
        // 服务端调研进度实时同步到小浏览器 + 任务流：搜什么、找到什么、打开哪个页面都看得见
        if (p.stage === 'search' && p.query) {
          const label = isZh ? `正在搜索「${p.query!.slice(0, 40)}」…` : `Searching "${p.query!.slice(0, 40)}"…`;
          emitLiveAction(label);
          setWorkPanel((prev) => ({
            query: prev?.query || p.query!.slice(0, 80),
            steps: [...(prev?.steps || []), label],
            results: prev?.results || [],
            done: false,
          }));
          return;
        }
        if (p.stage === 'results' && Array.isArray(p.results) && p.results.length > 0) {
          const found = p.results
            .map((r) => ({ title: String(r.title || r.url || ''), url: String(r.url || ''), snippet: typeof r.snippet === 'string' ? r.snippet : '' }))
            .filter((r) => /^https?:\/\//i.test(r.url));
          if (p.query) setBrowserSearchQuery(p.query);
          setBrowserSearchResults(found);
          emitLiveAction(isZh ? `找到 ${found.length} 个相关网页，正在打开…` : `Found ${found.length} pages, opening…`);
          setWorkPanel((prev) => ({
            query: prev?.query || (p.query || '').slice(0, 80),
            steps: [...(prev?.steps || []), isZh ? `找到 ${found.length} 个相关网页` : `Found ${found.length} pages`],
            results: found.map((r) => ({ title: r.title, url: r.url })),
            done: false,
          }));
          return;
        }
        if (p.stage === 'open' && p.url) {
          void navigateMiniBrowser(p.url, true);
          const label = isZh ? `正在打开《${String(p.title || p.url)}》…` : `Opening "${String(p.title || p.url)}"…`;
          emitLiveAction(label);
          setWorkPanel((prev) => ({
            query: prev?.query || '',
            steps: [...(prev?.steps || []), label],
            results: prev?.results || [],
            done: false,
          }));
          return;
        }
        if (p.stage === 'read') {
          const label = isZh ? `已读完《${String(p.title || p.url || '')}》，正在整理结论…` : `Finished reading "${String(p.title || p.url || '')}", preparing the answer…`;
          emitLiveAction(label);
          setWorkPanel((prev) => ({
            query: prev?.query || '',
            steps: [...(prev?.steps || []), label],
            results: prev?.results || [],
            done: false,
          }));
        }
      };
      // 里程碑②：自主执行进度（agent_step）并入现有工作台面板展示，旧服务端不发此事件时无影响
      const handleAgentStep = (event: AIAgentStepEvent) => {
        // 实时航班地图：文字通道航班工具一跑就打开小地图（无种子时接口按最近查询定位）
        if (
          (event.tool === 'flight_lookup' && (event.status === 'started' || event.status === 'done')) ||
          (event.label && event.label.includes('查航班'))
        ) {
          setFlightMapOpen(true);
        }
        // OSIRIS 第二批卡片（文字通道）：工具跑完后凭接口取最近一张卡出小框
        const OSIRIS2_CARD_TOOLS = [
          'weather_radar', 'public_camera', 'satellite_pass', 'conflict_map', 'transit_arrivals',
          'prayer_times', 'parcel_lookup', 'nearby_places', 'flight_price',
        ];
        if (event.tool && OSIRIS2_CARD_TOOLS.includes(event.tool) && event.status === 'done') {
          void (async () => {
            try {
              const res = await fetch(apiUrl('/api/one-ai/osiris/card'), { credentials: 'include' });
              if (!res.ok) return;
              const data = (await res.json()) as { card?: OsirisCard | null };
              if (data.card && data.card.kind) setOsirisCard(data.card);
            } catch {}
          })();
        }
        if (!event.label) return;
        // 状态行跟服务端真实执行步走；finished 时由流结束统一清空
        if (event.status !== 'finished') emitLiveAction(event.label);
        setWorkPanel((prev) => ({
          query: prev?.query || textToSend.slice(0, 80),
          steps: [...(prev?.steps || []), event.label],
          results: prev?.results || [],
          done: event.status === 'finished' ? true : prev?.done || false,
        }));
        // ONE NEXT §6.3：结构化时间线累积（started 建步，done/failed 回填真实耗时与摘要）
        if (event.status === 'planning' && Array.isArray(event.plan) && event.plan.length) {
          livePlanRef.current = event.plan;
          setLivePlan(event.plan);
        } else if (event.status === 'started' && event.tool) {
          const next: TimelineStep[] = [
            ...liveTimelineRef.current,
            { step: event.step, tool: event.tool, status: 'running', label: event.label },
          ];
          liveTimelineRef.current = next;
          setLiveTimeline(next);
        } else if ((event.status === 'done' || event.status === 'failed') && event.tool) {
          const arr = [...liveTimelineRef.current];
          let idx = -1;
          for (let i = arr.length - 1; i >= 0; i--) {
            if (arr[i].status === 'running' && arr[i].tool === event.tool && arr[i].step === event.step) { idx = i; break; }
          }
          const filled: TimelineStep = {
            step: event.step,
            tool: event.tool,
            status: event.status === 'done' ? 'done' : 'failed',
            label: event.label,
            durationMs: event.durationMs,
            detail: event.detail,
          };
          if (idx >= 0) arr[idx] = filled; else arr.push(filled);
          liveTimelineRef.current = arr;
          setLiveTimeline(arr);
        } else if (event.status === 'confirm_required') {
          const next: TimelineStep[] = [
            ...liveTimelineRef.current,
            { step: event.step, tool: event.tool, status: 'confirm_required', label: event.label },
          ];
          liveTimelineRef.current = next;
          setLiveTimeline(next);
        }
      };
      // 瞬时故障（部署重启 520/502、网络抖动）自动重试：同一 idempotencyKey 重发，
      // 服务端已处理过的会直接回缓存结果，不会重复执行；已有部分回复时不重试，避免重复内容。
      let streamResult: Awaited<ReturnType<typeof readAIStream>> | null = null;
      let lastSendError: any = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch('/api/one-ai/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
            body: JSON.stringify(payload),
            signal: abortCtrl.signal,
          });
          const flushStreamFrame = () => {
            streamRafRef.current = null;
            const pending = streamPendingRef.current;
            if (!pending) return;
            streamPendingRef.current = null;
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== pending.id) return m;
                const nextVersions =
                  Array.isArray(m.versions) && m.versions.length > 0
                    ? m.versions.map((v, vIdx) =>
                        vIdx === (m.activeVersionIndex ?? m.versions!.length - 1)
                          ? { ...v, content: pending.content, thinkingMs: pending.thinkingMs ?? v.thinkingMs }
                          : v
                      )
                    : m.versions;
                return {
                  ...m,
                  content: pending.content,
                  thinkingMs: pending.thinkingMs ?? m.thinkingMs,
                  versions: nextVersions,
                };
              })
            );
          };

          streamResult = await readAIStream(res, (delta) => {
            setStreamingMessageId(activeStreamId);
            replyContent += delta;
            const display = sanitizeAiRichReply(replyContent);
            if (!measuredThinkingMs) {
              const parsedNow = parseThoughtAndAnswerRich(display);
              if (parsedNow.answer.length > 0) {
                measuredThinkingMs = Math.max(100, Date.now() - requestStartMs);
                thinkingStartRef.current = null;
              }
            }
            streamPendingRef.current = { id: activeStreamId!, content: display, thinkingMs: measuredThinkingMs };
            if (streamRafRef.current === null) {
              streamRafRef.current = window.requestAnimationFrame(flushStreamFrame);
            }
            tryFlushSpokenSentences();
          }, handleResearchProgress, handleAgentStep);
          if (streamRafRef.current !== null) {
            window.cancelAnimationFrame(streamRafRef.current);
            streamRafRef.current = null;
            streamPendingRef.current = null;
          }
          lastSendError = null;
          break;
        } catch (err: any) {
          if (err?.name === 'AbortError' || abortCtrl.signal.aborted) throw err;
          lastSendError = err;
          const retryable = err?.retryable === true || err instanceof TypeError;
          if (!retryable || replyContent.trim() || attempt >= 1) throw err;
          // 重试提示放进临时思考状态条，不写死进聊天气泡
          emitLiveAction(isZh ? '网络有点不稳，正在自动重试…' : 'Connection hiccup, retrying…');
          // 退避拉长（1.2/2.5s→3/6s）：给服务端把首发请求跑完并缓存幂等结果的时间，
          // 否则重试会撞 409「正在处理中」白白烧掉尝试次数
          await new Promise((r) => setTimeout(r, 1500));
          if (abortCtrl.signal.aborted) throw err;
        }
      }
      if (!streamResult) throw lastSendError || new Error(isZh ? '没发成功，再试一次。' : 'Failed to send. Please try again.');
      replyContent = sanitizeAiRichReply(streamResult.reply || replyContent).trim();
      // 空回复绝不静默吞掉（2026-12-01 实证：服务端回空时气泡渲染为 null，
      // 用户连发三遍只看见自己的消息）：如实给一条可重试提示气泡。
      if (!replyContent) {
        replyContent = isZh ? '这条没收到回复，再试一次。' : 'No reply came through — please try again.';
      }
      if (streamResult.sessionId && streamResult.sessionId !== sessionId) setSessionId(streamResult.sessionId);
      // 里程碑③：同步任务状态——等确认弹确认卡，暂停/失败保留 taskId 下轮续跑，完成/取消清掉
      if (streamResult.taskId) {
        const ts = streamResult.taskStatus;
        if (ts === 'waiting_confirm' && streamResult.confirmRequest) {
          setUnfinishedTaskId(streamResult.taskId);
          setPendingTaskConfirm({
            taskId: streamResult.taskId,
            confirmToken: streamResult.confirmRequest.confirmToken,
            summary: streamResult.confirmRequest.summary,
            tool: streamResult.confirmRequest.tool,
          });
        } else if (ts === 'paused' || ts === 'failed' || ts === 'running') {
          setUnfinishedTaskId(streamResult.taskId);
          setPendingTaskConfirm(null);
        } else if (ts === 'completed' || ts === 'cancelled') {
          setUnfinishedTaskId(null);
          setPendingTaskConfirm(null);
          try {
            localStorage.removeItem(TASK_STORAGE_KEY);
          } catch {}
        }
      }

      const sources = Array.isArray(streamResult.researchSources) ? streamResult.researchSources : [];
      const createdFile = streamResult.workspaceAction?.createdFile;

      if (sources.length > 0) {
        setWorkPanel((prev) => ({
          query: prev?.query || textToSend.slice(0, 80),
          steps: [
            ...(prev?.steps || []),
            isZh ? `干完了：已查阅 ${sources.length} 个网页来源，结论在下面` : `Done: reviewed ${sources.length} web sources — answer below`,
          ],
          results: sources,
          done: true,
        }));
      } else if (looksLikeWebTask) {
        setWorkPanel((prev) => (prev ? { ...prev, steps: [...prev.steps, isZh ? '干完了' : 'Done'], done: true } : prev));
      }

      if (streamResult.workspaceAction) {
        applyWorkspaceAction(streamResult.workspaceAction, sources);
      }

      const serverImages = (streamResult.generatedImages || []).map((g) => g.url).filter(Boolean);
      const finalThinkingMs =
        measuredThinkingMs ??
        (thinkingStartRef.current ? Math.max(100, Date.now() - thinkingStartRef.current) : undefined);
      thinkingStartRef.current = null;
      const finalFollowUps = generateContextualFollowUps(
        textToSend,
        replyContent,
        sources.length > 0 ? sources : undefined,
        activeMode,
        isZh
      );
      const finalTimeline = liveTimelineRef.current.length ? [...liveTimelineRef.current] : undefined;
      const finalPlan = livePlanRef.current;
      const finalMovies = streamResult.movieResults?.length ? streamResult.movieResults : undefined;
      const finalMediaPlayer = streamResult.mediaPlayer;
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== activeStreamId) return m;
          const finalImages = serverImages.length > 0 ? serverImages : m.images;
          const nextVersions =
            Array.isArray(m.versions) && m.versions.length > 0
              ? m.versions.map((v, vIdx) =>
                  vIdx === (m.activeVersionIndex ?? m.versions!.length - 1)
                    ? {
                        ...v,
                        content: replyContent,
                        model: 'ONE AI',
                        tokens: streamResult!.tokens,
                        recalledMemories: streamResult!.recalledMemories,
                        sources: sources.length > 0 ? sources : undefined,
                        createdFile: createdFile || undefined,
                        savedCount: streamResult!.savedMemories?.length || 0,
                        movies: finalMovies,
                        mediaPlayer: finalMediaPlayer,
                        images: finalImages,
                        timeline: finalTimeline,
                        timelinePlan: finalPlan,
                        thinkingMs: finalThinkingMs,
                        followUps: finalFollowUps,
                      }
                    : v
                )
              : m.versions;
          return {
            ...m,
            content: replyContent,
            model: 'ONE AI',
            tokens: streamResult!.tokens,
            recalledMemories: streamResult!.recalledMemories,
            sources: sources.length > 0 ? sources : undefined,
            createdFile: createdFile || undefined,
            savedCount: streamResult!.savedMemories?.length || 0,
            movies: finalMovies,
            mediaPlayer: finalMediaPlayer,
            images: finalImages,
            timeline: finalTimeline,
            timelinePlan: finalPlan,
            thinkingMs: finalThinkingMs,
            followUps: finalFollowUps,
            versions: nextVersions,
          };
        })
      );
      // 客户端工具真执行：服务端下发的 clientToolCalls（放音乐/画图/导航等）必须在本页跑起来，
      // 不能只下发不执行（此前 AI 中心文字聊天里音乐不响、图不出现就是因为没人执行）。
      if (Array.isArray(streamResult.clientToolCalls) && streamResult.clientToolCalls.length > 0) {
        const calls = streamResult.clientToolCalls;
        void (async () => {
          for (const call of calls) {
            try {
              if (call.name === 'generate_image') {
                // 2026-12-11 生图下线：本站没有生图功能，如实告知，不请求生图接口。
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `noimg_${Date.now()}`,
                    role: 'assistant' as const,
                    content: '本站现在没有生图功能了，画不了图。',
                    timestamp: new Date().toISOString(),
                  },
                ]);
                continue;
              }
              await executeGeminiToolCall(call.name, call.args as Record<string, unknown>, controlHandlersRef.current);
            } catch {}
          }
        })();
      }
      if (streamResult.savedMemories && streamResult.savedMemories.length > 0) void fetchMemories();
      if ((voiceOutput || options?.forceSpeak) && replyContent) {
        if (spokeAny) {
          // 流水线已在朗读：只把没念到的尾巴补进队列，不再全文重念一遍
          const idx = lastSpokenText ? replyContent.lastIndexOf(lastSpokenText) : -1;
          const rest = (idx >= 0 ? replyContent.slice(idx + lastSpokenText.length) : replyContent.slice(spokenUpTo)).trim();
          if (rest && spokenUpTo < SPOKEN_CAP) enqueueSpeakSegment(rest.slice(0, SPOKEN_CAP - spokenUpTo), ttsGen);
        } else {
          await speakText(replyContent);
        }
      }
      return replyContent;
    } catch (error: any) {
      if (error?.name === 'AbortError' || abortCtrl.signal.aborted) {
        if (activeStreamId) {
          const removeId = activeStreamId;
          setMessages((prev) =>
            prev
              .map((m) => {
                if (m.id !== removeId || m.content.trim()) return m;
                if (Array.isArray(m.versions) && m.versions.length > 1) {
                  const trimmed = m.versions.slice(0, -1);
                  const prevVer = trimmed[trimmed.length - 1];
                  return {
                    ...m,
                    content: prevVer.content,
                    model: prevVer.model,
                    timestamp: prevVer.timestamp,
                    sources: prevVer.sources,
                    createdFile: prevVer.createdFile,
                    movies: prevVer.movies,
                    images: prevVer.images,
                    timeline: prevVer.timeline,
                    timelinePlan: prevVer.timelinePlan,
                    orchestratorSubtasks: prevVer.orchestratorSubtasks,
                    thinkingMs: prevVer.thinkingMs,
                    followUps: prevVer.followUps,
                    versions: trimmed.length > 1 ? trimmed : undefined,
                    activeVersionIndex: trimmed.length > 1 ? trimmed.length - 1 : undefined,
                  };
                }
                return m;
              })
              .filter((m) => !(m.id === removeId && !m.content.trim()))
          );
        }
        return '';
      }
      if (looksLikeWebTask) setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
      // 错误文案只许中文人话：英文原始报错（如 "AI request failed (520)"）一律换成可重试提示
      const rawErrorText = error instanceof Error ? error.message : '';
      const errorContent = /[一-鿿]/.test(rawErrorText)
        ? rawErrorText.replace(/正在自动重试…$/, '再试一次。')
        : imagesToSend.length > 0
          ? (isZh ? '图片没发成功，再试一次。' : 'Image failed to send. Please try again.')
          : (isZh ? '没发成功，再试一次。' : 'Failed to send. Please try again.');
      if (activeStreamId) {
        setMessages((prev) => prev.map((m) => (m.id === activeStreamId ? { ...m, content: errorContent } : m)));
      } else {
        setMessages((prev) => [...prev, { id: `ai_err_${Date.now()}`, role: 'assistant', content: errorContent, model: 'ONE AI', timestamp: nowTime }]);
      }
      return '';
    } finally {
      if (streamRafRef.current !== null) {
        window.cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
      }
      streamPendingRef.current = null;
      thinkingStartRef.current = null;
      sendingRef.current = false;
      requestAbortRef.current = null;
      setIsLoading(false);
      setStreamingMessageId(null);
      emitLiveAction('');
      if (!options?.forceSpeak) {
        setTimeout(() => inputRef.current?.focus(), 80);
      }
    }
  };

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  // 里程碑③ 确认卡裁决（卡片样式与悬浮伙伴的确认卡一致）：确认后带同一 taskId 续跑真正执行，
  // 取消则服务端终结任务且不发送任何内容。
  const respondTaskConfirm = async (decision: 'confirm' | 'cancel') => {
    const pending = pendingTaskConfirm;
    if (!pending || taskConfirmBusy) return;
    setTaskConfirmBusy(true);
    try {
      const res = await fetch(`/api/ai/agent/task/${encodeURIComponent(pending.taskId)}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
        body: JSON.stringify({
          confirmToken: pending.confirmToken,
          decision,
          profileKey: getAiProfileKey(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      setPendingTaskConfirm(null);
      if (!res.ok) {
        const note = String(data?.error || (isZh ? '确认操作失败，请重试。' : 'Confirmation failed.'));
        setMessages((prev) => [
          ...prev,
          { id: `ai_${Date.now()}`, role: 'assistant', content: note, model: 'ONE AI', timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
        ]);
        return;
      }
      if (decision === 'cancel') {
        setUnfinishedTaskId(null);
        try {
          localStorage.removeItem(TASK_STORAGE_KEY);
        } catch {}
        setMessages((prev) => [
          ...prev,
          {
            id: `ai_${Date.now()}`,
            role: 'assistant',
            content: String(data?.reply || (isZh ? '好的，已经取消，没有向外发送任何内容。' : 'Cancelled — nothing was sent.')),
            model: 'ONE AI',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        return;
      }
      // 已确认：带同一 taskId 续跑，服务端会先执行被确认的那一步再继续
      setUnfinishedTaskId(pending.taskId);
      await handleSend(isZh ? '继续' : 'Continue');
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `ai_${Date.now()}`, role: 'assistant', content: isZh ? '确认请求没发出去，请检查网络后重试。' : 'Could not send the confirmation. Please retry.', model: 'ONE AI', timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
    } finally {
      setTaskConfirmBusy(false);
    }
  };

  const stopLiveAiOutput = useCallback((notifyServer = false) => {
    liveBargeGuardUntilRef.current = Date.now() + 900;
    liveAudioRef.current?.flushOutput();
    hubTtsAbortRef.current?.abort(); ttsGenRef.current += 1;
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}
    setIsSpeaking(false);
    isSpeakingRef.current = false;
    if (notifyServer && liveWsRef.current?.readyState === WebSocket.OPEN) {
      try {
        liveWsRef.current.send(JSON.stringify({ type: 'interrupt' }));
      } catch {}
    }
    if (liveActiveRef.current) {
      setLivePhase('listening');
      livePhaseRef.current = 'listening';
    }
  }, []);

  const stopHubLiveVoice = useCallback(() => {
    liveActiveRef.current = false;
    liveEngineRef.current = 'none';
    liveTurnBusyRef.current = false;
    setLiveVoiceActive(false);
    setLivePhase('idle');
    livePhaseRef.current = 'idle';
    setLiveStatusNote('');
    clearVoiceThinking();
    emitLiveAction('');
    setLiveEnergy({ input: 0, output: 0 });
    liveInputMsgIdRef.current = null;
    liveOutputMsgIdRef.current = null;
    if (liveSpeechTimerRef.current) {
      window.clearTimeout(liveSpeechTimerRef.current);
      liveSpeechTimerRef.current = null;
    }
    clearHubProactiveTimer();
    hubProactiveCountRef.current = 0;
    if (liveCheckIdleTimerRef.current) {
      window.clearInterval(liveCheckIdleTimerRef.current);
      liveCheckIdleTimerRef.current = null;
    }
    liveSpeechBufferRef.current = '';
    if (liveSpeechRecRef.current) {
      try {
        liveSpeechRecRef.current.onend = null;
        liveSpeechRecRef.current.stop();
      } catch {}
      liveSpeechRecRef.current = null;
    }
    if (liveRecorderStopRef.current) {
      try {
        liveRecorderStopRef.current();
      } catch {}
      liveRecorderStopRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.onclose = null;
        liveWsRef.current.onerror = null;
        liveWsRef.current.close();
      } catch {}
      liveWsRef.current = null;
    }
    if (liveAudioRef.current) {
      try {
        liveAudioRef.current.dispose();
      } catch {}
      liveAudioRef.current = null;
    }
    hubTtsAbortRef.current?.abort(); ttsGenRef.current += 1;
    try {
      stopSteadyVoice();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } catch {}
    setIsSpeaking(false);
    isSpeakingRef.current = false;
  }, [clearVoiceThinking]);

  // 夫妻通话一旦激活（自己拨出或接听对方来电），实时语音立刻让出麦克风/扬声器，
  // 避免 AI 的声音漏进通话、通话声音被 AI 麦克风收走造成回声。
  useEffect(() => {
    const onCallActive = () => stopHubLiveVoice();
    window.addEventListener('one-couple-call-active', onCallActive);
    return () => window.removeEventListener('one-couple-call-active', onCallActive);
  }, [stopHubLiveVoice]);

  // 单会话协调（Boss 2026-11-29 保活配套）：悬浮伙伴开语音时让出麦克风，
  // 保证同一时间只有一个实时会话在收音/出声。
  useEffect(() => {
    const onCloseHub = () => stopHubLiveVoice();
    window.addEventListener('one-close-hub-live-voice', onCloseHub);
    return () => window.removeEventListener('one-close-hub-live-voice', onCloseHub);
  }, [stopHubLiveVoice]);

  // 把 AI 中心实时语音状态广播给悬浮伙伴：切到别的页签时它显示「语音进行中」，
  // 点它回 AI 中心接回同一个会话，而不是另开一个新会话。
  useEffect(() => {
    const state = { active: liveVoiceActive, phase: livePhase };
    try {
      (window as any).__oneHubLiveState = state;
      window.dispatchEvent(new CustomEvent('one-hub-live-state', { detail: state }));
    } catch {}
  }, [liveVoiceActive, livePhase]);

  // Fallback Tier 3: Continuous VAD MediaRecorder loop (for iOS standalone PWA without SpeechRecognition)
  const startHubRecorderFallback = useCallback(async () => {
    liveEngineRef.current = 'fallback';
    // 防双开（2026-12-01）：两条录音循环同跑会把同一句话送两遍
    if (liveRecorderRunningRef.current) return;
    liveRecorderRunningRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      liveRecorderRunningRef.current = false;
      setLivePhase('error');
      setLiveStatusNote(isZh ? '需要麦克风权限才能语音对话' : 'Microphone permission required');
      liveActiveRef.current = false;
      setLiveVoiceActive(false);
      return;
    }
    setLivePhase('listening');
    livePhaseRef.current = 'listening';
    setLiveStatusNote(isZh ? '实时语音已开启 · 直接说话即可' : 'Live voice ready — speak naturally');
    // 开语音后一直没说话：14–26 秒随机主动问候（第 3 批）
    armHubProactiveTimer();
    let stopped = false;
    liveRecorderStopRef.current = () => {
      stopped = true;
      try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    };
    const mime =
      ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
      ) || '';
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;

    while (!stopped && liveActiveRef.current) {
      const blob: Blob | null = await new Promise((resolve) => {
        try {
          const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          const chunks: Blob[] = [];
          const ctx = new AudioCtx();
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          let spoke = false;
          let silentMs = 0;
          let elapsed = 0;
          rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
          rec.onstop = () => {
            try { void ctx.close(); } catch {}
            resolve(chunks.length ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null);
          };
          rec.start();
          const timer = window.setInterval(() => {
            elapsed += 120;
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += Math.abs(buf[i] - 128);
            const level = sum / buf.length;
            setLiveEnergy((prev) => ({ ...prev, input: Math.min(1, level / 24) }));
            if (level > 6) {
              // 用户开口了：取消待触发的主动问候，计数清零（第 3 批）
              if (!spoke) {
                clearHubProactiveTimer();
                hubProactiveCountRef.current = 0;
              }
              spoke = true;
              silentMs = 0;
            } else if (spoke) silentMs += 120;
            // 2026-11-28 插话审查：兜底录音路径原 1.1 秒静默就截断发送，用户停顿想词会被抢话；拉长到 2 秒
            if ((spoke && silentMs >= 2000) || elapsed >= 28000 || stopped || !liveActiveRef.current) {
              window.clearInterval(timer);
              try { rec.stop(); } catch { resolve(null); }
            }
          }, 120);
        } catch {
          resolve(null);
        }
      });
      if (stopped || !liveActiveRef.current) break;
      if (!blob || blob.size < 1400) continue;
      setLivePhase('thinking');
      livePhaseRef.current = 'thinking';
      try {
        const b64 = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1] || '');
          r.onerror = reject;
          r.readAsDataURL(blob);
        });
        const resp = await fetch(apiUrl('/api/ai/voice-turn'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
          body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || 'audio/webm', lang }),
        });
        const data = await resp.json().catch(() => null);
        const heard = String(data?.text || '').trim();
        if (heard && liveActiveRef.current) {
          setLivePhase('speaking');
          livePhaseRef.current = 'speaking';
          await handleSendRef.current(heard, undefined, { forceSpeak: true });
        }
      } catch {}
      if (liveActiveRef.current && !stopped) {
        setLivePhase('listening');
        livePhaseRef.current = 'listening';
        // 说完后排沉默主动问候（14–26 秒随机，用户开口即取消）
        armHubProactiveTimer();
      }
    }
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    liveRecorderRunningRef.current = false;
  }, [isZh, lang]);

  // Fallback Tier 2: Continuous Web SpeechRecognition + Streaming Chat + Auto TTS loop
  const startHubSpeechFallback = useCallback(() => {
    liveEngineRef.current = 'fallback';
    // 防双开（2026-12-01）：多条错误路径都可能调到这里，旧识别实例不先停掉
    // 就会两个实例同跑、同一句话送两遍。先停旧的再开新的。
    if (liveSpeechRecRef.current) {
      try {
        liveSpeechRecRef.current.onend = null;
        liveSpeechRecRef.current.stop();
      } catch {}
      liveSpeechRecRef.current = null;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      void startHubRecorderFallback();
      return;
    }
    setLivePhase('listening');
    livePhaseRef.current = 'listening';
    setLiveStatusNote(isZh ? '实时语音对话中 · 说完自动回复' : 'Live voice active — speak naturally');
    // 开语音后一直没说话：14–26 秒随机主动问候（第 3 批）
    armHubProactiveTimer();

    const launch = () => {
      if (!liveActiveRef.current) return;
      try {
        const rec = new SpeechRec();
        rec.lang = isZh ? 'zh-CN' : 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onstart = () => {
          if (liveActiveRef.current && !liveTurnBusyRef.current && !isSpeakingRef.current) {
            setLivePhase('listening');
            livePhaseRef.current = 'listening';
          }
        };
        rec.onresult = (e: any) => {
          if (!liveActiveRef.current) return;
          if (isSpeakingRef.current || liveTurnBusyRef.current || Date.now() < liveSuppressUntilRef.current) {
            return;
          }
          let finalText = '';
          let interimText = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
            else interimText += e.results[i][0].transcript;
          }
          const heard = (finalText || interimText).trim();
          if (!heard) return;
          // 用户开口了：取消待触发的主动问候，计数清零（第 3 批）
          clearHubProactiveTimer();
          hubProactiveCountRef.current = 0;
          liveSpeechBufferRef.current = finalText.trim() || heard;
          if (liveSpeechTimerRef.current) window.clearTimeout(liveSpeechTimerRef.current);
          liveSpeechTimerRef.current = window.setTimeout(async () => {
            const text = liveSpeechBufferRef.current.trim();
            liveSpeechBufferRef.current = '';
            liveSpeechTimerRef.current = null;
            if (!text || !liveActiveRef.current || liveTurnBusyRef.current) return;
            liveTurnBusyRef.current = true;
            setLivePhase('thinking');
            livePhaseRef.current = 'thinking';
            try {
              await handleSendRef.current(text, undefined, { forceSpeak: true });
            } finally {
              liveTurnBusyRef.current = false;
              liveSuppressUntilRef.current = Date.now() + 700;
              if (liveActiveRef.current) {
                setLivePhase('listening');
                livePhaseRef.current = 'listening';
                // 说完后排沉默主动问候（14–26 秒随机，用户开口即取消）
                armHubProactiveTimer();
              }
            }
          }, 1250);
        };
        rec.onerror = (ev: any) => {
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            setLivePhase('error');
            setLiveStatusNote(isZh ? '需要麦克风权限才能语音对话' : 'Microphone permission required');
            liveActiveRef.current = false;
            setLiveVoiceActive(false);
          }
        };
        rec.onend = () => {
          // 只有仍是当前实例才重拉，避免旧实例结束时再拉起一条并行识别
          if (liveActiveRef.current && liveSpeechRecRef.current === rec) {
            window.setTimeout(launch, 280);
          }
        };
        liveSpeechRecRef.current = rec;
        rec.start();
      } catch {
        void startHubRecorderFallback();
      }
    };
    launch();
  }, [isZh, startHubRecorderFallback]);

  // Primary Tier 1: Gemini Live Full-Duplex PCM over /ws/ai-live (auto-falls back to Tier 2/3)
  const startHubLiveVoice = useCallback(async () => {
    // 单会话协调：AI 中心开语音时先让悬浮伙伴的会话让出麦克风
    try {
      window.dispatchEvent(new Event('one-stop-companion-voice'));
    } catch {}
    stopHubLiveVoice();
    // Unlock iOS WebAudio synchronously inside user click gesture
    unlockSteadyVoiceAudio();
    // 零点击：点头像这一下手势顺带解锁小浏览器视频声音，之后全程不用再点
    try {
      window.dispatchEvent(new CustomEvent('eo-audio-unlock'));
    } catch {}
    const audioClient = new AudioLiveClient();
    liveAudioRef.current = audioClient;
    void audioClient.ensureOutputReady().catch(() => {});

    liveActiveRef.current = true;
    setLiveVoiceActive(true);
    setLivePhase('connecting');
    livePhaseRef.current = 'connecting';
    setLiveStatusNote(isZh ? '正在连接实时语音…' : 'Connecting live voice…');

    const profileKey = getAiProfileKey();
    const liveWsUrl = appendAiMemoryTokenParam(`${wsUrl('/ws/ai-live')}?profileKey=${encodeURIComponent(profileKey)}`);
    let ws: WebSocket;
    try {
      ws = new WebSocket(liveWsUrl);
    } catch {
      audioClient.dispose();
      liveAudioRef.current = null;
      startHubSpeechFallback();
      return;
    }
    liveWsRef.current = ws;
    let liveFailed = false;

    ws.onopen = async () => {
      if (!liveActiveRef.current) return;
      ws.send(
        JSON.stringify({
          type: 'init',
          lang,
          memberNumber: memberNumber || '',
          aiName: hubCompanionEdition.name,
          sessionId,
          voiceName: hubCompanionEdition.voiceName || 'Charon',
          watchingVideo: watchingVideoRef.current,
          profileKey,
          pageContext: collectLivePageContext({
            currentTab: 'aihub',
            theme: 'light',
            lang,
            isAuthenticated: true,
            memberNumber: memberNumber || undefined,
            miniBrowser: buildMiniBrowserState(),
          }),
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
            stopLiveAiOutput(true);
            setLiveStatusNote(isZh ? '我在听呢，你继续说' : 'Listening — go ahead');
          },
        });
      } catch {
        setLivePhase('error');
        setLiveStatusNote(isZh ? '需要麦克风权限，允许后点击头像重试' : 'Microphone permission required');
        stopHubLiveVoice();
      }
    };

    ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        if (msg.engine === 'deepseek' || msg.streaming) return;
        liveEngineRef.current = 'gemini-live';
        if (liveActiveRef.current) {
          setLivePhase('listening');
          livePhaseRef.current = 'listening';
          setLiveStatusNote('');
        }
        return;
      }

      if (msg.type === 'proactive_line' && typeof msg.text === 'string' && msg.text.trim()) {
        // 兜底通道沉默主动问候（第 3 批）：服务端生成的主动话，进聊天框；
        // 兜底语音进行中则出声念出来（Live 通道不会收到这条）
        const line = stripAiTags(msg.text, false).trim() || msg.text.trim();
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => [
          ...prev,
          { id: `ai_proactive_${Date.now()}`, role: 'assistant', content: line, model: 'ONE AI', timestamp: nowTime },
        ]);
        if (liveActiveRef.current && liveEngineRef.current === 'fallback') {
          void speakText(line);
        }
        return;
      }

      if (msg.type === 'live_unavailable') {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        try { ws.close(); } catch {}
        liveWsRef.current = null;
        startHubSpeechFallback();
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        if (Date.now() < liveBargeGuardUntilRef.current) return;
        clearVoiceThinking();
        if (!liveMutedRef.current) {
          audioClient.setAssistantOutputting(true);
          audioClient.enqueuePcm24k(msg.data);
        }
        if (livePhaseRef.current !== 'speaking') {
          setLivePhase('speaking');
          livePhaseRef.current = 'speaking';
          setIsSpeaking(true);
          isSpeakingRef.current = true;
        }
        return;
      }

      if (msg.type === 'interrupted') {
        liveBargeGuardUntilRef.current = 0;
        clearVoiceThinking();
        stopLiveAiOutput(false);
        return;
      }

      if (msg.type === 'self_echo_dropped') {
        // 服务器判定刚才是 AI 自己的回声：把误建的用户气泡撤掉
        const echoId = liveInputMsgIdRef.current;
        if (echoId) {
          setMessages((prev) => prev.filter((m) => m.id !== echoId));
          liveInputMsgIdRef.current = null;
        }
        return;
      }

      if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
        liveBargeGuardUntilRef.current = 0;
        const piece = msg.text;
        if (!piece.trim()) return;
        if (livePhaseRef.current === 'speaking' || audioClient.isPlayingOutput() || Date.now() < liveSuppressUntilRef.current) {
          return;
        }
        // 用户说完后、模型还没出声前，状态行显示「思考中…」（由真实转写事件触发，出声即清）
        if (voiceThinkTimerRef.current) window.clearTimeout(voiceThinkTimerRef.current);
        voiceThinkTimerRef.current = window.setTimeout(() => {
          if (liveActiveRef.current && livePhaseRef.current === 'listening' && !isSpeakingRef.current) {
            setVoiceThinking(true);
          }
        }, 1100);
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          // 防重复气泡（2026-12-01 根因修复）：input 转写分片可能滞后到 AI 已开始
          // 回复之后才到。旧逻辑无条件重置 liveOutputMsgIdRef，下一片 output 就
          // 新建第二个 AI 气泡（「问一句回两条」）。改为：先找本轮用户气泡——
          // ref 优先；ref 失效时从尾部往前找，跳过正在生成中的 AI 气泡
          // （迟到分片续写回本轮用户气泡）；找不到才算新一轮发言，
          // 这时才重置 output ref。
          let targetId: string | null = null;
          const existingId = liveInputMsgIdRef.current;
          if (existingId && prev.some((m) => m.id === existingId)) {
            targetId = existingId;
          } else {
            for (let i = prev.length - 1; i >= 0; i--) {
              const m = prev[i];
              if (m.role === 'user') {
                if (m.id.startsWith('user_live_')) targetId = m.id;
                break;
              }
              if (m.id !== liveOutputMsgIdRef.current) break;
            }
          }
          if (targetId) {
            liveInputMsgIdRef.current = targetId;
            return prev.map((m) => (m.id === targetId ? { ...m, content: m.content + piece } : m));
          }
          liveOutputMsgIdRef.current = null;
          const newId = `user_live_${Date.now()}`;
          liveInputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'user', content: piece, timestamp: nowTime }];
        });
        return;
      }

      if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
        const piece = stripAiTags(msg.text, false);
        if (!piece.trim()) return;
        clearVoiceThinking();
        liveInputMsgIdRef.current = null;
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          const existingId = liveOutputMsgIdRef.current;
          if (existingId) {
            const idx = prev.findIndex((m) => m.id === existingId);
            // ref 气泡之后已有新用户气泡 → 已是新轮次，不许往旧气泡里续写
            if (idx >= 0 && !prev.slice(idx + 1).some((m) => m.role === 'user')) {
              return prev.map((m) => (m.id === existingId ? { ...m, content: m.content + piece } : m));
            }
          }
          // 防重复回复（2026-12-01 根因修复）：input 转写滞后或工具轮 turn_complete
          // 会把 liveOutputMsgIdRef 重置成 null，下一片 output 就新建第二个气泡，
          // 用户看到「问一句回两条」。改为：最后一条仍是本轮 ai_live 气泡
          // （中间没有新的用户气泡）就续写它——一轮用户输入只产生一条 AI 回复。
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.id.startsWith('ai_live_')) {
            liveOutputMsgIdRef.current = last.id;
            return prev.map((m) => (m.id === last.id ? { ...m, content: m.content + piece } : m));
          }
          const newId = `ai_live_${Date.now()}`;
          liveOutputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'assistant', content: piece, model: 'ONE AI Live', timestamp: nowTime }];
        });
        return;
      }

      // 轮次收尾兜底全文（用户定版 2026-11-28）：语音对话的文字必须进聊天框——
      // 服务端每轮结束会把用户与 AI 的完整文字再发一遍，这里据此把气泡补全，
      // 流式分片就算被过滤/丢失，聊天框里也一定有完整对话记录。
      if (msg.type === 'input_transcript_final' && typeof msg.text === 'string') {
        const full = msg.text;
        if (!full.trim()) return;
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          // 同 input_transcript 防重复：ref 优先，失效时往前找本轮 user_live
          // 气泡（跳过生成中的 AI 气泡），找到就补全，不新建第二个气泡。
          let targetId: string | null = null;
          const existingId = liveInputMsgIdRef.current;
          if (existingId && prev.some((m) => m.id === existingId)) {
            targetId = existingId;
          } else {
            for (let i = prev.length - 1; i >= 0; i--) {
              const m = prev[i];
              if (m.role === 'user') {
                if (m.id.startsWith('user_live_')) targetId = m.id;
                break;
              }
              if (m.id !== liveOutputMsgIdRef.current) break;
            }
          }
          if (targetId) {
            liveInputMsgIdRef.current = targetId;
            return prev.map((m) => (m.id === targetId ? { ...m, content: full } : m));
          }
          const newId = `user_live_${Date.now()}`;
          liveInputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'user', content: full, timestamp: nowTime }];
        });
        return;
      }

      if (msg.type === 'output_transcript_final' && typeof msg.text === 'string') {
        const full = stripAiTags(msg.text, false);
        if (!full.trim()) return;
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((prev) => {
          const existingId = liveOutputMsgIdRef.current;
          if (existingId) {
            const idx = prev.findIndex((m) => m.id === existingId);
            if (idx >= 0 && !prev.slice(idx + 1).some((m) => m.role === 'user')) {
              return prev.map((m) => (m.id === existingId ? { ...m, content: full } : m));
            }
          }
          // 同上防重复：最后一条是本轮 ai_live 气泡就补全它，不新建第二条回复
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant' && last.id.startsWith('ai_live_')) {
            liveOutputMsgIdRef.current = last.id;
            return prev.map((m) => (m.id === last.id ? { ...m, content: full } : m));
          }
          const newId = `ai_live_${Date.now()}`;
          liveOutputMsgIdRef.current = newId;
          return [...prev, { id: newId, role: 'assistant', content: full, model: 'ONE AI Live', timestamp: nowTime }];
        });
        return;
      }

      if (msg.type === 'tool_activity') {
        if (msg.activity === 'set_companion_avatar' && typeof msg.downloadUrl === 'string') {
          // 伙伴自换形象真上身：把服务端生成的新形象图拉下来走既有五官校准流程，
          // 校准完头像立即换上（此前只存档不显示，AI 说换了其实没换）。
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
        if (msg.activity === 'create_file' && typeof msg.fileName === 'string') {
          // 不自动弹面板：进度在聊天小框/工作条显示，用户点开才展开
          setActiveFileName(msg.fileName);
          setFileRefreshTick((t) => t + 1);
          setWorkspaceTab('computer');
          setWorkPanel((prev) => ({
            query: prev?.query || (isZh ? '小电脑文件任务' : 'Mini Computer Task'),
            steps: [...(prev?.steps || []), isZh ? `已在小电脑创建文件《${msg.fileName}》` : `Created "${msg.fileName}" in Mini Computer`],
            results: prev?.results || [],
            done: true,
          }));
          return;
        }
        if (msg.activity === 'web_research') {
          if (msg.status === 'start') {
            const q = String(msg.query || msg.url || '').trim();
            emitLiveAction(q && !/^https?:\/\//i.test(q) ? (isZh ? `正在搜索「${q}」…` : `Searching "${q}"…`) : (isZh ? '正在查资料…' : 'Researching…'));
            setWorkspaceTab('browser');
            if (q && !/^https?:\/\//i.test(q)) setBrowserSearchQuery(q);
            if (/^https?:\/\//i.test(String(msg.url || ''))) {
              void navigateMiniBrowser(String(msg.url), true);
            }
            setWorkPanel({
              query: q,
              steps: [isZh ? `正在联网搜索「${q}」…` : `Searching "${q}"…`],
              results: [],
              done: false,
            });
          } else if (msg.status === 'step') {
            if (msg.step === 'open') emitLiveAction(isZh ? '正在打开网页…' : 'Opening page…');
            if (msg.step === 'read') emitLiveAction(isZh ? '正在整理资料…' : 'Preparing summary…');
            if (msg.step === 'open' && typeof msg.url === 'string' && /^https?:\/\//i.test(msg.url)) {
              void navigateMiniBrowser(msg.url, true);
            }
            if (msg.step === 'results' && Array.isArray(msg.results)) {
              // 语音查到的结果也真实呈现在小浏览器结果列表里（标题/链接/摘要逐条可见）
              const found = msg.results
                .map((r: any) => ({ title: String(r.title || r.url || ''), url: String(r.url || ''), snippet: typeof r.snippet === 'string' ? r.snippet : '' }))
                .filter((r: WorkspaceSearchResult) => /^https?:\/\//i.test(r.url));
              if (found.length > 0) {
                setBrowserUrl('');
                setBrowserSearchResults(found);
              }
            }
            setWorkPanel((prev) => {
              const base = prev || { query: '', steps: [], results: [], done: false };
              const steps = [...base.steps];
              let results = base.results;
              if (msg.step === 'results' && Array.isArray(msg.results)) {
                results = msg.results;
                steps.push(isZh ? `找到 ${msg.results.length} 个相关网页` : `Found ${msg.results.length} pages`);
              } else if (msg.step === 'open') {
                steps.push(isZh ? `正在打开《${String(msg.title || msg.url || '')}》…` : `Opening "${String(msg.title || msg.url || '')}"…`);
              } else if (msg.step === 'read') {
                if (Array.isArray(msg.results) && msg.results.length) results = msg.results;
                steps.push(isZh ? '阅读完成，正在整理结论…' : 'Finished reading, preparing summary…');
              }
              return { ...base, steps, results };
            });
          } else {
            emitLiveAction('');
            setWorkPanel((prev) => (prev ? { ...prev, done: true } : prev));
          }
          return;
        }
        // OSIRIS 第二批卡片：工具 done 事件带 osirisCard 载荷，小框出卡（雷达/摄像头/地图/列表/链接）
        const osirisCardPayload = (msg as { osirisCard?: OsirisCard | null }).osirisCard;
        if (osirisCardPayload && typeof osirisCardPayload === 'object' && osirisCardPayload.kind) {
          setOsirisCard(osirisCardPayload);
          if (typeof msg.label === 'string' && msg.label) emitLiveAction(msg.label);
          return;
        }
        // 实时航班地图：航班工具一跑就打开小地图（done 事件带 liveMap 种子定位）
        if (msg.activity === 'flight_lookup') {
          const lm = (msg as { liveMap?: FlightMapSeed | null }).liveMap;
          if (lm && (typeof lm.lat === 'number' || lm.callsign || lm.airport)) setFlightMapSeed(lm);
          setFlightMapOpen(true);
          if (typeof msg.label === 'string' && msg.label) emitLiveAction(msg.label);
          return;
        }
        // 实时动态（2026-12-01）：其余服务端工具（查天气/查词/搜书/真浏览器…）
        // 服务端随执行下发人话标签，状态行实时跟着变；完成标签停留 1.5 秒后清掉。
        if (typeof msg.label === 'string' && msg.label) {
          emitLiveAction(msg.label);
          if (msg.phase === 'done') {
            const doneLabel = msg.label;
            window.setTimeout(() => {
              if (liveActionLabelRef.current === doneLabel) emitLiveAction('');
            }, 1500);
          }
          return;
        }
      }

      if (msg.type === 'tool_call' && Array.isArray(msg.calls)) {
        clearVoiceThinking();
        void (async () => {
        const responses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];
        for (const call of msg.calls) {
          const args = call.args || {};
          // 搜索类工具把关键词带进状态行（正在搜索「x」…），其余用工具动作名
          const qArg = String(args.query || '').trim();
          emitLiveAction(
            qArg && ['browser_and_search', 'web_research'].includes(call.name)
              ? isZh
                ? `正在搜索「${qArg.slice(0, 24)}」…`
                : `Searching "${qArg.slice(0, 24)}"…`
              : liveActionLabelForTool(call.name, isZh)
          );
          if (call.name === 'search_movies') {
            // 2026-12-11 视频下线：本站没有视频功能，搜剧也不行，如实告知，不请求搜剧接口。
            setMessages((prev) => [
              ...prev,
              {
                id: `novideo_${Date.now()}`,
                role: 'assistant' as const,
                content: '本站现在没有视频功能了，搜剧看片也不行。',
                timestamp: new Date().toISOString(),
              },
            ]);
            responses.push({
              id: call.id,
              name: call.name,
              response: { ok: false, error: '本站已没有视频功能。' },
            });
          } else if (call.name === 'close_browser') {
            // 真关闭：收起工作台并清掉页面（视频随之停）；本来没开着就如实回执，不许假装关了。
            // 面板没展开但页面/视频在小框里活动着，也算开着（关了要真停、如实说关了）。
            const w = window as unknown as { __eoMiniBrowserOpen?: boolean };
            const wasOpen = workspaceOpenRef.current || w.__eoMiniBrowserOpen === true || Boolean(browserUrlRef.current);
            setWorkspaceOpen(false);
            setWorkspaceExpanded(false);
            setBrowserUrl('');
            setBrowserActivity(null);
            w.__eoMiniBrowserOpen = false;
            responses.push({
              id: call.id,
              name: call.name,
              response: wasOpen
                ? { ok: true, closedMiniBrowser: true }
                : { ok: true, closedMiniBrowser: false, wasOpen: false, note: '小浏览器本来就没开着，如实告诉用户本来就没开着，不许说已经关了' },
            });
          } else if (call.name === 'browser_and_search' || call.name === 'open_browser') {
            // 真回执（第 1 批）：等小浏览器确认页面真加载完且用户看得见才回 ok:true；
            // 此前火忘式导航+同步假 ok 是「已经打开好了」假完成的根源。等待期间状态行
            // 显示「正在打开网页…」（navigateMiniBrowser 已 emit），不是沉默。
            const target = String(args.url || args.query || '').trim();
            if (target) {
              const parsed = normalizeUserBrowserInput(target);
              await navigateMiniBrowser(target, true);
              if (parsed.query) {
                // 搜索模式：navigateMiniBrowser 已等搜索请求回来，看真结果数
                const count = browserSearchResultsRef.current.length;
                responses.push({
                  id: call.id,
                  name: call.name,
                  response:
                    count > 0
                      ? {
                          ok: true,
                          visible: true,
                          searchQuery: parsed.query,
                          resultCount: count,
                          note: '站内搜索结果已经显示在小浏览器里，可以告诉用户搜到了，让他点结果看。',
                        }
                      : {
                          ok: false,
                          visible: false,
                          searchQuery: parsed.query,
                          error: 'search returned no results',
                          note: '没搜到结果，必须如实告诉用户没搜到，绝不能说已经打开/搜到了。',
                        },
                });
              } else {
                const ack = await waitForMiniBrowserAck(20000);
                responses.push({
                  id: call.id,
                  name: call.name,
                  response: ack.ok
                    ? {
                        ok: true,
                        visible: true,
                        openedInMiniBrowser: ack.url || target,
                        title: ack.title,
                        note: '页面已经真加载并显示在用户眼前了，现在可以说打开了。',
                      }
                    : {
                        ok: false,
                        visible: ack.visible,
                        openedInMiniBrowser: ack.url || target,
                        error: ack.reason || 'mini browser did not confirm load',
                        note: '页面还没确认打开成功，必须如实告诉用户还没打开/没确认打开，绝不能说已经打开好了；可以再试一次。',
                      },
                });
              }
            } else {
              setWorkspaceTab('browser');
              setWorkspaceOpen(true);
              responses.push({ id: call.id, name: call.name, response: { ok: true, openedMiniBrowser: true, visible: true } });
            }
          } else {
            // 真执行：此前这里直接回假 ok（handledInHub），音乐不响、图不出现、页面不动，
            // AI 却以为做完了。现在走与悬浮伙伴相同的执行器，没做成回真结果。
            try {
              const fb = await executeGeminiToolCall(call.name, args as Record<string, unknown>, controlHandlersRef.current);
              // 语音生图：图必须真渲染进本页聊天消息后才回执 imageDisplayedInChat，
              // 否则 AI 会在图还没出现时就说「图片已经生成好啦」。
              let response = fb.response;
              if (fb.imageUrl) {
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    role: 'assistant' as const,
                    content: fb.summary,
                    timestamp: new Date().toISOString(),
                    images: [fb.imageUrl as string],
                  },
                ]);
                response = { ...fb.response, imageDisplayedInChat: true };
              } else if (call.name === 'generate_image') {
                response = { ...fb.response, ok: false, imageDisplayedInChat: false };
              }
              responses.push({ id: call.id, name: call.name, response });
            } catch {
              responses.push({ id: call.id, name: call.name, response: { ok: false, error: 'tool execution failed in AI Hub' } });
            }
          }
        }
        emitLiveAction('');
        if (ws.readyState === WebSocket.OPEN && responses.length > 0) {
          ws.send(JSON.stringify({ type: 'tool_response', responses }));
        }
        })();
        return;
      }

      if (msg.type === 'turn_complete') {
        clearVoiceThinking();
        liveInputMsgIdRef.current = null;
        liveOutputMsgIdRef.current = null;
        audioClient.setAssistantOutputting(false);
        const finishTurn = () => {
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          if (liveActiveRef.current) {
            liveSuppressUntilRef.current = Math.max(liveSuppressUntilRef.current, Date.now() + 700);
            setLivePhase('listening');
            livePhaseRef.current = 'listening';
          }
        };
        if (!audioClient.isPlayingOutput()) {
          finishTurn();
        } else {
          if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
          liveCheckIdleTimerRef.current = window.setInterval(() => {
            if (!liveActiveRef.current) {
              if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
              liveCheckIdleTimerRef.current = null;
              return;
            }
            if (!audioClient.isPlayingOutput()) {
              if (liveCheckIdleTimerRef.current) window.clearInterval(liveCheckIdleTimerRef.current);
              liveCheckIdleTimerRef.current = null;
              finishTurn();
            }
          }, 120);
        }
      }
    };

    ws.onerror = () => {
      if (!liveFailed && liveActiveRef.current) {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        startHubSpeechFallback();
      }
    };

    ws.onclose = () => {
      if (!liveFailed && liveActiveRef.current && liveEngineRef.current === 'gemini-live') {
        liveFailed = true;
        audioClient.dispose();
        liveAudioRef.current = null;
        startHubSpeechFallback();
      }
    };
  }, [hubCompanionEdition.name, isZh, lang, sessionId, startHubSpeechFallback, stopHubLiveVoice, stopLiveAiOutput, clearVoiceThinking]);

  const toggleHubLiveVoice = useCallback(() => {
    if (liveActiveRef.current) {
      stopHubLiveVoice();
    } else {
      void startHubLiveVoice();
    }
  }, [startHubLiveVoice, stopHubLiveVoice]);

  // Sample live audio energies for avatar ring & equalizer bars
  useEffect(() => {
    if (!liveVoiceActive) return;
    const id = window.setInterval(() => {
      const client = liveAudioRef.current;
      if (client) {
        setLiveEnergy(client.getEnergies());
      } else {
        setLiveEnergy({
          input: livePhaseRef.current === 'listening' ? 0.32 : 0.08,
          output: isSpeakingRef.current ? 0.65 : 0,
        });
      }
    }, 50);
    return () => window.clearInterval(id);
  }, [liveVoiceActive]);

  // Clean up live voice resources on unmount
  useEffect(() => {
    return () => {
      stopHubLiveVoice();
    };
  }, [stopHubLiveVoice]);

  const handleClearChat = useCallback(() => {
    setSessionId(createLocalSessionId());
    setMessages([]);
    setAttachedDocs([]);
    setAttachedImages([]);
  }, []);

  const handleSelectThread = useCallback((threadId: string) => {
    const found = museThreads.find((t) => t.id === threadId);
    if (!found) return;
    setSessionId(found.id);
    setMessages(found.messages as Message[]);
    if (found.mode) setCapabilityMode(found.mode);
  }, [museThreads]);

  const handleTogglePinThread = useCallback((threadId: string) => {
    setMuseThreads((prev) => {
      const next = prev.map((t) => (t.id === threadId ? { ...t, pinned: !t.pinned } : t));
      saveMuseThreads(next);
      const updated = next.find((t) => t.id === threadId);
      if (updated) {
        void upsertMuseThreadBackend({
          id: updated.id,
          title: updated.title,
          preview: updated.preview,
          mode: updated.mode,
          pinned: Boolean(updated.pinned),
          messages: updated.messages,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        });
      }
      return next;
    });
  }, []);

  const handleDeleteThread = useCallback((threadId: string) => {
    setMuseThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      saveMuseThreads(next);
      return next;
    });
    void deleteMuseThreadBackend(threadId);
    if (threadId === sessionId) {
      setSessionId(createLocalSessionId());
      setMessages([]);
    }
  }, [sessionId]);

  const handleSavePersonalSpace = useCallback((space: MusePersonalSpace) => {
    setPersonalSpaces((prev) => {
      const exists = prev.some((s) => s.id === space.id);
      const next = exists
        ? prev.map((s) => (s.id === space.id ? space : s))
        : [space, ...prev];
      savePersonalSpaces(next);
      return next;
    });
    void saveMuseSpaceBackend({
      id: space.id,
      title: space.title,
      subtitle: space.subtitle,
      prompt: space.prompt,
      mode: space.mode,
      kind: space.kind || (space.html ? 'app' : 'routine'),
      html: space.html,
      pinned: Boolean(space.pinned),
      builtIn: Boolean(space.builtIn),
    });
  }, []);

  const handleTogglePinSpace = useCallback((spaceId: string) => {
    setPersonalSpaces((prev) => {
      const next = prev.map((s) => (s.id === spaceId ? { ...s, pinned: !s.pinned } : s));
      savePersonalSpaces(next);
      const updated = next.find((s) => s.id === spaceId);
      if (updated) {
        void saveMuseSpaceBackend({
          id: updated.id,
          title: updated.title,
          subtitle: updated.subtitle,
          prompt: updated.prompt,
          mode: updated.mode,
          kind: updated.kind || (updated.html ? 'app' : 'routine'),
          html: updated.html,
          pinned: Boolean(updated.pinned),
          builtIn: Boolean(updated.builtIn),
        });
      }
      return next;
    });
  }, []);

  const handleDeletePersonalSpace = useCallback((spaceId: string) => {
    setPersonalSpaces((prev) => {
      const next = prev.filter((s) => s.id !== spaceId);
      savePersonalSpaces(next);
      return next;
    });
    void deleteMuseSpaceBackend(spaceId);
    setActiveSpaceId((curr) => (curr === spaceId ? null : curr));
  }, []);

  const handlePinHtmlArtifactAsSpace = useCallback(
    (html: string, _codeLang: string) => {
      const titleMatch = html.match(/<title>([^<]{2,36})<\/title>/i) || html.match(/<h1[^>]*>([^<]{2,28})<\/h1>/i);
      const derivedTitle = titleMatch?.[1]?.trim() || (isZh ? '对话生成的专属空间' : 'Generated Space');
      const nextSpace: MusePersonalSpace = {
        id: `space_${Date.now().toString(36)}`,
        title: derivedTitle,
        subtitle: isZh ? '从对话一键固定的交互式微应用' : 'Pinned interactive mini-app from chat',
        prompt: derivedTitle,
        mode: 'code',
        kind: 'app',
        html,
        pinned: true,
        updatedAt: Date.now(),
        builtIn: false,
      };
      handleSavePersonalSpace(nextSpace);
      setActiveSpaceId(nextSpace.id);
      setActiveSurface('spaces');
    },
    [handleSavePersonalSpace, isZh]
  );

  const handleOpenSpaceFromSidebar = useCallback(
    (sp: MusePersonalSpace) => {
      if (sp.html) {
        setActiveSpaceId(sp.id);
        setActiveSurface('spaces');
      } else {
        setActiveSurface('chat');
        setCapabilityMode(sp.mode);
        void handleSend(sp.prompt, sp.mode);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleAddMemory = async () => {
    const clean = newMemoryText.trim();
    if (!clean) return;
    try {
      const res = await fetch('/api/ai/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
        body: JSON.stringify({ summary: clean, category: newMemoryCategory, importance: 8, profileKey: getAiProfileKey() }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setNewMemoryText('');
        void fetchMemories();
      }
    } catch {}
  };

  const handleSaveMemoryEdit = async (id: string) => {
    const clean = editingMemoryText.trim();
    if (!clean) return;
    try {
      const res = await fetch(`/api/ai/memories/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
        body: JSON.stringify({ summary: clean, profileKey: getAiProfileKey() }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setEditingMemoryId(null);
        setEditingMemoryText('');
        void fetchMemories();
      }
    } catch {}
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const res = await fetch(`/api/ai/memories/${encodeURIComponent(id)}?profileKey=${encodeURIComponent(getAiProfileKey())}`, {
        method: 'DELETE',
        headers: aiMemoryTokenHeaders(),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch {}
  };

  const parseThoughtAndAnswer = (content: string) => {
    const raw = String(content || '');
    const thinkMatch = raw.match(/<think>([\s\S]*?)<\/think>/);
    const cleaned = stripAiTags(raw, true);
    if (thinkMatch) {
      return {
        thought: thinkMatch[1].trim(),
        answer: cleaned,
      };
    }
    return { thought: null, answer: cleaned };
  };

  const modes: Array<{ id: AiCapabilityMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'general', label: isZh ? '日常' : 'General', icon: Bot },
    { id: 'deep', label: isZh ? '深度思考' : 'Deep', icon: Brain },
    { id: 'research', label: isZh ? '联网调研' : 'Research', icon: Search },
    { id: 'code', label: isZh ? '代码工程' : 'Code', icon: Code2 },
    { id: 'translate', label: isZh ? '翻译写作' : 'Write', icon: Languages },
  ];

  const openWorkspaceTo = (tab: WorkspaceTab) => {
    setShowHubMenu(false);
    if (workspaceOpen && workspaceTab === tab) {
      setWorkspaceOpen(false);
    } else {
      setWorkspaceTab(tab);
      setWorkspaceOpen(true);
    }
  };

  // MuseSidebarDrawer handles backdrop click, Escape key, and explicit close button directly.

  const companionDisplayName = 'ONE AI'; // Boss 2026-12-01：旧伙伴名全删，AI 中心只用 ONE AI

  // 状态条实时动作：工具执行中的动作文字优先；小浏览器找视频/打开视频中也算真实动作。
  // 播放器未开始（-1）/已载入未播（5）/缓冲（3）都算「正在打开」，此前只认缓冲，
  // 播放器停在封面时状态条就掉回「我在听呢」假装没事干。
  // 播放中（1）同样是真实状态（用户 2026-11-28 17:00 实测：视频真播时状态行仍只写聆听）：
  // 视频在播就显示「正在播放视频…」，暂停（2）是用户主动停的，回到聆听等用户说话。
  const browserActionText =
    browserActivity?.kind === 'yt-search'
      ? (isZh ? '正在帮你找视频…' : 'Finding videos…')
      : browserActivity?.kind === 'yt-video' &&
          (browserActivity.playerState === -1 || browserActivity.playerState === 5 || browserActivity.playerState === 3)
        ? (isZh ? '正在帮你打开视频…' : 'Opening video…')
        : browserActivity?.kind === 'yt-video' && browserActivity.playerState === 1
          ? (isZh ? '正在播放视频…' : 'Playing video…')
          : browserActivity?.kind === 'page' && browserActivity.loading
            ? (isZh ? '正在打开网页…' : 'Opening page…')
            : '';
  const liveActionText = liveActionLabel || browserActionText;
  // 真干活信号（查资料/打开网页/工具执行中）：只认工具执行动作与查资料工作台，
  // 不含视频播放状态——播视频时伙伴面对用户，不看电脑。
  // 视频真播起来后强制不算干活：打开视频的动作标签有 30 秒兜底清除，播起来后若还挂着，
  // 头像会一直侧身看电脑（用户 2026-11-28 20:57 截图实证），必须以真实播放状态为准。
  const hubWorking =
    (Boolean(workPanel && !workPanel.done) || Boolean(liveActionLabel)) && !watchingVideoNow;

  // 实时面部情绪与微表情驱动：根据当前对话内容与互动状态实时微调笑眼、眉形、嘴角弧度与活力
  const hubLiveEmotion = React.useMemo(() => {
    if (hubWorking || isLoading || livePhase === 'thinking' || livePhase === 'connecting') {
      return { emotion: 'thinking', intensity: 0.68 };
    }
    let lastUser = '';
    let lastAi = '';
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!lastAi && m.role === 'assistant' && m.content) lastAi = m.content;
      if (!lastUser && m.role === 'user' && m.content) lastUser = m.content;
      if (lastAi && lastUser) break;
    }
    if (!lastAi && !lastUser) {
      return { emotion: liveVoiceActive ? 'cheerful' : 'calm', intensity: liveVoiceActive ? 0.52 : 0.45 };
    }
    const combinedText = `${lastUser} ${lastAi}`;
    if (/人家|讨厌|哼|嘛|好不好|陪我|抱抱|撒娇|拜托|求你|不要嘛|理我|想你|亲亲|么么|哄我|笨蛋|坏蛋|可爱|么么哒|娇|羞/i.test(combinedText)) {
      return { emotion: 'coquettish', intensity: 0.94 };
    }
    const analysis = analyzeDialogueEmotion(lastUser, lastAi);
    if (analysis.emotion === 'calm' && /开心|高兴|太好了|真棒|恭喜|喜欢|谢谢|感谢|棒极了|哈哈|嘻嘻|😊|😄|😁|🎉|❤️|great|happy|glad|awesome|love|thank/i.test(combinedText)) {
      return { emotion: 'cheerful', intensity: 0.86 };
    }
    return { emotion: analysis.emotion, intensity: analysis.intensity };
  }, [hubWorking, isLoading, livePhase, liveVoiceActive, messages]);

  const openStudio = useCallback((tab: AiStudioTab = 'tools') => {
    setStudioTab(tab);
    setShowHubMenu(false);
    setShowStudioDrawer(true);
  }, []);

  const slashCommands = React.useMemo(() => filterSlashCommands(promptInput), [promptInput]);

  useEffect(() => {
    setSlashSelectedIdx(0);
  }, [promptInput]);

  const handleSelectSlashCommand = useCallback(
    (item: SlashCommandItem) => {
      if (item.action.kind === 'studio') {
        setPromptInput('');
        openStudio(item.action.tab);
        return;
      }
      if (item.action.kind === 'surface') {
        setPromptInput('');
        if (item.action.surface !== 'spaces') setActiveSpaceId(null);
        setActiveSurface(item.action.surface);
        return;
      }
      if (item.action.kind === 'clear') {
        setPromptInput('');
        handleClearChat();
        return;
      }
      if (item.action.mode) {
        setCapabilityMode(item.action.mode);
      }
      const nextText = isZh ? item.action.zhText : item.action.enText;
      setPromptInput(nextText);
      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextText.length, nextText.length);
          el.style.height = 'auto';
          el.style.height = `${Math.min(130, Math.max(36, el.scrollHeight))}px`;
        }
      });
    },
    [handleClearChat, isZh, openStudio]
  );

  const handleExportMarkdown = useCallback(() => {
    if (messages.length === 0) return;
    const lines = [
      `# ONE AI Center · ${new Date().toLocaleString(isZh ? 'zh-CN' : 'en-US')}`,
      '',
    ];
    for (const m of messages) {
      const speaker = m.role === 'user' ? (isZh ? '用户' : 'User') : companionDisplayName;
      lines.push(`## ${speaker}`);
      lines.push('');
      lines.push(m.content || '');
      if (Array.isArray(m.sources) && m.sources.length > 0) {
        lines.push('');
        lines.push(isZh ? '**参考来源：**' : '**Sources:**');
        for (const s of m.sources) {
          lines.push(`- [${s.title || s.url}](${s.url})`);
        }
      }
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `one-ai-session-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [companionDisplayName, isZh, messages]);

  const handleRetryMessage = useCallback(
    (assistantMsgId: string) => {
      if (isLoading) return;
      const idx = messages.findIndex((m) => m.id === assistantMsgId);
      if (idx <= 0) return;
      for (let i = idx - 1; i >= 0; i -= 1) {
        if (messages[i].role === 'user' && messages[i].content.trim()) {
          const priorHistory = messages.slice(0, i);
          void handleSendRef.current(messages[i].content.trim(), messages[i].mode, {
            skipAppendUserMsg: true,
            replaceAssistantId: assistantMsgId,
            historyOverride: priorHistory,
          });
          return;
        }
      }
    },
    [isLoading, messages]
  );

  const handleSwitchVersion = useCallback((assistantMsgId: string, nextIndex: number) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== assistantMsgId || !Array.isArray(m.versions) || m.versions.length === 0) return m;
        const clamped = Math.min(Math.max(0, nextIndex), m.versions.length - 1);
        const ver = m.versions[clamped];
        if (!ver) return m;
        return {
          ...m,
          activeVersionIndex: clamped,
          content: ver.content,
          model: ver.model ?? m.model,
          timestamp: ver.timestamp ?? m.timestamp,
          tokens: ver.tokens,
          recalledMemories: ver.recalledMemories,
          sources: ver.sources,
          createdFile: ver.createdFile,
          savedCount: ver.savedCount,
          movies: ver.movies,
          images: ver.images,
          timeline: ver.timeline,
          timelinePlan: ver.timelinePlan,
          orchestratorSubtasks: ver.orchestratorSubtasks,
          thinkingMs: ver.thinkingMs,
          followUps: ver.followUps,
        };
      })
    );
  }, []);

  const handleEditUserMessage = useCallback(
    (userMsgId: string, nextText: string) => {
      if (isLoading) return;
      const trimmed = nextText.trim();
      if (!trimmed) return;
      const idx = messages.findIndex((m) => m.id === userMsgId && m.role === 'user');
      if (idx < 0) return;
      const targetUserMsg = messages[idx];
      const priorHistory = messages.slice(0, idx);
      const updatedUserMsg: Message = {
        ...targetUserMsg,
        content: trimmed,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages([...priorHistory, updatedUserMsg]);
      void handleSendRef.current(trimmed, targetUserMsg.mode, {
        skipAppendUserMsg: true,
        historyOverride: priorHistory,
      });
    },
    [isLoading, messages]
  );

  const handleSelectFollowUp = useCallback((promptText: string) => {
    if (!promptText.trim()) return;
    void handleSendRef.current(promptText.trim());
  }, []);

  const handleRowSpeak = useCallback((text: string) => {
    void speakText(text);
  }, []);

  const handleRowSaveCode = useCallback(
    (code: string, codeLang: string) => {
      void handleSaveCodeBlockToComputer(code, codeLang);
    },
    [handleSaveCodeBlockToComputer]
  );

  const handleRowOpenUrl = useCallback(
    (url: string) => {
      void navigateMiniBrowser(url, true);
    },
    [navigateMiniBrowser]
  );

  const handleRowOpenCreatedFile = useCallback((fileName: string) => {
    setActiveFileName(fileName);
    setFileRefreshTick((t) => t + 1);
    setWorkspaceOpen(true);
    setWorkspaceTab('computer');
  }, []);

  const handleRowInspectTrace = useCallback(() => {
    openStudio('traces');
  }, [openStudio]);

  const resolveRowAssetUrl = useCallback((src: string) => (src.startsWith('/') ? apiUrl(src) : src), []);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '.') {
        e.preventDefault();
        setShowStudioDrawer((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleClearChat();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [handleClearChat]);

  return (
    <div
      onPointerDown={() => {
        // 任意一次触摸都顺带尝试解锁视频声音（系统只认手势，借用户本来就要点的那一下）
        try {
          window.dispatchEvent(new CustomEvent('eo-audio-unlock'));
        } catch {}
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer?.files?.length) {
          void handleImageFiles(e.dataTransfer.files);
        }
      }}
      className={`one-ai-center relative flex h-full min-h-0 flex-col bg-[#FFFFFF] pt-[var(--one-safe-top)] text-[#111111] ${sysKbOpen ? 'pb-0' : 'pb-[var(--one-safe-bottom)]'}`}
    >
      {/* Swiss Full-Canvas Drag-and-Drop Overlay */}
      {isDragOver && (
        <div
          onDragLeave={() => setIsDragOver(false)}
          className="pointer-events-none fixed inset-0 z-[96] flex items-center justify-center bg-[#FFFFFF]/90"
        >
          <div className="border border-dashed border-[#111111] bg-[#FFFFFF] px-10 py-8 text-center">
            <Paperclip className="mx-auto mb-2.5 h-5 w-5 text-[#2563EB]" />
            <div className="text-[15px] font-medium text-[#111111]">
              {isZh ? '松手即可加入当前对话' : 'Drop files into dialogue'}
            </div>
            <div className="mt-1 font-mono text-[11.5px] text-[#6B6B68]">
              {isZh ? '支持图片、文本、Markdown、CSV、JSON 与代码文件' : 'Images, text, Markdown, CSV, JSON & code files'}
            </div>
          </div>
        </div>
      )}

      {/* Main Swiss Shell: 248px Docked Desktop Catalog Rail + Primary Viewport + Split Workspace */}
      <div ref={splitContainerRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Persistent Desktop Swiss Catalog Rail */}
        {desktopSidebarOpen && (
          <div className="hidden h-full lg:flex">
            <MuseSidebarDrawer
              open
              variant="docked"
              isZh={isZh}
              companionName={companionDisplayName}
              activeSurface={activeSurface}
              activeSpaceId={activeSpaceId}
              currentSessionId={sessionId}
              threads={museThreads}
              spaces={personalSpaces}
              capabilityMode={capabilityMode}
              modes={modes}
              workspaceOpen={workspaceOpen}
              workspaceTab={workspaceTab}
              workspaceFileCount={workspaceFileCount}
              memoryCount={memories.length}
              unreadFeedCount={unreadFeedCount}
              activeGoalsCount={activeGoalsCount}
              hasMessages={messages.length > 0}
              isAdmin={isAdmin}
              onClose={() => setDesktopSidebarOpen(false)}
              onSelectSurface={(surf) => {
                if (surf === 'spaces' && activeSurface === 'spaces') setActiveSpaceId(null);
                else if (surf !== 'spaces') setActiveSpaceId(null);
                setActiveSurface(surf);
              }}
              onNewChat={handleClearChat}
              onSelectThread={handleSelectThread}
              onTogglePinThread={handleTogglePinThread}
              onDeleteThread={handleDeleteThread}
              onOpenSpace={handleOpenSpaceFromSidebar}
              onDeleteSpace={handleDeletePersonalSpace}
              onSelectMode={setCapabilityMode}
              onOpenBrowser={() => openWorkspaceTo('browser')}
              onOpenComputer={() => openWorkspaceTo('computer')}
              onOpenStudio={() => openStudio('tools')}
              onExportMarkdown={handleExportMarkdown}
              onOpenAdmin={() => setShowAdminConsole(true)}
              onBack={onBack}
            />
          </div>
        )}

        {/* Primary Active Surface Pane */}
        <section
          className={`one-ai-center-pane relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#FFFFFF] transition-[width] ${
            workspaceOpen
              ? workspaceExpanded
                ? 'hidden'
                : 'hidden lg:flex'
              : 'flex'
          }`}
        >
          {/* Minimalist 48px Top Header (Sidebar Toggle + Quiet Title + Profile/Close) */}
          <header className="flex h-12 shrink-0 items-center justify-between gap-4 bg-[#FFFFFF] px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              {/* Mobile Slide-In Sidebar Trigger */}
              <div ref={hubMenuRef} className="lg:hidden">
                <button
                  type="button"
                  onClick={() => setShowHubMenu((v) => !v)}
                  aria-label={isZh ? '打开侧边栏' : 'Open sidebar'}
                  aria-expanded={showHubMenu}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B6B68] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] cursor-pointer"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              </div>

              {/* Desktop Collapsible Sidebar Trigger */}
              {!desktopSidebarOpen && (
                <button
                  type="button"
                  onClick={() => setDesktopSidebarOpen(true)}
                  aria-label={isZh ? '展开侧边栏' : 'Expand sidebar'}
                  title={isZh ? '侧边栏与历史对话' : 'Sidebar & History'}
                  className="hidden h-8 w-8 items-center justify-center rounded-lg text-[#6B6B68] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] lg:flex cursor-pointer"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              )}

              {/* Contextual Title / Back from Non-Chat Surface */}
              {activeSurface === 'chat' ? (
                <div className="flex min-w-0 items-center gap-2">
                  {messages.length > 0 && (
                    <span className="truncate text-[13.5px] font-medium text-[#374151]">
                      {museThreads.find((t) => t.id === sessionId)?.title || (isZh ? '新对话' : 'New Dialogue')}
                    </span>
                  )}
                  {liveActionText && (
                    <span className="hidden items-center gap-1.5 font-mono text-[11px] text-[#2563EB] sm:inline-flex whitespace-nowrap shrink-0">
                      {messages.length > 0 && <span aria-hidden="true">·</span>}
                      <span>{liveActionText}</span>
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setActiveSurface('chat')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-2.5 text-[12px] font-medium text-[#111111] transition-colors hover:bg-[#F9FAFB] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{isZh ? '返回对话' : 'Back to Dialogue'}</span>
                  </button>
                  <span className="truncate text-[13px] font-medium text-[#6B7280]">
                    {activeSurface === 'feed'
                      ? isZh ? '动态与灵感' : 'Feed & Ideas'
                      : activeSurface === 'goals'
                        ? isZh ? '目标与多智能体协作' : 'Goals & Multi-Agent'
                        : activeSurface === 'spaces'
                          ? isZh ? '专属空间' : 'Spaces'
                          : isZh ? '云端工作区与哨兵' : 'Cloud Workspace & Sentinel'}
                  </span>
                </div>
              )}
            </div>

            {/* Right Minimal Controls: New Chat (only when chatting) + Avatar + Close */}
            <div className="flex shrink-0 items-center gap-1.5">
              {activeSurface === 'chat' && messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearChat}
                  title={isZh ? '开启新对话' : 'New chat'}
                  aria-label={isZh ? '开启新对话' : 'New chat'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
              {onOpenProfile && currentUser && (
                <ProfileAvatarButton
                  currentUser={currentUser}
                  onOpenProfile={onOpenProfile}
                  size={30}
                  className="border border-[#E5E7EB]"
                />
              )}
              {onBack && (
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(new Event('one-close-live-companion'));
                    onBack();
                  }}
                  aria-label={isZh ? '返回主页' : 'Back to home'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111111] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </header>

          {/* Non-Chat Muse Surfaces */}
          {activeSurface !== 'chat' ? (
            <div className="flex min-h-0 flex-1 flex-col bg-[#FFFFFF]">
              {activeSurface === 'feed' && (
                <MuseFeedIdeasSurface
                  isZh={isZh}
                  companionName={companionDisplayName}
                  memories={memories}
                  onStartChat={(prompt, mode) => {
                    setActiveSurface('chat');
                    if (mode) setCapabilityMode(mode);
                    void handleSend(prompt, mode);
                  }}
                  onBuildSpace={(ideaPrompt) => {
                    setDraftSpaceIdea(ideaPrompt);
                    setActiveSpaceId(null);
                    setActiveSurface('spaces');
                  }}
                  onOpenSurface={(surf) => {
                    if (surf !== 'spaces') setActiveSpaceId(null);
                    setActiveSurface(surf);
                  }}
                  onOpenBrowser={() => {
                    setActiveSurface('chat');
                    openWorkspaceTo('browser');
                  }}
                  onNavigateTab={onNavigateTab}
                />
              )}

              {activeSurface === 'goals' && (
                <MuseGoalsSurface
                  isZh={isZh}
                  sessionId={sessionId}
                  onOpenUrl={(url) => {
                    setActiveSurface('chat');
                    void navigateMiniBrowser(url, true);
                  }}
                  onSaveCodeToComputer={(code, codeLang) => {
                    setActiveSurface('chat');
                    void handleSaveCodeBlockToComputer(code, codeLang);
                  }}
                  onContinueInChat={(prompt) => {
                    setActiveSurface('chat');
                    setCapabilityMode('deep');
                    void handleSend(prompt, 'deep');
                  }}
                />
              )}

              {activeSurface === 'spaces' && (
                <MuseSpacesSurface
                  isZh={isZh}
                  spaces={personalSpaces}
                  activeSpaceId={activeSpaceId}
                  draftIdeaPrompt={draftSpaceIdea}
                  onConsumeDraftIdea={() => setDraftSpaceIdea('')}
                  onSelectSpace={setActiveSpaceId}
                  onSaveSpace={handleSavePersonalSpace}
                  onTogglePinSpace={handleTogglePinSpace}
                  onDeleteSpace={handleDeletePersonalSpace}
                  onLaunchRoutine={(sp) => {
                    setActiveSurface('chat');
                    setCapabilityMode(sp.mode);
                    void handleSend(sp.prompt, sp.mode);
                  }}
                  onOpenInComputer={(code, codeLang) => {
                    setActiveSurface('chat');
                    void handleSaveCodeBlockToComputer(code, codeLang);
                  }}
                />
              )}

              {activeSurface === 'vm' && (
                <MuseCloudVmSurface
                  isZh={isZh}
                  isBoss={Boolean(isBoss || isAdmin)}
                  fallbackMemories={memories}
                  onOpenLiveBrowser={() => {
                    setActiveSurface('chat');
                    openWorkspaceTo('browser');
                  }}
                  onOpenStudio={(t) => openStudio(t || 'tools')}
                  onOpenMiniComputer={() => {
                    setActiveSurface('chat');
                    openWorkspaceTo('computer');
                  }}
                  onDeleteFallbackMemory={(id) => void handleDeleteMemory(id)}
                  onMemoriesChanged={() => void fetchMemories()}
                />
              )}
            </div>
          ) : (
            <>
              {/* Inline Legacy Memory Panel (if triggered via shortcut) */}
              {showMemoryDrawer && (
                <div className="mx-auto mt-3 w-full max-w-[780px] shrink-0 px-4 sm:px-6">
                  <div className="border border-[#E4E4E0] bg-[#F7F7F5] p-4">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-[#111111]">
                        {isZh ? '长期记忆' : 'PERSISTENT MEMORY'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowMemoryDrawer(false)}
                        className="text-[#6B6B68] hover:text-[#111111] cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mb-2.5 flex flex-col gap-2 sm:flex-row">
                      <select
                        value={newMemoryCategory}
                        onChange={(e) => setNewMemoryCategory(e.target.value as MemoryItem['category'])}
                        className="h-8 border border-[#E4E4E0] bg-[#FFFFFF] px-2.5 text-xs text-[#111111] outline-none"
                      >
                        {(Object.keys(CATEGORY_LABELS) as MemoryItem['category'][]).map((cat) => (
                          <option key={cat} value={cat}>
                            {isZh ? CATEGORY_LABELS[cat].zh : CATEGORY_LABELS[cat].en}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={newMemoryText}
                        onChange={(e) => setNewMemoryText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAddMemory();
                          }
                        }}
                        placeholder={isZh ? '添加一条重要偏好或目标…' : 'Add a preference or goal…'}
                        className="h-8 flex-1 border border-[#E4E4E0] bg-[#FFFFFF] px-3 text-xs text-[#111111] outline-none focus:border-[#111111]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddMemory()}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 bg-[#111111] px-3 text-xs font-medium text-[#FFFFFF] hover:bg-[#111827] cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isZh ? '保存' : 'Save'}</span>
                      </button>
                    </div>
                    {memoryLoading ? (
                      <p className="text-xs text-[#6B6B68]">{isZh ? '读取中…' : 'Loading…'}</p>
                    ) : memories.length === 0 ? (
                      <p className="text-xs text-[#6B6B68]">
                        {isZh ? '暂无长期记忆，对话中说“记住…”也会自动存进来。' : 'No saved memories yet.'}
                      </p>
                    ) : (
                      <div className="max-h-36 divide-y divide-[#E4E4E0] overflow-y-auto border-t border-[#E4E4E0] pt-1">
                        {memories.map((m) => (
                          <div key={m.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <span className="mr-2 font-mono text-[10.5px] text-[#6B6B68]">
                                {isZh ? CATEGORY_LABELS[m.category]?.zh || m.category : CATEGORY_LABELS[m.category]?.en || m.category}
                              </span>
                              {editingMemoryId === m.id ? (
                                <div className="mt-1 flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={editingMemoryText}
                                    onChange={(e) => setEditingMemoryText(e.target.value)}
                                    className="h-7 flex-1 border border-[#111111] bg-[#FFFFFF] px-2 text-xs outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveMemoryEdit(m.id)}
                                    className="bg-[#111111] px-2.5 py-1 text-[11px] text-[#FFFFFF] cursor-pointer"
                                  >
                                    {isZh ? '保存' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingMemoryId(null)}
                                    className="text-[11px] text-[#6B6B68] cursor-pointer"
                                  >
                                    {isZh ? '取消' : 'Cancel'}
                                  </button>
                                </div>
                              ) : (
                                <span className="break-words text-[#111111]">{m.summary}</span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label={isZh ? '编辑记忆' : 'Edit memory'}
                                onClick={() => {
                                  setEditingMemoryId(m.id);
                                  setEditingMemoryText(m.summary);
                                }}
                                className="inline-flex h-7 w-7 items-center justify-center text-[#6B6B68] hover:text-[#111111] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={isZh ? '删除记忆' : 'Delete memory'}
                                onClick={() => void handleDeleteMemory(m.id)}
                                className="inline-flex h-7 w-7 items-center justify-center text-[#6B6B68] hover:text-[#2563EB] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Pure Minimalist Dialogue Stream */}
              <div
                ref={chatScrollRef}
                onScroll={handleChatScroll}
                style={{ fontFamily: AI_EDITORIAL_FONT }}
                className={`one-ai-chat-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#FFFFFF] px-4 sm:px-8 ${
                  messages.length === 0 ? 'flex flex-col justify-end' : ''
                }`}
              >
                <div className={`mx-auto flex w-full max-w-[740px] flex-col ${messages.length === 0 ? 'pb-6' : 'pt-6 pb-6 sm:pt-8'}`}>
                  {messages.length === 0 && (
                    <div className="mx-auto flex w-full max-w-[600px] flex-col items-center text-center pb-2">
                      <h1 className="text-[26px] font-semibold tracking-[-0.025em] text-[#111111] sm:text-[32px]">
                        {isZh ? '有什么可以帮您？' : 'What can I help with?'}
                      </h1>
                    </div>
                  )}

                  {messages.length > 0 && (() => {
                    let latestAssistantId: string | null = null;
                    for (let i = messages.length - 1; i >= 0; i -= 1) {
                      if (messages[i].role === 'assistant') {
                        latestAssistantId = messages[i].id;
                        break;
                      }
                    }
                    let userTurnCount = 0;
                    return (
                      <div className="pb-4">
                        {messages.map((msg) => {
                          if (msg.role === 'user') userTurnCount += 1;
                          const rowIsStreaming =
                            msg.id === streamingMessageId ||
                            (isLoading &&
                              msg.role === 'assistant' &&
                              msg.id === messages[messages.length - 1]?.id &&
                              !String(msg.content || '').trim());
                          return (
                            <AiChatMessageRow
                              key={msg.id}
                              msg={msg}
                              isZh={isZh}
                              isStreaming={rowIsStreaming}
                              isLoading={isLoading}
                              isLatestAssistant={msg.id === latestAssistantId}
                              copiedId={copiedId}
                              liveActionText={rowIsStreaming ? liveActionText : ''}
                              streamingThinkingSec={rowIsStreaming ? streamingThinkingSec : 0}
                              resolveAssetUrl={resolveRowAssetUrl}
                              onCopy={handleCopy}
                              onSpeak={handleRowSpeak}
                              onRetry={handleRetryMessage}
                              onSwitchVersion={handleSwitchVersion}
                              onEditUserMessage={handleEditUserMessage}
                              onSelectFollowUp={handleSelectFollowUp}
                              onSaveCodeToComputer={handleRowSaveCode}
                              onPinAsSpace={handlePinHtmlArtifactAsSpace}
                              onOpenUrl={handleRowOpenUrl}
                              onOpenCreatedFile={handleRowOpenCreatedFile}
                              onInspectTrace={handleRowInspectTrace}
                              onSaveToFlashcard={handleSaveAssistantToFlashcard}
                              savedFlashcardId={savedFlashcardId}
                              onOpenLanguageCenter={() => openLanguageCenterWithTarget({ targetTab: 'flashcards' })}
                            />
                          );
                        })}

                        {isLoading &&
                          !streamingMessageId &&
                          !(
                            messages[messages.length - 1]?.role === 'assistant' &&
                            !String(messages[messages.length - 1]?.content || '').trim()
                          ) && (
                            <div className="my-3 inline-flex items-center gap-2.5 border border-[#E4E4E0] bg-[#F7F7F5] px-3 py-1.5 text-xs text-[#6B6B68]">
                              <WorkingDots className="text-[#2563EB]" />
                              <span>
                                {liveActionText ||
                                  (workPanel && !workPanel.done
                                    ? workPanel.steps[workPanel.steps.length - 1]
                                    : isZh ? '正在推演…' : 'Reasoning…')}
                              </span>
                            </div>
                          )}

                        {workPanel &&
                          !workPanel.done &&
                          streamingMessageId &&
                          String(messages.find((m) => m.id === streamingMessageId)?.content || '').trim().length > 0 && (
                            <div className="my-2 inline-flex items-center gap-2 border border-[#E4E4E0] bg-[#F7F7F5] px-3 py-1.5 text-xs text-[#6B6B68]">
                              <WorkingDots className="text-[#2563EB]" />
                              <span className="truncate">
                                {liveActionText || workPanel.steps[workPanel.steps.length - 1] || (isZh ? '正在执行…' : 'Working…')}
                              </span>
                            </div>
                          )}

                        {streamingMessageId && liveTimeline.length > 0 && (
                          <div className="my-3 w-full max-w-[580px]">
                            <TaskTimeline
                              steps={liveTimeline}
                              plan={livePlan}
                              isZh={isZh}
                              compact
                              onInspectTrace={() => openStudio('traces')}
                            />
                          </div>
                        )}

                        {/* Inline Mini Browser Frame (Swiss 1px Frame) */}
                        {browserActivity && !workspaceOpen && (
                          <div className={`my-4 ${miniPortrait ? 'w-[min(300px,62vw)]' : 'w-full max-w-[580px]'} shrink-0`}>
                            <div
                              ref={miniBoxRef}
                              className={`${miniPortrait ? 'aspect-[9/16]' : 'aspect-video'} w-full shrink-0 overflow-hidden border border-[#E4E4E0] bg-black`}
                            />
                            <div className="mt-1.5 flex items-start gap-2 border-b border-[#E4E4E0] pb-2">
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12.5px] font-medium text-[#111111]">
                                  {browserActivity.kind === 'yt-video'
                                    ? browserActivity.title ||
                                      (browserActivity.platform === 'bilibili'
                                        ? isZh ? 'B站视频' : 'Bilibili video'
                                        : isZh ? 'YouTube 视频' : 'YouTube video')
                                    : browserActivity.kind === 'yt-search'
                                      ? isZh
                                        ? `正在查找「${browserActivity.query || ''}」…`
                                        : `Finding "${browserActivity.query || ''}"…`
                                      : browserActivity.url || (isZh ? '小浏览器' : 'Mini browser')}
                                </span>
                                <span className="mt-0.5 block truncate font-mono text-[11px] text-[#6B6B68] tabular-nums">
                                  {browserActivity.kind === 'yt-video'
                                    ? browserActivity.playerState === 1
                                      ? isZh
                                        ? browserActivity.platform === 'bilibili'
                                          ? '正在播放（B站）'
                                          : `${browserActivity.muted ? '静音播放中' : '正在播放'} ${Math.floor((browserActivity.currentTime || 0) / 60)}:${String((browserActivity.currentTime || 0) % 60).padStart(2, '0')}${browserActivity.duration ? ` / ${Math.floor(browserActivity.duration / 60)}:${String(browserActivity.duration % 60).padStart(2, '0')}` : ''}${browserActivity.quality ? ` · ${browserActivity.quality}` : ''}`
                                        : 'Playing'
                                      : browserActivity.playerState === 2
                                        ? isZh ? '已暂停' : 'Paused'
                                        : isZh ? '正在打开…' : 'Opening…'
                                    : browserActivity.loading
                                      ? isZh ? '正在打开…' : 'Opening…'
                                      : isZh ? '小浏览器运行中' : 'Mini browser active'}
                                </span>
                              </span>
                              <button
                                type="button"
                                aria-label={isZh ? '关闭小浏览器' : 'Close mini browser'}
                                onClick={closeMiniBrowserFully}
                                className="inline-flex h-6 w-6 shrink-0 items-center justify-center border border-transparent text-[#6B6B68] hover:border-[#E4E4E0] hover:text-[#111111] cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {flightMapOpen && (
                          <div className="my-4">
                            <FlightLiveMap isZh={isZh} seed={flightMapSeed} onClose={() => setFlightMapOpen(false)} />
                          </div>
                        )}

                        {osirisCard && (
                          <div className="my-4">
                            <OsirisLiveCard isZh={isZh} card={osirisCard} onClose={() => setOsirisCard(null)} />
                          </div>
                        )}

                        <div ref={chatEndRef} />
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Minimalist Centered / Docked Single-Input Composer */}
              <div
                style={{ fontFamily: AI_EDITORIAL_FONT }}
                className={`one-ai-composer-wrap relative mx-auto w-full max-w-[740px] shrink-0 bg-[#FFFFFF] px-4 sm:px-8 ${
                  messages.length === 0 ? 'pt-0 pb-[22vh] sm:pb-[26vh]' : sysKbOpen ? 'pt-2 pb-2' : 'pt-2 pb-5'
                }`}
              >
                {showScrollToBottom && messages.length > 0 && (
                  <div className="pointer-events-none absolute -top-10 left-0 right-0 z-20 flex justify-center">
                    <button
                      type="button"
                      onClick={() => scrollToBottom('smooth')}
                      className="pointer-events-auto inline-flex items-center gap-1.5 border border-[#111111] bg-[#FFFFFF] px-3 py-1 text-[11.5px] font-medium text-[#111111] transition-colors hover:bg-[#111111] hover:text-[#FFFFFF] cursor-pointer"
                    >
                      <ArrowDown className="h-3 w-3 text-[#2563EB]" />
                      <span>{isZh ? '回到底部' : 'Latest'}</span>
                    </button>
                  </div>
                )}

                {/* High-Risk Action Confirmation Gate */}
                {pendingTaskConfirm && (
                  <div className="mb-2.5 border border-[#2563EB] bg-[#FFFFFF] p-3.5">
                    <div className="flex items-start gap-3">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold text-[#111111]">
                          {isZh ? '需要你的屏幕确认' : 'Explicit Confirmation Required'}
                        </div>
                        <p className="mt-0.5 text-[12px] leading-relaxed text-[#6B6B68]">
                          {pendingTaskConfirm.summary}
                        </p>
                        <div className="mt-2.5 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={taskConfirmBusy}
                            onClick={() => void respondTaskConfirm('confirm')}
                            className="inline-flex h-8 items-center gap-1.5 bg-[#111827] px-3.5 text-[12px] font-medium text-[#FFFFFF] hover:opacity-90 cursor-pointer disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>{isZh ? '确认允许' : 'Allow Once'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={taskConfirmBusy}
                            onClick={() => void respondTaskConfirm('cancel')}
                            className="inline-flex h-8 items-center gap-1 border border-[#E4E4E0] px-3.5 text-[12px] text-[#111111] hover:border-[#111111] cursor-pointer disabled:opacity-50"
                          >
                            <span>{isZh ? '拒绝取消' : 'Deny'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* On-Demand Swiss Live Acoustic Ruler Strip (Activated by Bottom-Right Voice Key) */}
                {liveVoiceActive && (
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3 border border-[#111111] bg-[#F7F7F5] px-3.5 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`inline-block h-2 w-2 shrink-0 ${
                          isSpeaking || livePhase === 'speaking' ? 'bg-[#111827]' : 'bg-[#111111]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-mono text-[11.5px] font-medium text-[#111111]">
                        {liveActionText ||
                          liveStatusNote ||
                          (voiceThinking
                            ? isZh ? '正在推演…' : 'REASONING…'
                            : isSpeaking || livePhase === 'speaking'
                              ? isZh ? '语音播报中' : 'SPEAKING'
                              : livePhase === 'connecting'
                                ? isZh ? '声学连接中…' : 'CONNECTING…'
                                : isZh ? '轻声自适应聆听中' : 'LISTENING')}
                      </span>
                    </div>

                    {/* Calibrated 16-Segment Linear Acoustic Scale */}
                    <div className="flex items-center gap-2" aria-label="Live acoustic level">
                      <span className="hidden font-mono text-[9.5px] text-[#6B6B68] tabular-nums sm:inline">
                        -60
                      </span>
                      <div className="flex h-3.5 items-end gap-[2px]">
                        {Array.from({ length: 16 }).map((_, idx) => {
                          const lvl = Math.max(liveEnergy.input, liveEnergy.output);
                          const threshold = (idx + 1) / 16;
                          const lit = lvl * 1.35 >= threshold;
                          const isHot = idx >= 12;
                          return (
                            <span
                              key={idx}
                              className={`w-[3px] transition-colors duration-75 ${
                                lit
                                  ? isHot
                                    ? 'bg-[#111827]'
                                    : 'bg-[#111111]'
                                  : 'bg-[#E4E4E0]'
                              }`}
                              style={{ height: `${5 + (idx % 4 === 0 ? 7 : 4)}px` }}
                            />
                          );
                        })}
                      </div>
                      <span className="hidden font-mono text-[9.5px] text-[#6B6B68] tabular-nums sm:inline">
                        0dB
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {(isSpeaking || livePhase === 'speaking') && (
                        <button
                          type="button"
                          onClick={() => stopLiveAiOutput(true)}
                          className="h-7 border border-[#E4E4E0] bg-[#FFFFFF] px-2 text-[11px] font-medium text-[#111111] transition-colors hover:border-[#2563EB] hover:text-[#2563EB] cursor-pointer"
                        >
                          {isZh ? '打断' : 'Interrupt'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setLiveMuted((m) => !m)}
                        className={`inline-flex h-7 w-7 items-center justify-center border bg-[#FFFFFF] transition-colors cursor-pointer ${
                          liveMuted
                            ? 'border-[#2563EB] text-[#2563EB]'
                            : 'border-[#E4E4E0] text-[#111111] hover:border-[#111111]'
                        }`}
                        title={liveMuted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                      >
                        {liveMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={stopHubLiveVoice}
                        className="inline-flex h-7 items-center gap-1 bg-[#111111] px-2.5 text-[11px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#111827] cursor-pointer"
                        title={isZh ? '结束实时语音' : 'End live voice'}
                      >
                        <span>{isZh ? '结束' : 'End'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Incoming Cross-Module Study Context Card */}
                {incomingBridgeCtx && (
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.04] px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wider text-[#2563EB] pa-mono">
                        <span>
                          {incomingBridgeCtx.origin === 'interpreter'
                            ? isZh ? '来自实时翻译' : 'FROM LIVE TRANSLATE'
                            : incomingBridgeCtx.origin === 'language'
                              ? isZh ? '来自语言中心' : 'FROM LANGUAGE'
                              : isZh ? '学习精讲上下文' : 'STUDY CONTEXT'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[13px] font-medium text-[#111111]">
                        {incomingBridgeCtx.sourceText}
                      </p>
                      {incomingBridgeCtx.translatedText && (
                        <p className="truncate text-[12px] text-[#6B7280]">
                          {incomingBridgeCtx.translatedText}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const p = incomingBridgeCtx.prompt;
                          setIncomingBridgeCtx(null);
                          clearPendingAiBridgeContext();
                          void handleSend(p);
                        }}
                        className="h-7 rounded-lg bg-[#111111] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#2563EB] cursor-pointer"
                      >
                        {isZh ? '立即精讲' : 'Explain Now'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIncomingBridgeCtx(null);
                          clearPendingAiBridgeContext();
                        }}
                        aria-label={isZh ? '关闭' : 'Dismiss'}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111111] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {attachmentNotice && (
                  <div className="mb-2 rounded-xl bg-[#F3F4F6] px-3 py-1.5 text-xs text-[#6B7280]">
                    {attachmentNotice}
                  </div>
                )}

                {/* Pending Photo / Video / File Attachments Strip */}
                {(attachedImages.length > 0 || attachedDocs.length > 0 || attachedMedia.length > 0) && (
                  <div className="mb-2.5 flex flex-wrap items-center gap-2">
                    {attachedImages.map((src, idx) => (
                      <div key={`img-${idx}`} className="relative overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#F7F7F8]">
                        <img src={src} alt="upload" className="h-14 w-14 object-cover" />
                        <button
                          type="button"
                          onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    {attachedMedia.map((m, idx) => (
                      <div
                        key={`med-${idx}`}
                        className="relative flex items-center overflow-hidden rounded-2xl border border-[#E5E7EB] bg-[#F7F7F8]"
                      >
                        {m.kind === 'video' && m.previewUrl ? (
                          <div className="relative h-14 w-20 bg-black">
                            <video src={m.previewUrl} muted playsInline className="h-full w-full object-cover opacity-90" />
                            <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/65 px-1 py-0.5 text-[10px] text-white">
                              {isZh ? '视频' : 'Video'}
                            </span>
                          </div>
                        ) : (
                          <div className="inline-flex max-w-[210px] items-center gap-1.5 px-3 py-2 text-xs text-[#111827]">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
                            <span className="truncate font-mono text-[11px]">{m.name}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (m.previewUrl) {
                              try {
                                URL.revokeObjectURL(m.previewUrl);
                                mediaObjectUrlsRef.current.delete(m.previewUrl);
                              } catch {}
                            }
                            setAttachedMedia((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    {attachedDocs.map((doc, idx) => (
                      <div
                        key={`doc-${idx}`}
                        className="inline-flex max-w-[220px] items-center gap-1.5 rounded-2xl border border-[#E5E7EB] bg-[#F7F7F8] px-3 py-2 text-[12px] text-[#111827]"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
                        <span className="truncate font-mono text-[11px]">{doc.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[#6B7280] tabular-nums">
                          {Math.max(1, Math.round(doc.size / 1024))}K
                        </span>
                        <button
                          type="button"
                          onClick={() => setAttachedDocs((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={isZh ? '移除文件' : 'Remove file'}
                          className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-[#6B7280] hover:text-[#111827] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Slash Command Menu */}
                <AnimatePresence initial={false}>
                  {slashCommands.length > 0 && (
                    <AiSlashCommandMenu
                      key="one-ai-slash-commands"
                      items={slashCommands}
                      selectedIndex={Math.min(slashSelectedIdx, slashCommands.length - 1)}
                      isZh={isZh}
                      onSelect={handleSelectSlashCommand}
                      onHover={setSlashSelectedIdx}
                    />
                  )}
                </AnimatePresence>

                {/* Minimalist Single-Box Capsule Composer (+ Menu restricted to Files, Photos & Videos only) */}
                <div className="one-ai-composer-frame relative rounded-[26px] border border-[#E5E7EB] bg-[#FFFFFF] shadow-[0_6px_28px_rgba(0,0,0,0.06)] transition-all focus-within:border-[#D1D5DB] focus-within:shadow-[0_10px_36px_rgba(0,0,0,0.09)]">
                  <AnimatePresence>
                  {showPlusMenu && (
                    <motion.div
                      ref={plusMenuRef}
                      initial={{ opacity: 0, y: 8, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.99 }}
                      transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                      style={{ transformOrigin: 'bottom left' }}
                      className="one-ai-tool-popover absolute bottom-[calc(100%+10px)] left-0 z-40 w-48 rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-1.5 shadow-[0_12px_36px_rgba(0,0,0,0.12)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowPlusMenu(false);
                          fileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#111827] transition-colors hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        <FileText className="h-4 w-4 text-[#6B7280]" />
                        <span>{isZh ? '添加文件' : 'Add files'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPlusMenu(false);
                          imageInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#111827] transition-colors hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        <ImageIcon className="h-4 w-4 text-[#6B7280]" />
                        <span>{isZh ? '添加图片' : 'Add photos'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPlusMenu(false);
                          videoInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#111827] transition-colors hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        <Video className="h-4 w-4 text-[#6B7280]" />
                        <span>{isZh ? '添加视频' : 'Add videos'}</span>
                      </button>
                    </motion.div>
                  )}
                  </AnimatePresence>

                  {/* Clean Single Input Row: [+] + Textarea + [Mic] + [Send] */}
                  <div className="flex items-end gap-1.5 px-3 py-2.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,.md,.markdown,.csv,.tsv,.json,.pdf,.js,.jsx,.ts,.tsx,.py,.html,.htm,.css,.scss,.sql,.yaml,.yml,.xml,.log"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleImageFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleImageFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleImageFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPlusMenu((v) => !v)}
                      aria-expanded={showPlusMenu}
                      aria-label={isZh ? '添加文件、图片或视频' : 'Add files, photos or videos'}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                        showPlusMenu
                          ? 'bg-[#111827] text-[#FFFFFF]'
                          : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
                      }`}
                      title={isZh ? '添加文件、图片或视频' : 'Add files, photos or videos'}
                    >
                      <Plus className={`h-5 w-5 transition-transform duration-150 ${showPlusMenu ? 'rotate-45' : ''}`} strokeWidth={1.9} />
                    </button>

                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={promptInput}
                      onChange={(e) => {
                        setPromptInput(e.target.value);
                        const el = e.currentTarget;
                        el.style.height = 'auto';
                        el.style.height = `${Math.min(148, Math.max(36, el.scrollHeight))}px`;
                      }}
                      onKeyDown={(e) => {
                        if (slashCommands.length > 0) {
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setSlashSelectedIdx((idx) => (idx + 1) % slashCommands.length);
                            return;
                          }
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setSlashSelectedIdx((idx) => (idx - 1 + slashCommands.length) % slashCommands.length);
                            return;
                          }
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            const chosen = slashCommands[Math.min(slashSelectedIdx, slashCommands.length - 1)];
                            if (chosen) handleSelectSlashCommand(chosen);
                            return;
                          }
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setPromptInput('');
                            return;
                          }
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={isZh ? '输入任何问题…' : 'Ask anything…'}
                      aria-label={isZh ? '输入消息' : 'Message input'}
                      className="one-composer-field h-[36px] max-h-[148px] min-h-[36px] flex-1 resize-none overflow-y-auto bg-transparent px-1.5 py-[6px] text-[15px] leading-[24px] text-[#111827] placeholder:text-[#9CA3AF] outline-none"
                    />

                    {/* Subtle Voice Icon Button */}
                    <button
                      type="button"
                      onClick={toggleHubLiveVoice}
                      aria-pressed={liveVoiceActive}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                        liveVoiceActive || isListening
                          ? 'bg-[#2563EB] text-[#FFFFFF]'
                          : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
                      }`}
                      title={liveVoiceActive ? (isZh ? '结束实时语音' : 'End live voice') : (isZh ? '实时语音对话' : 'Live voice')}
                    >
                      <Mic className="h-4 w-4" strokeWidth={1.8} />
                    </button>

                    {isLoading ? (
                      <button
                        type="button"
                        onClick={handleAbort}
                        aria-label={isZh ? '停止生成' : 'Stop'}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111827] text-[#FFFFFF] transition-opacity hover:opacity-85 cursor-pointer"
                        title={isZh ? '停止生成' : 'Stop'}
                      >
                        <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.75} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSend()}
                        disabled={!promptInput.trim() && attachedImages.length === 0 && attachedDocs.length === 0 && attachedMedia.length === 0}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111827] text-[#FFFFFF] transition-opacity hover:opacity-85 disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] cursor-pointer"
                        title={isZh ? '发送' : 'Send'}
                      >
                        <ArrowUp className="h-4 w-4" strokeWidth={1.9} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* Right Pane: Built-in Mini Browser & Mini Computer Workspace */}
        <div
          className={
            workspaceOpen
              ? workspaceExpanded
                ? 'h-full w-full'
                : 'h-full w-full border-l border-[#E4E4E0] lg:w-[52%] xl:w-[54%]'
              : browserActivity && miniBoxRect
                ? `fixed z-20 overflow-hidden border border-[#E4E4E0] bg-black ${miniBoxRect.visible ? '' : 'invisible'}`
                : 'pointer-events-none absolute left-0 top-0 h-px w-px overflow-hidden opacity-0'
          }
          style={
            !workspaceOpen && browserActivity && miniBoxRect
              ? {
                  left: miniBoxRect.left,
                  top: miniBoxRect.top,
                  width: miniBoxRect.width,
                  height: miniBoxRect.height,
                  clipPath: miniBoxRect.clipPath,
                }
              : undefined
          }
          aria-hidden={!workspaceOpen && !browserActivity}
        >
          <AiWorkspaceDock
            isZh={isZh}
            compact={!workspaceOpen}
            activeTab={workspaceTab}
            onTabChange={setWorkspaceTab}
            expanded={workspaceExpanded}
            onToggleExpand={() => setWorkspaceExpanded((v) => !v)}
            onClose={() => {
              if (browserActivityRef.current) {
                setWorkspaceOpen(false);
                setWorkspaceExpanded(false);
              } else {
                closeMiniBrowserFully();
              }
            }}
            browserUrl={browserUrl}
            browserHistory={browserHistory}
            browserHistoryIdx={browserHistoryIdx}
            onNavigateBrowser={(target) => void navigateMiniBrowser(target, true)}
            onBrowserBack={handleBrowserBack}
            onBrowserForward={handleBrowserForward}
            onBrowserHome={handleBrowserHome}
            browserSearchResults={browserSearchResults}
            browserSearching={browserSearching}
            browserSearchQuery={browserSearchQuery}
            workPanel={workPanel}
            onClearWorkPanel={() => setWorkPanel(null)}
            activeFileName={activeFileName}
            fileRefreshTick={fileRefreshTick}
            onSelectFile={setActiveFileName}
            onAskAi={(prompt, mode, displayText) => {
              if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                setWorkspaceOpen(false);
              }
              if (mode) setCapabilityMode(mode);
              void handleSend(prompt, mode, { displayText });
            }}
            onFilesCountChange={setWorkspaceFileCount}
          />
          {!workspaceOpen && browserActivity && (
            <button
              type="button"
              aria-label={isZh ? '点开看完整画面' : 'Tap to open full view'}
              onClick={() => {
                setWorkspaceTab('browser');
                setWorkspaceOpen(true);
              }}
              className="absolute inset-0 z-20 cursor-pointer"
            >
              <span
                className={`absolute bottom-2 right-2 bg-black/75 px-2 py-0.5 font-mono text-[10px] text-[#FFFFFF] transition-opacity duration-500 ${
                  miniHintVisible ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {isZh ? '展开完整视窗' : 'Expand'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Slide-In Swiss Catalog Drawer */}
      <MuseSidebarDrawer
        open={showHubMenu}
        variant="drawer"
        isZh={isZh}
        companionName={companionDisplayName}
        activeSurface={activeSurface}
        activeSpaceId={activeSpaceId}
        currentSessionId={sessionId}
        threads={museThreads}
        spaces={personalSpaces}
        capabilityMode={capabilityMode}
        modes={modes}
        workspaceOpen={workspaceOpen}
        workspaceTab={workspaceTab}
        workspaceFileCount={workspaceFileCount}
        memoryCount={memories.length}
        unreadFeedCount={unreadFeedCount}
        activeGoalsCount={activeGoalsCount}
        hasMessages={messages.length > 0}
        isAdmin={isAdmin}
        onClose={() => setShowHubMenu(false)}
        onSelectSurface={(surf) => {
          if (surf === 'spaces' && activeSurface === 'spaces') setActiveSpaceId(null);
          else if (surf !== 'spaces') setActiveSpaceId(null);
          setActiveSurface(surf);
        }}
        onNewChat={handleClearChat}
        onSelectThread={handleSelectThread}
        onTogglePinThread={handleTogglePinThread}
        onDeleteThread={handleDeleteThread}
        onOpenSpace={handleOpenSpaceFromSidebar}
        onDeleteSpace={handleDeletePersonalSpace}
        onSelectMode={setCapabilityMode}
        onOpenBrowser={() => openWorkspaceTo('browser')}
        onOpenComputer={() => openWorkspaceTo('computer')}
        onOpenStudio={() => openStudio('tools')}
        onExportMarkdown={handleExportMarkdown}
        onOpenAdmin={() => setShowAdminConsole(true)}
        onBack={onBack}
      />

      <AiCenterStudioDrawer
          open={showStudioDrawer}
          isZh={isZh}
          initialTab={studioTab}
          isAdmin={isAdmin}
          agentRuntimeEnabled={agentRuntimeEnabled}
          onClose={() => setShowStudioDrawer(false)}
          onTryPrompt={(prompt, mode) => {
            if (mode) setCapabilityMode(mode);
            setPromptInput(prompt);
            window.requestAnimationFrame(() => {
              const el = inputRef.current;
              if (el) {
                el.focus();
                el.setSelectionRange(prompt.length, prompt.length);
                el.style.height = 'auto';
                el.style.height = `${Math.min(130, Math.max(36, el.scrollHeight))}px`;
              }
            });
          }}
          onOpenAgentWorkspace={() => setShowAgentWorkspace(true)}
          onOpenAdminConsole={() => setShowAdminConsole(true)}
      />

      <OneAiAdminConsole
        isZh={isZh}
        open={showAdminConsole}
        onClose={() => setShowAdminConsole(false)}
      />

      <AgentWorkspacePanel
        open={showAgentWorkspace && agentRuntimeEnabled}
        isZh={isZh}
        isBoss={Boolean(isBoss || isAdmin)}
        onClose={() => setShowAgentWorkspace(false)}
      />
      <ComputerUseViewportDrawer
        open={showComputerUseDrawer}
        onClose={() => setShowComputerUseDrawer(false)}
        theme="light"
      />
      <MemoryLedgerDrawer
        open={showMemoryLedgerDrawer}
        onClose={() => setShowMemoryLedgerDrawer(false)}
        isDark={false}
      />
    </div>
  );
};

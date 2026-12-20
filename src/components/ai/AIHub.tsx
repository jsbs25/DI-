import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { AiCenterStudioDrawer, type AiStudioTab } from './AiCenterStudioDrawer.tsx';
import { AiSlashCommandMenu, filterSlashCommands, type SlashCommandItem } from './AiSlashCommandMenu.tsx';
import { AiMessageRenderer } from './AiMessageRenderer.tsx';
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
import { CompanionAvatar } from './CompanionAvatar.tsx';
import { createCompanionLipSyncSource, createCompanionVisemeSource } from './visemeSource.ts';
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
import { TaskTimeline, TaskTimelineCollapsible, type TimelineStep, type TimelinePlanItem } from './TaskTimeline.tsx';
import { LIVE_ACTION_EVENT, emitLiveAction, liveActionLabelForTool } from './liveAction.ts';
import { useConsistentCompanionEdition } from './companionEditions.ts';
import { FixedCompanionPicker } from './FixedCompanionPicker.tsx';
import { useCompanionLife } from './companionLife.ts';
import { useAgentUiState } from '../../agent/uiStateManager.ts';
import { useOptionalPlayerContext } from '../../music/PlayerContext.tsx';
import { executeGeminiToolCall, type WebsiteControlHandlers } from '../../utils/oneAgentController.ts';
import { uploadAndCalibratePortrait } from './customAvatarStore.ts';
import { collectLivePageContext } from '../../utils/pageContextEngine.ts';
import { sanitizeAiPlainReply } from '../../utils/aiPlainText.ts';
import {
  ArrowUp,
  BookmarkPlus,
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
  GraduationCap,
  ImagePlus,
  BookOpen,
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
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { oneToast } from '../ui/interactions.tsx';
import {
  AIHUB_CONTEXT_EVENT,
  clearPendingAiBridgeContext,
  openInterpreterWithText,
  openLanguageCenterWithTarget,
  publishAiContinuity,
  readPendingAiBridgeContext,
  saveBridgePhraseToSrsAndRecord,
  type AiBridgeContext,
} from '../../services/oneStudyBridge.ts';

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

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  files?: Array<{ name: string; size: number }>;
  model?: string;
  mode?: AiCapabilityMode;
  timestamp: string;
  tokens?: number;
  recalledMemories?: AIRecalledMemorySummary[];
  sources?: AIResearchSource[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
  movies?: import('../../types/index.ts').MovieCardItem[];
  /** ONE NEXT §6.3：本轮真实执行时间线（来自 agent_step 事件），完成后折叠展示 */
  timeline?: TimelineStep[];
  timelinePlan?: TimelinePlanItem[];
  /** Multi-Agent Contemplating subtasks from /api/agent-orchestrator/run */
  orchestratorSubtasks?: MuseSubtaskInfo[];
}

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
  const [hubCompanionEdition, setHubCompanionId] = useConsistentCompanionEdition(memberNumber, isBoss);
  // 十套衣服自动轮换（用户定版 2026-11-26，每天换一套、雨天冷天自动对应）：
  // 与悬浮伙伴同一套生活系统，AI 中心大头像也要真换，不能只穿基准套。
  const hubAgentSnap = useAgentUiState();
  const hubLife = useCompanionLife(hubCompanionEdition, hubAgentSnap.liveWeather ?? null);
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
  const [isDragOver, setIsDragOver] = useState(false);
  const [museThreads, setMuseThreads] = useState<MuseThread[]>(() => loadMuseThreads());
  const [personalSpaces, setPersonalSpaces] = useState<MusePersonalSpace[]>(() => loadPersonalSpaces(lang !== 'en'));
  const [activeSurface, setActiveSurface] = useState<MuseSurface>('chat');
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [draftSpaceIdea, setDraftSpaceIdea] = useState('');
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(true);
  const [contemplatingMode, setContemplatingMode] = useState<boolean>(false);
  const [unreadFeedCount, setUnreadFeedCount] = useState<number>(0);
  const [activeGoalsCount, setActiveGoalsCount] = useState<number>(0);
  const [expandedOrchCards, setExpandedOrchCards] = useState<Record<string, boolean>>({});
  const [strictPrivacyMode, setStrictPrivacyMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [voiceOutput, setVoiceOutput] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [liveVoiceActive, setLiveVoiceActive] = useState(false);
  const [voiceStageOpen, setVoiceStageOpen] = useState(false);
  const [incomingBridgeCtx, setIncomingBridgeCtx] = useState<AiBridgeContext | null>(() => readPendingAiBridgeContext());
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
  useEffect(() => {
    if (liveVoiceActive) setVoiceStageOpen(true);
  }, [liveVoiceActive]);
  useEffect(() => {
    const onBridgeContext = (e: Event) => {
      const detail = (e as CustomEvent<AiBridgeContext>).detail || readPendingAiBridgeContext();
      if (!detail) return;
      setIncomingBridgeCtx(detail);
      setActiveSurface('chat');
      if (detail.prompt) {
        setPromptInput(detail.prompt);
        window.setTimeout(() => {
          const el = inputRef.current;
          if (el) {
            el.focus();
            el.style.height = 'auto';
            el.style.height = `${Math.min(130, Math.max(36, el.scrollHeight))}px`;
          }
        }, 120);
      }
    };
    window.addEventListener(AIHUB_CONTEXT_EVENT, onBridgeContext as EventListener);
    return () => window.removeEventListener(AIHUB_CONTEXT_EVENT, onBridgeContext as EventListener);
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
  // 伙伴不能一直睡觉：用户在 AI 中心需要它时（开语音/说话/听/加载/干活）必须醒着，
  // 被叫醒时穿当日轮换套，不用睡觉图（与悬浮伙伴同规则）。
  const hubCompanionNeeded = liveVoiceActive || isSpeaking || isListening || isLoading || Boolean(workPanel && !workPanel.done);
  const hubEffectiveActivity = hubLife.activity === 'sleep' && hubCompanionNeeded ? 'study' : hubLife.activity;
  const hubEffectiveOutfitKey = hubEffectiveActivity !== hubLife.activity
    ? (hubLife.isBaseOutfit ? 'base' : 'daily')
    : hubLife.outfitKey;
  const hubEffectiveAvatarSrc = hubEffectiveActivity !== hubLife.activity
    ? hubLife.dailyAvatarSrc
    : hubLife.avatarSrc;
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
  // 逐音口型（用户定版 2026-11-28）：朗读逐字对、实时语音逐音判
  const hubVisemeSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionVisemeSource>>) | null>(null);
  if (!hubVisemeSourceRef.current) {
    hubVisemeSourceRef.current = createCompanionVisemeSource(() => liveAudioRef.current?.getOutputFreqData() ?? null);
  }
  // Web Audio API 实时音频流口型分析器
  const hubLipSyncSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionLipSyncSource>>) | null>(null);
  if (!hubLipSyncSourceRef.current) {
    hubLipSyncSourceRef.current = createCompanionLipSyncSource(() => liveAudioRef.current?.getLipSyncFrame() ?? null);
  }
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
  }, [messages, sessionId, capabilityMode, isZh]);

  useEffect(() => {
    const activeThread = museThreads.find((t) => t.id === sessionId);
    let lastSnippet = '';
    for (let i = messages.length - 1; i >= 0; i--) {
      const raw = String(messages[i]?.content || '').trim();
      if (raw) {
        lastSnippet = raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 140);
        break;
      }
    }
    publishAiContinuity({
      threadId: sessionId,
      threadTitle: activeThread?.title || (isZh ? 'ONE AI 工作台' : 'ONE AI Workbench'),
      lastSnippet,
      spacesCount: personalSpaces.length,
      updatedAt: Date.now(),
    });
  }, [messages, sessionId, personalSpaces.length, museThreads, isZh]);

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
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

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

  const handleCopy = (id: string, text: string) => {
    try {
      const clean = stripAiTags(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      void navigator.clipboard.writeText(clean);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {}
  };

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

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const textExtRe = /\.(txt|md|markdown|csv|tsv|json|js|jsx|ts|tsx|py|html|htm|css|scss|sql|yaml|yml|xml|sh|bash|log|env\.example|ini|toml|rb|go|rs|java|c|cpp|h|swift|kt)$/i;
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) {
        if (file.size > 15_000_000) continue;
        const dataUrl = await compressImageFile(file);
        if (dataUrl) setAttachedImages((prev) => (prev.length < 4 ? [...prev, dataUrl] : prev));
        continue;
      }
      if (file.type.startsWith('text/') || textExtRe.test(file.name) || file.type === 'application/json') {
        if (file.size > 2_000_000) continue;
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
    options?: { forceSpeak?: boolean; displayText?: string; proactive?: boolean }
  ): Promise<string> => {
    const textToSend = (overrideText ?? promptInput).trim();
    const imagesToSend = overrideText ? [] : attachedImages;
    const docsToSend = overrideText ? [] : attachedDocs;
    const activeMode = overrideMode || capabilityMode;
    if ((!textToSend && imagesToSend.length === 0 && docsToSend.length === 0) || isLoading) return '';
    // 同步防重入：一轮没回完绝不并发第二轮（防「问一句回两条」）
    if (sendingRef.current) return '';
    sendingRef.current = true;
    if (!overrideText) {
      setPromptInput('');
      setAttachedImages([]);
      setAttachedDocs([]);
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
      (textToSend || (docsToSend.length > 0 ? (isZh ? '请阅读并分析我发送的文档内容，给出清晰的重点总结和建议。' : 'Please read and analyze the attached document(s) and summarize the key takeaways.') : '')) +
      docsContextBlock;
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
      files: docsToSend.length > 0 ? docsToSend.map((d) => ({ name: d.name, size: d.size })) : undefined,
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

    const priorMessages = messages.slice(-16);
    if (!options?.proactive) {
      setMessages((prev) => [...prev, userMsg]);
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
        attachments: imagesToSend.map((img) => ({ type: 'image_url', imageUrl: img })),
        stream: true,
      };
      activeStreamId = `ai_${Date.now()}`;
      // ONE NEXT §6.3：每轮发送前清空结构化时间线
      liveTimelineRef.current = [];
      livePlanRef.current = undefined;
      setLiveTimeline([]);
      setLivePlan(undefined);
      setMessages((prev) => [
        ...prev,
        { id: activeStreamId!, role: 'assistant', content: '', model: 'ONE AI', mode: activeMode, timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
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
          const finalReport = sanitizeAiPlainReply(String(orchRes.data.report));
          setMessages((prev) =>
            prev.map((m) =>
              m.id === activeStreamId
                ? {
                    ...m,
                    content: finalReport,
                    mode: 'deep',
                    model: isZh ? 'ONE AI · 多智能体协同' : 'ONE AI · Multi-Agent',
                    orchestratorSubtasks: normalizedSubtasks,
                  }
                : m
            )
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
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch('/api/one-ai/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
            body: JSON.stringify(payload),
            signal: abortCtrl.signal,
          });
          streamResult = await readAIStream(res, (delta) => {
            setStreamingMessageId(activeStreamId);
            replyContent += delta;
            const display = stripAiTags(replyContent, true);
            setMessages((prev) => prev.map((m) => (m.id === activeStreamId ? { ...m, content: display } : m)));
            tryFlushSpokenSentences();
          }, handleResearchProgress, handleAgentStep);
          lastSendError = null;
          break;
        } catch (err: any) {
          if (err?.name === 'AbortError' || abortCtrl.signal.aborted) throw err;
          lastSendError = err;
          const retryable = err?.retryable === true || err instanceof TypeError;
          if (!retryable || replyContent.trim() || attempt >= 2) throw err;
          // 重试提示放进临时思考状态条，不写死进聊天气泡
          emitLiveAction(isZh ? '网络有点不稳，正在自动重试…' : 'Connection hiccup, retrying…');
          // 退避拉长（1.2/2.5s→3/6s）：给服务端把首发请求跑完并缓存幂等结果的时间，
          // 否则重试会撞 409「正在处理中」白白烧掉尝试次数
          await new Promise((r) => setTimeout(r, attempt === 0 ? 3000 : 6000));
          if (abortCtrl.signal.aborted) throw err;
        }
      }
      if (!streamResult) throw lastSendError || new Error(isZh ? '没发成功，再试一次。' : 'Failed to send. Please try again.');
      replyContent = stripAiTags(streamResult.reply || replyContent, true).trim();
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
      setMessages((prev) =>
        prev.map((m) =>
          m.id === activeStreamId
            ? {
                ...m,
                content: replyContent,
                model: 'ONE AI',
                tokens: streamResult.tokens,
                recalledMemories: streamResult.recalledMemories,
                sources: sources.length > 0 ? sources : undefined,
                createdFile: createdFile || undefined,
                savedCount: streamResult.savedMemories?.length || 0,
                movies: streamResult.movieResults?.length ? streamResult.movieResults : undefined,
                images: serverImages.length > 0 ? serverImages : m.images,
                timeline: liveTimelineRef.current.length ? [...liveTimelineRef.current] : undefined,
                timelinePlan: livePlanRef.current,
              }
            : m
        )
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
          setMessages((prev) => prev.filter((m) => !(m.id === removeId && !m.content.trim())));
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
          void handleSend(messages[i].content.trim());
          return;
        }
      }
    },
    [handleSend, isLoading, messages]
  );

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
      className={`i2-page i2-mod i2-page-enter i2-vars-original eo-original-vars relative flex h-full min-h-0 flex-col bg-[var(--i2-bg)] pt-[var(--one-safe-top)] text-[var(--i2-text)] ${sysKbOpen ? 'pb-0' : 'pb-[var(--one-safe-bottom)]'}`}
    >
      {/* Calm Muse Full-Canvas Drag-and-Drop Overlay */}
      {isDragOver && (
        <div
          onDragLeave={() => setIsDragOver(false)}
          className="pointer-events-none fixed inset-0 z-[96] flex items-center justify-center bg-[var(--i2-bg)]/80 backdrop-blur-md"
        >
          <div className="rounded-3xl border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] px-8 py-6 text-center shadow-[var(--i2-shadow-md)]">
            <Paperclip className="mx-auto mb-2 h-6 w-6 text-[var(--i2-text-secondary)]" />
            <div className="text-[15px] font-semibold text-[var(--i2-text)]">
              {isZh ? `松手即可发给 ${companionDisplayName}` : `Drop to share with ${companionDisplayName}`}
            </div>
            <div className="mt-1 text-[12px] text-[var(--i2-text-tertiary)]">
              {isZh ? '支持图片、文档、Markdown、CSV、JSON 与代码文件' : 'Images, text, Markdown, CSV, JSON & code files'}
            </div>
          </div>
        </div>
      )}
      {/* Main Muse Architecture Shell: Docked Collapsible Desktop Rail + Active Surface + Live Split Browser/VM */}
      <div ref={splitContainerRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Persistent Desktop Muse Sidebar Rail (collapsible cleanly) */}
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
          className={`relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--i2-bg)] transition-[width] ${
            workspaceOpen
              ? workspaceExpanded
                ? 'hidden'
                : 'hidden lg:flex'
              : 'flex'
          }`}
        >
          {/* Non-Chat Muse Surfaces: Feed & Ideas / Goals & Multi-Agent / Spaces / Cloud VM & Sentinel */}
          {activeSurface !== 'chat' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Quiet Top Surface Bar */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--i2-border)] px-4 py-3 sm:px-6">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowHubMenu(true)}
                    aria-label={isZh ? '打开导航侧栏' : 'Open navigation'}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] lg:hidden cursor-pointer"
                  >
                    <span className="flex flex-col gap-[4px]" aria-hidden="true">
                      <span className="block h-[1.8px] w-[14px] rounded-full bg-[var(--i2-text)]" />
                      <span className="block h-[1.8px] w-[14px] rounded-full bg-[var(--i2-text)]" />
                    </span>
                  </button>
                  {!desktopSidebarOpen && (
                    <button
                      type="button"
                      onClick={() => setDesktopSidebarOpen(true)}
                      aria-label={isZh ? '展开侧栏' : 'Expand sidebar'}
                      className="hidden h-9 w-9 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] lg:flex cursor-pointer"
                    >
                      <PanelLeftOpen className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveSurface('chat')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--i2-fill-secondary)] px-3 text-[12.5px] font-medium text-[var(--i2-text)] hover:opacity-85 cursor-pointer"
                  >
                    <span>{isZh ? `回到与 ${companionDisplayName} 对话` : `Back to ${companionDisplayName}`}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  {onNavigateTab && (
                    <div className="hidden sm:flex items-center gap-1 mr-1">
                      <button
                        type="button"
                        onClick={() => openInterpreterWithText({ origin: 'aihub', text: promptInput.trim() })}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
                        title={isZh ? '切换到实时翻译' : 'Open Live Translate'}
                      >
                        <Languages className="h-3.5 w-3.5" />
                        <span>{isZh ? '实时翻译' : 'Translate'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigateTab('library')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
                        title={isZh ? '切换到图书馆' : 'Open Library'}
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>{isZh ? '图书馆' : 'Library'}</span>
                      </button>
                    </div>
                  )}
                  {onOpenProfile && currentUser && (
                    <ProfileAvatarButton
                      currentUser={currentUser}
                      onOpenProfile={onOpenProfile}
                      size={36}
                      className="i2-glass-strong shadow-[var(--i2-shadow-xs)]"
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
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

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
          {/* Precision Acoustic Studio Topbar: Single 56px docked header with Live Voice toggle, Surface Switcher & Memory drawer */}
          <header className="shrink-0 border-b border-[var(--i2-border)] bg-[var(--i2-bg)] px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex w-full max-w-[960px] items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div ref={hubMenuRef} className={`${desktopSidebarOpen ? 'lg:hidden' : ''}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
                        setDesktopSidebarOpen(true);
                      } else {
                        setShowHubMenu((v) => !v);
                      }
                    }}
                    aria-label={isZh ? '打开对话与空间侧栏' : 'Open Muse sidebar'}
                    aria-expanded={showHubMenu}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
                  >
                    <PanelLeftOpen className="h-4 w-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setVoiceStageOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-lg border border-transparent px-1.5 py-1 transition-colors hover:border-[var(--i2-border)] hover:bg-[var(--i2-surface)] cursor-pointer"
                  title={isZh ? '展开 / 收起语音声学舞台' : 'Toggle live voice stage'}
                >
                  <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)]">
                    <CompanionAvatar
                      edition={hubCompanionEdition}
                      size={32}
                      srcOverride={hubEffectiveAvatarSrc}
                      outfitKey={hubEffectiveOutfitKey}
                      activity={hubEffectiveActivity}
                      phase={
                        isSpeaking || livePhase === 'speaking'
                          ? 'speaking'
                          : hubWorking
                            ? 'thinking'
                            : livePhase === 'listening' || isListening
                              ? 'listening'
                              : isLoading || livePhase === 'thinking' || livePhase === 'connecting'
                                ? 'thinking'
                                : 'idle'
                      }
                    />
                  </span>
                  <span className="text-[13.5px] font-semibold tracking-tight text-[var(--i2-text)] whitespace-nowrap">
                    {companionDisplayName}
                  </span>
                </button>

                <nav aria-label={isZh ? '工作区模块' : 'Studio surfaces'} className="hidden md:flex items-center gap-1 border-l border-[var(--i2-border)] pl-3">
                  {(
                    [
                      { id: 'chat' as const, label: isZh ? '对话' : 'Chat' },
                      { id: 'feed' as const, label: isZh ? '动态灵感' : 'Feed' },
                      { id: 'goals' as const, label: isZh ? '多智能体' : 'Goals' },
                      { id: 'spaces' as const, label: isZh ? '微空间' : 'Spaces' },
                      { id: 'vm' as const, label: isZh ? '云端VM' : 'Cloud VM' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        if (tab.id !== 'spaces') setActiveSpaceId(null);
                        setActiveSurface(tab.id);
                      }}
                      className={`h-8 rounded-md px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        activeSurface === tab.id
                          ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] font-semibold'
                          : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleHubLiveVoice}
                  aria-pressed={liveVoiceActive}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    liveVoiceActive
                      ? 'border-[var(--i2-brand)]/40 bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] hover:border-[var(--i2-border-strong)]'
                  }`}
                >
                  <Mic className="h-3.5 w-3.5 shrink-0" />
                  <span>{liveVoiceActive ? (isZh ? '通话中' : 'Live') : (isZh ? '语音通话' : 'Voice')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowMemoryDrawer((v) => !v)}
                  className={`hidden sm:inline-flex h-10 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    showMemoryDrawer
                      ? 'border-[var(--i2-border-strong)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  <Brain className="h-3.5 w-3.5 shrink-0" />
                  <span>{isZh ? '记忆' : 'Memory'}</span>
                  <span className="pa-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">{memories.length}</span>
                </button>

                {onOpenProfile && currentUser && (
                  <ProfileAvatarButton
                    currentUser={currentUser}
                    onOpenProfile={onOpenProfile}
                    size={38}
                    className="border border-[var(--i2-border)]"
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
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
                  >
                    <X className="h-[17px] w-[17px]" strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </header>

          {/* Collapsible Live Voice Acoustic Stage — Never overlaps chat history */}
          {(liveVoiceActive || voiceStageOpen) && !sysKbOpen && (
            <div className="shrink-0 border-b border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3 sm:px-6">
              <div className="mx-auto flex w-full max-w-[72ch] items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <button
                    type="button"
                    onClick={toggleHubLiveVoice}
                    className="relative shrink-0 overflow-hidden rounded-full border border-[var(--i2-border)] bg-[var(--i2-bg)] cursor-pointer"
                    title={liveVoiceActive ? (isZh ? '点击结束实时对话' : 'End live voice') : (isZh ? '点击开启实时语音' : 'Start live voice')}
                  >
                    <CompanionAvatar
                      edition={hubCompanionEdition}
                      size={84}
                      srcOverride={hubEffectiveAvatarSrc}
                      outfitKey={hubEffectiveOutfitKey}
                      activity={hubEffectiveActivity}
                      phase={
                        isSpeaking || livePhase === 'speaking'
                          ? 'speaking'
                          : hubWorking
                            ? 'thinking'
                            : livePhase === 'listening' || isListening
                              ? 'listening'
                              : isLoading || livePhase === 'thinking' || livePhase === 'connecting'
                                ? 'thinking'
                                : 'idle'
                      }
                      behavior={hubWorking && !isSpeaking && livePhase !== 'speaking' ? 'studying' : 'normal'}
                      working={hubWorking && !isSpeaking && livePhase !== 'speaking'}
                      mouthLevel={liveVoiceActive ? liveEnergy.output : undefined}
                      mouthLevelSource={() => Math.max(liveAudioRef.current?.getEnergies().output ?? 0, getSteadyVoiceLevel())}
                      visemeSource={hubVisemeSourceRef.current}
                      lipSyncSource={hubLipSyncSourceRef.current}
                      inputLevelSource={() => liveAudioRef.current?.getEnergies().input ?? 0}
                      prosodyEmotionSource={() => liveAudioRef.current?.getDetectedUserProsody() ?? null}
                      emotion={hubLiveEmotion.emotion}
                      emotionIntensity={hubLiveEmotion.intensity}
                      livePortrait
                    />
                  </button>

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <FixedCompanionPicker
                        selectedId={hubCompanionEdition.id}
                        onSelect={setHubCompanionId}
                        displayName={companionDisplayName}
                        liveDotColor={
                          liveVoiceActive
                            ? isSpeaking || livePhase === 'speaking'
                              ? 'sky'
                              : 'emerald'
                            : null
                        }
                        statusText={null}
                        isZh={isZh}
                        variant="compact"
                        align="left"
                      />
                      <span className="pa-mono text-[11px] uppercase tracking-[0.06em] text-[var(--i2-text-tertiary)]">
                        {liveVoiceActive ? 'DUPLEX VOICE' : 'STANDBY'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs text-[var(--i2-text-secondary)]">
                      {liveVoiceActive && (
                        liveActionText ? (
                          <WorkingDots className="text-[var(--i2-text-secondary)]" />
                        ) : (
                          <div className="flex h-3.5 items-center gap-0.5">
                            {[0.45, 0.8, 1.0, 0.75, 0.55, 0.9, 0.6].map((w, idx) => {
                              const lvl = Math.max(liveEnergy.input, liveEnergy.output);
                              const scale = Math.max(0.24, Math.min(1, 0.24 + lvl * w * 1.15));
                              return (
                                <span
                                  key={idx}
                                  style={{ transform: `scaleY(${scale})` }}
                                  className={`h-3 w-1 rounded-full transition-transform duration-75 ${
                                    isSpeaking || livePhase === 'speaking' ? 'bg-[var(--i2-seal)]' : 'bg-[var(--i2-silver-2)]'
                                  }`}
                                />
                              );
                            })}
                          </div>
                        )
                      )}
                      <span className="truncate font-medium">
                        {liveActionText ||
                          liveStatusNote ||
                          (voiceThinking
                            ? isZh ? '正在组织回答…' : 'Thinking…'
                            : isSpeaking || livePhase === 'speaking'
                              ? isZh ? '正在语音播报' : 'Speaking'
                              : livePhase === 'connecting'
                                ? isZh ? '正在连接语音引擎…' : 'Connecting…'
                                : liveVoiceActive
                                  ? isZh ? '全双工聆听中' : 'Listening'
                                  : isZh ? '点击右侧「语音通话」或头像直接开聊' : 'Tap Voice or portrait to start live talk')}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {liveVoiceActive && (isSpeaking || livePhase === 'speaking') && (
                    <button
                      type="button"
                      onClick={() => stopLiveAiOutput(true)}
                      className="inline-flex h-9 items-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-xs font-medium text-[var(--i2-text)] cursor-pointer"
                    >
                      {isZh ? '打断' : 'Stop'}
                    </button>
                  )}
                  {liveVoiceActive && (
                    <button
                      type="button"
                      onClick={() => setLiveMuted((m) => !m)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                      title={liveMuted ? (isZh ? '取消静音' : 'Unmute') : (isZh ? '静音' : 'Mute')}
                    >
                      {liveMuted ? <VolumeX className="h-4 w-4 text-[var(--i2-danger)]" /> : <Volume2 className="h-4 w-4" />}
                    </button>
                  )}
                  {liveVoiceActive ? (
                    <button
                      type="button"
                      onClick={stopHubLiveVoice}
                      className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--i2-danger)] px-3 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                    >
                      {isZh ? '挂断' : 'End'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setVoiceStageOpen(false)}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                    >
                      {isZh ? '收起' : 'Hide'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Memory Drawer (only shown when toggled) */}
          {showMemoryDrawer && (
            <div className="mx-auto mt-3 mb-2 w-full max-w-[72ch] shrink-0 px-4 sm:px-6">
              <div className="pa-surface rounded-xl p-4">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="qh-serif text-xs font-semibold text-[var(--i2-text)]">
                    {isZh ? '长期记忆' : 'Persistent Memory'}
                  </span>
                  <button type="button" onClick={() => setShowMemoryDrawer(false)} className="text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mb-2.5 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={newMemoryCategory}
                    onChange={(e) => setNewMemoryCategory(e.target.value as MemoryItem['category'])}
                    className="h-8 rounded-xl bg-[var(--i2-surface-elevated)] px-2.5 text-xs text-[var(--i2-text)] ring-1 ring-[var(--i2-border)] outline-none"
                  >
                    {(Object.keys(CATEGORY_LABELS) as MemoryItem['category'][]).map((cat) => (
                      <option key={cat} value={cat}>{isZh ? CATEGORY_LABELS[cat].zh : CATEGORY_LABELS[cat].en}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleAddMemory(); } }}
                    placeholder={isZh ? '添加一条重要偏好或目标…' : 'Add a preference or goal…'}
                    className="h-8 flex-1 rounded-xl bg-[var(--i2-surface-elevated)] px-3 text-xs text-[var(--i2-text)] ring-1 ring-[var(--i2-border)] outline-none focus:ring-[var(--i2-border-strong)]"
                  />
                  <button type="button" onClick={() => void handleAddMemory()} className="inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-[var(--i2-gray-900)] px-3 text-xs font-medium text-white hover:bg-[var(--i2-gray-800)] cursor-pointer shrink-0">
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isZh ? '保存' : 'Save'}</span>
                  </button>
                </div>
                {memoryLoading ? (
                  <p className="text-xs text-[var(--i2-text-secondary)]">{isZh ? '读取中…' : 'Loading…'}</p>
                ) : memories.length === 0 ? (
                  <p className="text-xs text-[var(--i2-text-secondary)]">{isZh ? '暂无长期记忆，对话中说“记住…”也会自动存进来。' : 'No saved memories yet.'}</p>
                ) : (
                  <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                    {memories.map((m) => (
                      <div key={m.id} className="flex items-start justify-between gap-2 rounded-xl bg-[var(--i2-surface-elevated)] px-3 py-2 text-xs ring-1 ring-[var(--i2-border)]">
                        <div className="min-w-0 flex-1">
                          <span className="mr-2 text-[11px] font-medium text-[var(--i2-text-secondary)]">
                            {isZh ? CATEGORY_LABELS[m.category]?.zh || m.category : CATEGORY_LABELS[m.category]?.en || m.category}
                          </span>
                          {editingMemoryId === m.id ? (
                            <div className="mt-1 flex items-center gap-2">
                              <input
                                type="text"
                                value={editingMemoryText}
                                onChange={(e) => setEditingMemoryText(e.target.value)}
                                className="h-7 flex-1 rounded-lg bg-[var(--i2-fill-secondary)] px-2 text-xs outline-none"
                              />
                              <button type="button" onClick={() => void handleSaveMemoryEdit(m.id)} className="rounded-lg bg-[var(--i2-gray-900)] px-2.5 py-0.5 text-[11px] text-white cursor-pointer">{isZh ? '保存' : 'Save'}</button>
                              <button type="button" onClick={() => setEditingMemoryId(null)} className="text-[11px] text-[var(--i2-text-secondary)] cursor-pointer">{isZh ? '取消' : 'Cancel'}</button>
                            </div>
                          ) : (
                            <span className="text-[var(--i2-text)] break-words">{m.summary}</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" aria-label={isZh ? '编辑记忆' : 'Edit memory'} onClick={() => { setEditingMemoryId(m.id); setEditingMemoryText(m.summary); }} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"><Edit3 className="h-4 w-4" /></button>
                          <button type="button" aria-label={isZh ? '删除记忆' : 'Delete memory'} onClick={() => void handleDeleteMemory(m.id)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:text-[var(--i2-danger)] cursor-pointer"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Clean Acoustic Conversation Canvas — Unobstructed vertical flow, readable 72ch measure */}
          <div ref={chatScrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6">
            <div className="mx-auto flex w-full max-w-[72ch] flex-col pt-4 pb-4 sm:pt-6 sm:pb-6">
              {messages.length === 0 && (() => {
                const hr = new Date().getHours();
                const greeting = isZh
                  ? hr < 6
                    ? '夜深了，随时开始'
                    : hr < 12
                      ? '早上好，今天推进哪件事？'
                      : hr < 18
                        ? '下午好，我在工作台待命'
                        : '晚上好，直接告诉我想法'
                  : hr < 12
                    ? 'Good morning — what shall we work on?'
                    : hr < 18
                      ? 'Good afternoon — how can I help?'
                      : 'Good evening — ready when you are.';
                return (
                  <div className="mx-auto mt-3 flex w-full max-w-[520px] flex-col items-center text-center">
                    {!liveVoiceActive && !voiceStageOpen && !sysKbOpen && (
                      <button
                        type="button"
                        onClick={toggleHubLiveVoice}
                        className="mb-4 overflow-hidden rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] transition-colors hover:border-[var(--i2-border-strong)] cursor-pointer"
                        title={isZh ? '点击开启实时语音对话' : 'Tap to talk live'}
                      >
                        <CompanionAvatar
                          edition={hubCompanionEdition}
                          size={104}
                          srcOverride={hubEffectiveAvatarSrc}
                          outfitKey={hubEffectiveOutfitKey}
                          activity={hubEffectiveActivity}
                          phase="idle"
                          livePortrait
                        />
                      </button>
                    )}
                    <h1 className="text-[20px] font-medium tracking-tight text-[var(--i2-text)] [text-wrap:balance] sm:text-[22px]">
                      {greeting}
                    </h1>
                    <p className="mt-1.5 text-[12.5px] text-[var(--i2-text-tertiary)]">
                      {isZh
                        ? '点击头像随时语音聊 · 拖入图片或文档直接发给我 · 输入 / 唤起快捷指令'
                        : 'Tap portrait to talk live · Drop images or files · Type / for commands'}
                    </p>

                    {/* Precision Hairline Studio Sparks */}
                    <div className="mt-7 w-full divide-y divide-[var(--i2-border)] border-y border-[var(--i2-border)] text-left">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSpaceId(null);
                          setActiveSurface('spaces');
                        }}
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 py-3 text-[13.5px] text-[var(--i2-text-secondary)] transition-colors hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        <span className="truncate">{isZh ? '一句话定制我的专属微应用空间（Spaces）' : 'Design a custom interactive Space mini-app'}</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-45" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveSurface('goals')}
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 py-3 text-[13.5px] text-[var(--i2-text-secondary)] transition-colors hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        <span className="truncate">{isZh ? '启动多智能体并行协作，或下达云端后台目标' : 'Launch multi-agent orchestration or cloud background goals'}</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-45" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveSurface('feed')}
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 py-3 text-[13.5px] text-[var(--i2-text-secondary)] transition-colors hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        <span className="truncate">{isZh ? '查看今日动态流、后台汇报与个性化行动灵感' : 'Explore your live Feed, background reports & Ideas'}</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-45" />
                      </button>
                    </div>
                  </div>
                );
              })()}
              {messages.length > 0 && (
                <div className="space-y-4 pb-4">
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const { thought, answer } = parseThoughtAndAnswer(msg.content);
                    const isThoughtOpen = expandedThoughts[msg.id] ?? false;

                    if (isUser) {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[85%] rounded-xl bg-[var(--i2-gray-900)] px-4 py-3 text-[15px] leading-[1.65] text-[var(--i2-gray-50)]">
                            {Array.isArray(msg.images) && msg.images.length > 0 && (
                              <div className="mb-2 flex flex-wrap gap-2">
                                {msg.images.map((src, i) => (
                                  <img key={i} src={src} alt="attachment" className="max-h-40 rounded-lg object-cover" />
                                ))}
                              </div>
                            )}
                            {Array.isArray(msg.files) && msg.files.length > 0 && (
                              <div className="mb-2 space-y-1">
                                {msg.files.map((f, i) => (
                                  <div key={i} className="flex items-center gap-1.5 text-[12px] text-white/80">
                                    <FileText className="h-3.5 w-3.5 shrink-0 opacity-80" />
                                    <span className="truncate font-mono">{f.name}</span>
                                    <span className="shrink-0 font-mono text-[11px] opacity-60 tabular-nums">
                                      {Math.max(1, Math.round(f.size / 1024))}KB
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                          </div>
                        </div>
                      );
                    }

                    const hasAssistantBody =
                      Boolean(thought) ||
                      Boolean(answer.trim()) ||
                      (Array.isArray(msg.images) && msg.images.length > 0) ||
                      Boolean(msg.createdFile) ||
                      (Array.isArray(msg.movies) && msg.movies.length > 0) ||
                      (Array.isArray(msg.sources) && msg.sources.length > 0);
                    if (!hasAssistantBody) {
                      if (msg.id === streamingMessageId || (isLoading && msg.id === messages[messages.length - 1]?.id)) {
                        return (
                          <div key={msg.id} className="flex flex-col items-start">
                            <div className="pa-surface inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[14px] text-[var(--i2-text-secondary)]">
                              <WorkingDots className="text-[var(--i2-text)]" />
                              <span>{liveActionText || (isZh ? '正在思考…' : 'Thinking…')}</span>
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }

                    return (
                      <div key={msg.id} className="group flex flex-col items-start space-y-2">
                        {thought && (
                          <div className="pa-surface w-full max-w-[94%] overflow-hidden rounded-xl">
                            <button
                              type="button"
                              onClick={() => setExpandedThoughts((prev) => ({ ...prev, [msg.id]: !isThoughtOpen }))}
                              className="flex w-full items-center justify-between px-4 py-2 text-left text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                            >
                              <span>{isZh ? '思考过程' : 'Reasoning trace'}</span>
                              {isThoughtOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                            </button>
                            {isThoughtOpen && (
                              <div className="max-h-52 overflow-y-auto border-t border-[var(--i2-separator)] px-4 py-2.5 font-mono text-xs leading-6 text-[var(--i2-text-secondary)] whitespace-pre-wrap">
                                {thought}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="pa-surface w-fit max-w-[94%] rounded-xl px-5 py-4 text-[15px] leading-[1.7] text-[var(--i2-text)]">
                          {Array.isArray(msg.orchestratorSubtasks) && msg.orchestratorSubtasks.length > 0 && (() => {
                            const isOpen = expandedOrchCards[msg.id] ?? true;
                            const doneCount = msg.orchestratorSubtasks.filter(
                              (s) => s.status === 'completed' || s.status === 'done'
                            ).length;
                            return (
                              <div className="mb-3 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/85">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedOrchCards((prev) => ({ ...prev, [msg.id]: !isOpen }))
                                  }
                                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12px] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--i2-text)]">
                                    <Cpu className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                                    <span>
                                      {isZh
                                        ? `多智能体并行协作 · ${doneCount}/${msg.orchestratorSubtasks.length} 项子任务完成`
                                        : `Multi-Agent Contemplating · ${doneCount}/${msg.orchestratorSubtasks.length} subtasks done`}
                                    </span>
                                  </span>
                                  {isOpen ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                </button>
                                {isOpen && (
                                  <div className="space-y-1.5 border-t border-[var(--i2-border)] px-3.5 py-2.5">
                                    {msg.orchestratorSubtasks.map((st) => (
                                      <div
                                        key={st.id}
                                        className="rounded-xl bg-[var(--i2-bg)]/80 px-2.5 py-2 text-[12px]"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-medium text-[var(--i2-text)]">
                                            <span className="mr-1.5 font-mono text-[10.5px] uppercase text-[var(--i2-brand)]">
                                              [{st.role}]
                                            </span>
                                            {st.title}
                                          </span>
                                          <span className="shrink-0 font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">
                                            {st.status}
                                          </span>
                                        </div>
                                        {(st.summary || st.error) && (
                                          <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--i2-text-secondary)]">
                                            {st.error || st.summary}
                                          </p>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          <AiMessageRenderer
                            text={answer}
                            isZh={isZh}
                            onSaveCodeToComputer={(code, codeLang) => void handleSaveCodeBlockToComputer(code, codeLang)}
                            onPinAsSpace={handlePinHtmlArtifactAsSpace}
                            onOpenUrl={(url) => void navigateMiniBrowser(url, true)}
                          />

                          {/* Generated Images -> shown inline in chat */}
                          {Array.isArray(msg.images) && msg.images.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {msg.images.map((src, i) => (
                                <img
                                  key={i}
                                  src={src.startsWith('/') ? apiUrl(src) : src}
                                  alt={isZh ? '生成的图片' : 'Generated image'}
                                  className="max-h-64 w-auto max-w-full rounded-2xl object-contain ring-1 ring-[var(--i2-border)]"
                                  loading="lazy"
                                />
                              ))}
                            </div>
                          )}

                          {/* Created File Card */}
                          {msg.createdFile && (
                            <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-[var(--i2-surface-elevated)] px-3.5 py-2.5 text-xs ring-1 ring-[var(--i2-border)]">
                              <div className="flex min-w-0 items-center gap-2">
                                <FileCode2 className="h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
                                <span className="truncate font-mono font-medium text-[var(--i2-text)]">
                                  {msg.createdFile.name}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveFileName(msg.createdFile!.name);
                                  setFileRefreshTick((t) => t + 1);
                                  setWorkspaceOpen(true);
                                  setWorkspaceTab('computer');
                                }}
                                className="shrink-0 rounded-full bg-[var(--i2-gray-900)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--i2-gray-800)] cursor-pointer"
                              >
                                {isZh ? '小电脑打开' : 'Open'}
                              </button>
                            </div>
                          )}

                          {/* Movie Search Cards -> Click opens video centre detail */}
                          {Array.isArray(msg.movies) && msg.movies.length > 0 && (
                            <div className="mt-3 flex gap-2.5 overflow-x-auto pb-1">
                              {msg.movies.map((m) => (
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
                                  className="w-24 shrink-0 overflow-hidden rounded-2xl bg-[var(--i2-surface-elevated)] text-left ring-1 ring-[var(--i2-border)] hover:bg-[var(--i2-surface-elevated)] cursor-pointer"
                                >
                                  {m.posterUrl ? (
                                    <img src={m.posterUrl} alt={m.title} loading="lazy" className="aspect-[2/3] w-full object-cover" />
                                  ) : (
                                    <div className="flex aspect-[2/3] w-full items-center justify-center bg-[var(--i2-gray-800)] text-[10px] text-[var(--i2-gray-400)]">
                                      {m.mediaType === 'tv' ? 'TV' : 'FILM'}
                                    </div>
                                  )}
                                  <div className="p-2">
                                    <p className="line-clamp-1 text-[11px] font-semibold text-[var(--i2-text)]">{m.title}</p>
                                    <p className="text-[10px] text-[var(--i2-text-secondary)]">
                                      {m.year || '—'}{m.rating > 0 ? <> · <Star className="inline h-3 w-3 -mt-0.5" aria-hidden="true" />{m.rating.toFixed(1)}</> : ''}
                                    </p>
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Research Sources -> Click opens inside Mini Browser */}
                          {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                            <div className="mt-3 space-y-1.5">
                              {msg.sources.map((src, idx) => (
                                <button
                                  key={`${src.url}_${idx}`}
                                  type="button"
                                  onClick={() => void navigateMiniBrowser(src.url, true)}
                                  className="flex w-full items-center gap-2 rounded-xl bg-[var(--i2-surface-elevated)] px-3 py-2 text-left text-xs text-[var(--i2-text)] ring-1 ring-[var(--i2-border)] hover:bg-[var(--i2-surface-elevated)] cursor-pointer"
                                >
                                  <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--i2-brand)]" />
                                  <span className="min-w-0 flex-1 truncate">{src.title || src.url}</span>
                                </button>
                              ))}
                            </div>
                          )}
                          {/* Muse 三层执行状态：Layer 1 极简汇总 -> Layer 2 步骤详情 -> Layer 3 底层追踪 */}
                          {Array.isArray(msg.timeline) && msg.timeline.length > 0 && (
                            <TaskTimelineCollapsible
                              steps={msg.timeline}
                              plan={msg.timelinePlan}
                              isZh={isZh}
                              onInspectTrace={() => openStudio('traces')}
                            />
                          )}
                        </div>

                        {/* Subtle Quiet Micro-Actions + Cross-Module Study Actions */}
                        <div className="flex flex-wrap items-center gap-3 pl-1 text-[11px] text-[var(--i2-text-tertiary)] opacity-85 transition-opacity group-hover:opacity-100">
                          <button type="button" onClick={() => handleCopy(msg.id, msg.content)} className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap">
                            {copiedId === msg.id ? <Check className="h-3 w-3 text-[var(--i2-brand)]" /> : <Copy className="h-3 w-3" />}
                            <span>{copiedId === msg.id ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制' : 'Copy')}</span>
                          </button>
                          <button type="button" onClick={() => void speakText(msg.content)} className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap">
                            <Volume2 className="h-3 w-3" />
                            <span>{isZh ? '朗读' : 'Speak'}</span>
                          </button>
                          {answer.trim().length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const firstLine = answer.split(/\n+/).map((l) => l.trim()).find(Boolean) || answer.trim();
                                saveBridgePhraseToSrsAndRecord({
                                  sourceText: firstLine.slice(0, 120),
                                  translatedText: answer.trim().slice(0, 180),
                                  sourceLanguage: /[\u0600-\u06FF]/.test(firstLine) ? 'ar' : /[A-Za-z]/.test(firstLine) ? 'en' : 'zh',
                                  targetLanguage: isZh ? 'zh' : 'en',
                                  mode: 'aihub',
                                });
                                oneToast(isZh ? '已存为语言中心复习词卡' : 'Saved to Language Studio flashcards');
                              }}
                              className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-brand)] cursor-pointer whitespace-nowrap"
                            >
                              <BookmarkPlus className="h-3 w-3" />
                              <span>{isZh ? '存为词卡' : 'Save Card'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openLanguageCenterWithTarget({ targetTab: 'flashcards', lang: 'ar' })}
                            className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap"
                          >
                            <GraduationCap className="h-3 w-3" />
                            <span>{isZh ? '语言中心' : 'Language'}</span>
                          </button>
                          {!isLoading && (
                            <button type="button" onClick={() => handleRetryMessage(msg.id)} className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap">
                              <RefreshCw className="h-3 w-3" />
                              <span>{isZh ? '重试' : 'Retry'}</span>
                            </button>
                          )}
                          {Array.isArray(msg.timeline) && msg.timeline.length > 0 && (
                            <button type="button" onClick={() => openStudio('traces')} className="inline-flex min-h-[28px] items-center gap-1 hover:text-[var(--i2-text)] cursor-pointer whitespace-nowrap">
                              <Cpu className="h-3 w-3" />
                              <span>{isZh ? '追踪' : 'Trace'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {isLoading && !streamingMessageId && !(messages[messages.length - 1]?.role === 'assistant' && !String(messages[messages.length - 1]?.content || '').trim()) && (
                    <div className="i2-status-card pa-surface inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs text-[var(--i2-text-secondary)]">
                      <WorkingDots className="text-[var(--i2-text)]" />
                      <span>
                        {liveActionText ||
                          (workPanel && !workPanel.done
                            ? workPanel.steps[workPanel.steps.length - 1]
                            : isZh ? '正在思考…' : 'Thinking…')}
                      </span>
                    </div>
                  )}
                  {workPanel && !workPanel.done && streamingMessageId && String(messages.find((m) => m.id === streamingMessageId)?.content || '').trim().length > 0 && (
                    <div className="i2-status-card inline-flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--i2-text-secondary)]">
                      <WorkingDots className="text-[var(--i2-brand)]" />
                      <span className="truncate">{liveActionText || workPanel.steps[workPanel.steps.length - 1] || (isZh ? '正在干活…' : 'Working…')}</span>
                    </div>
                  )}
                  {/* Muse 三层执行状态：实时执行进度 */}
                  {streamingMessageId && liveTimeline.length > 0 && (
                    <div className="w-full max-w-[560px]">
                      <TaskTimeline
                        steps={liveTimeline}
                        plan={livePlan}
                        isZh={isZh}
                        compact
                        onInspectTrace={() => openStudio('traces')}
                      />
                    </div>
                  )}
                  {/* 聊天流小框：工作台本体贴到占位上真播画面（miniBoxRect 定位），点一下展开完整界面 */}
                  {browserActivity && !workspaceOpen && (
                    <div className={`${miniPortrait ? 'w-[min(300px,62vw)]' : 'w-full max-w-[560px]'} shrink-0`}>
                      <div
                        ref={miniBoxRef}
                        className={`${miniPortrait ? 'aspect-[9/16]' : 'aspect-video'} w-full shrink-0 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-black shadow-[var(--i2-shadow-sm)]`}
                      />
                      <div className="mt-1.5 flex items-start gap-2 px-0.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-[var(--i2-text)]">
                            {browserActivity.kind === 'yt-video'
                              ? browserActivity.title || (browserActivity.platform === 'bilibili' ? (isZh ? 'B站视频' : 'Bilibili video') : isZh ? 'YouTube 视频' : 'YouTube video')
                              : browserActivity.kind === 'yt-search'
                                ? isZh
                                  ? `正在找「${browserActivity.query || ''}」的视频…`
                                  : `Finding "${browserActivity.query || ''}" videos…`
                                : browserActivity.url || (isZh ? '小浏览器' : 'Mini browser')}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-[var(--i2-text-secondary)]">
                            {browserActivity.kind === 'yt-video'
                              ? browserActivity.playerState === 1
                                ? isZh
                                  ? browserActivity.platform === 'bilibili'
                                    ? '正在播放（B站）'
                                    : `${browserActivity.muted ? '静音播放中' : '正在播放'} ${Math.floor((browserActivity.currentTime || 0) / 60)}:${String((browserActivity.currentTime || 0) % 60).padStart(2, '0')}${browserActivity.duration ? ` / ${Math.floor(browserActivity.duration / 60)}:${String(browserActivity.duration % 60).padStart(2, '0')}` : ''}${browserActivity.quality ? ` · ${browserActivity.quality}` : ''}`
                                  : 'Playing'
                                : browserActivity.playerState === 2
                                  ? isZh
                                    ? '已暂停'
                                    : 'Paused'
                                  : isZh
                                    ? '正在打开…'
                                    : 'Opening…'
                              : browserActivity.loading
                                ? isZh
                                  ? '正在打开…'
                                  : 'Opening…'
                                : isZh
                                  ? '小浏览器工作中'
                                  : 'Mini browser working'}
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label={isZh ? '关闭小浏览器' : 'Close mini browser'}
                          onClick={closeMiniBrowserFully}
                          className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                  {/* 实时航班地图小框：查航班时出现，飞机在地图上实时动，文字回答照常在气泡里 */}
                  {flightMapOpen && (
                    <FlightLiveMap isZh={isZh} seed={flightMapSeed} onClose={() => setFlightMapOpen(false)} />
                  )}
                  {/* OSIRIS 第二批小框卡片：雷达/摄像头/卫星/冲突/到站/礼拜/快递/附近/机票 */}
                  {osirisCard && (
                    <OsirisLiveCard isZh={isZh} card={osirisCard} onClose={() => setOsirisCard(null)} />
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>
          </div>

          {/* ONE 专属输入框 · 方案 C 银环朱砂点（对齐 72ch 声学工作台阅读宽度） */}
          <div className={`mx-auto w-full max-w-[72ch] shrink-0 px-4 pt-2 sm:px-6 ${sysKbOpen ? 'pb-2' : 'pb-4'}`}>
            {incomingBridgeCtx && (
              <div className="pa-surface mb-2.5 rounded-xl p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                      <span className="pa-mono uppercase tracking-[0.06em]">
                        {incomingBridgeCtx.origin === 'interpreter'
                          ? (isZh ? '来自实时翻译' : 'FROM LIVE TRANSLATE')
                          : incomingBridgeCtx.origin === 'language'
                            ? (isZh ? '来自语言中心' : 'FROM LANGUAGE STUDIO')
                            : incomingBridgeCtx.origin === 'library'
                              ? (isZh ? '来自图书馆' : 'FROM LIBRARY')
                              : (isZh ? '学习上下文' : 'STUDY CONTEXT')}
                      </span>
                      {incomingBridgeCtx.sourceLanguage && (
                        <span>
                          · {incomingBridgeCtx.sourceLanguage}
                          {incomingBridgeCtx.targetLanguage ? ` → ${incomingBridgeCtx.targetLanguage}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-[13px] font-medium text-[var(--i2-text)]">
                      {incomingBridgeCtx.sourceText}
                    </p>
                    {incomingBridgeCtx.translatedText && (
                      <p className="mt-0.5 truncate text-[12px] text-[var(--i2-text-secondary)]">
                        {incomingBridgeCtx.translatedText}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const p = incomingBridgeCtx.prompt;
                        clearPendingAiBridgeContext();
                        setIncomingBridgeCtx(null);
                        setPromptInput('');
                        void handleSend(p, 'deep');
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--i2-brand)] px-2.5 text-[11.5px] font-medium text-white cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{isZh ? '一键精讲' : 'Explain'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearPendingAiBridgeContext();
                        setIncomingBridgeCtx(null);
                      }}
                      aria-label={isZh ? '关闭上下文' : 'Dismiss'}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--i2-border)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Muse Action-Approval Card：敏感或外部动作先征得用户授权 */}
            {pendingTaskConfirm && (
              <div className="i2-glass-strong mb-2.5 rounded-xl border border-[var(--i2-border-strong)] p-3.5">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-[var(--i2-text)]">
                      {isZh ? '需要你的确认' : 'Approval Needed'}
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--i2-text-secondary)]">
                      {pendingTaskConfirm.summary}
                    </p>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={taskConfirmBusy}
                        onClick={() => void respondTaskConfirm('confirm')}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--i2-gray-900)] px-3.5 text-[12px] font-medium text-white hover:opacity-90 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{isZh ? '本次允许' : 'Allow Once'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={taskConfirmBusy}
                        onClick={() => void respondTaskConfirm('cancel')}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-[var(--i2-border-strong)] px-3.5 text-[12px] text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer disabled:opacity-50"
                      >
                        <span>{isZh ? '拒绝取消' : 'Deny'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {(attachedImages.length > 0 || attachedDocs.length > 0) && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {attachedImages.map((src, idx) => (
                  <div key={`img-${idx}`} className="relative">
                    <img src={src} alt="upload" className="h-12 w-12 rounded-xl object-cover ring-1 ring-[var(--i2-border)]" />
                    <button
                      type="button"
                      onClick={() => setAttachedImages((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--i2-gray-900)] text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {attachedDocs.map((doc, idx) => (
                  <div
                    key={`doc-${idx}`}
                    className="inline-flex max-w-[220px] items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1.5 text-[12px] text-[var(--i2-text)]"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-secondary)]" />
                    <span className="truncate font-mono text-[11.5px]">{doc.name}</span>
                    <span className="shrink-0 font-mono text-[10.5px] text-[var(--i2-text-tertiary)] tabular-nums">
                      {Math.max(1, Math.round(doc.size / 1024))}K
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachedDocs((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={isZh ? '移除文件' : 'Remove file'}
                      className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Slash Command Menu: appears cleanly above the Silver-Ring Composer when typing / */}
            {slashCommands.length > 0 && (
              <AiSlashCommandMenu
                items={slashCommands}
                selectedIndex={Math.min(slashSelectedIdx, slashCommands.length - 1)}
                isZh={isZh}
                onSelect={handleSelectSlashCommand}
                onHover={setSlashSelectedIdx}
              />
            )}

            {/* Quiet Muse Quick-Mode Strip directly above the Silver-Ring Composer */}
            <div className="mb-1.5 flex items-center justify-between gap-2 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex items-center gap-1">
                {modes.slice(0, 4).map((m) => {
                  const active = !contemplatingMode && capabilityMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setContemplatingMode(false);
                        setCapabilityMode(m.id);
                      }}
                      className={`h-8 rounded-lg border px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--i2-gray-900)] bg-[var(--i2-gray-900)] text-white'
                          : 'border-transparent text-[var(--i2-text-secondary)] hover:border-[var(--i2-border)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setContemplatingMode((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    contemplatingMode
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] text-white'
                      : 'border-transparent text-[var(--i2-text-secondary)] hover:border-[var(--i2-border)] hover:text-[var(--i2-text)]'
                  }`}
                  title={
                    isZh
                      ? '开启后将由主控智能体并行拆解并调动多个专业子智能体协同完成复杂任务'
                      : 'Dispatch complex requests to the parallel Multi-Agent Orchestrator'
                  }
                >
                  <Cpu className="h-3 w-3" />
                  <span>{isZh ? '多智能体协作' : 'Multi-Agent'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCapabilityMode('browser');
                  openWorkspaceTo('browser');
                }}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  capabilityMode === 'browser' || (workspaceOpen && workspaceTab === 'browser')
                    ? 'border-[var(--i2-brand)]/35 bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                    : 'border-transparent text-[var(--i2-text-tertiary)] hover:border-[var(--i2-border)] hover:text-[var(--i2-text)]'
                }`}
                title={isZh ? '云浏览器模式：对话走云端真浏览器打开网页并截图回来' : 'Cloud browser mode: chat runs through the real cloud browser'}
              >
                <Globe className="h-3 w-3" />
                <span>{isZh ? '云浏览器' : 'Browser'}</span>
              </button>
            </div>

            {/* 方案 C 银环朱砂点：外层银环（29.5px）+ 内层玻璃（28px，同心） */}
            <div className="one-composer-ring rounded-[29.5px] p-[1.5px]">
            <div className="i2-glass-strong flex items-end gap-1.5 rounded-[28px] px-2.5 py-2">
              <span aria-hidden="true" className="flex h-9 w-5 shrink-0 items-center justify-center">
                <span className="one-composer-dot" />
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.txt,.md,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.sql,.yaml,.yml,.xml,.log"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleImageFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-[background-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96]"
                title={isZh ? '上传图片或文档' : 'Attach image or file'}
              >
                <Paperclip className="h-4 w-4" strokeWidth={1.75} />
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={promptInput}
                onChange={(e) => {
                  setPromptInput(e.target.value);
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(130, Math.max(36, el.scrollHeight))}px`;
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
                placeholder={isZh ? `给 ${companionDisplayName} 发消息，或输入 / 唤起能力指令…` : `Message ${companionDisplayName}, or type / for commands…`}
                aria-label={isZh ? `给 ${companionDisplayName} 发消息` : `Message ${companionDisplayName}`}
                className="one-composer-field max-h-[130px] min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[16px] sm:text-[15px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
              />

              <button
                type="button"
                onClick={toggleHubLiveVoice}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer transition-[background-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96] ${
                  liveVoiceActive || isListening
                    ? 'bg-[var(--i2-seal-soft)] text-[var(--i2-seal)]'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
                }`}
                title={liveVoiceActive ? (isZh ? '结束实时语音' : 'End live voice') : (isZh ? '实时语音对话' : 'Start live voice')}
              >
                <Mic className={`h-4 w-4 ${liveVoiceActive ? 'animate-pulse' : ''}`} strokeWidth={1.75} />
              </button>

              {isLoading ? (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--i2-gray-900)] text-white hover:bg-[var(--i2-gray-800)] cursor-pointer transition-[background-color,scale] duration-150 ease-out enabled:active:scale-[0.96]"
                  title={isZh ? '停止' : 'Stop'}
                >
                  <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.75} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={!promptInput.trim() && attachedImages.length === 0 && attachedDocs.length === 0}
                  className="one-composer-send flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:opacity-90 disabled:opacity-25 cursor-pointer transition-[opacity,scale] duration-150 ease-out enabled:active:scale-[0.96]"
                  title={isZh ? '发送' : 'Send'}
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
            </div>
          </div>
            </>
          )}
        </section>

        {/* Right Pane: Built-in Mini Browser & Mini Computer Workspace.
            呈现定版：AI 干活时先在聊天里出小框，点小框才展开；本体常驻挂载同一个节点，
            收起时定位贴到聊天流小框上真播画面（compact），展开/收起只改定位不重载，
            搜索/播放照常进行，不跳界面打断聊天。 */}
        <div
          className={
            workspaceOpen
              ? workspaceExpanded
                ? 'h-full w-full'
                : 'h-full w-full lg:w-[52%] xl:w-[54%]'
              : browserActivity && miniBoxRect
                ? `fixed z-20 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-black shadow-[var(--i2-shadow-md)] ${miniBoxRect.visible ? '' : 'invisible'}`
                : 'pointer-events-none absolute left-0 top-0 h-px w-px overflow-hidden opacity-0'
          }
          style={
            !workspaceOpen && browserActivity && miniBoxRect
              ? { left: miniBoxRect.left, top: miniBoxRect.top, width: miniBoxRect.width, height: miniBoxRect.height, clipPath: miniBoxRect.clipPath }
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
                // 展开时点收起：还有活动就缩回聊天小框继续播，没活动才真关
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
            {/* 小框形态：整框可点，点一下展开完整画面（iframe 吃点击，靠这层接住） */}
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
                  className={`absolute bottom-2 right-2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm transition-opacity duration-700 ${
                    miniHintVisible ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {isZh ? '点开看完整画面' : 'Tap to open'}
                </span>
              </button>
            )}
        </div>
      </div>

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

      {showStudioDrawer && (
        <AiCenterStudioDrawer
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
      )}

      {showAdminConsole && (
        <OneAiAdminConsole isZh={isZh} onClose={() => setShowAdminConsole(false)} />
      )}

      {showAgentWorkspace && agentRuntimeEnabled && (
        <AgentWorkspacePanel
          isZh={isZh}
          isBoss={Boolean(isBoss || isAdmin)}
          onClose={() => setShowAgentWorkspace(false)}
        />
      )}
    </div>
  );
};

/**
 * ONE Sovereign AI Hub — Flagship Autonomous Agent Center
 *
 * Signature EARTH ONE Atelier Experience:
 *  - Minimalist editorial chat canvas (Ceramic Light & Obsidian Dark)
 *  - Collapsible Left Rail (Threads · Artifacts Vault · Long-Term Memory · Evolved Skills · MCP/Engines)
 *  - Expandable Right-Side Real-Time Workbench (Interactive HTML/SVG/Quiz/Report/Code Canvas + Proof of Work)
 *  - Zero paid-tier paywalls — powered by Gemini 4 Hydrogen (xhigh + Search + URL + Code Execution + Live)
 *    paired seamlessly with the user's own configured AI Gateway models.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  AudioLines,
  BookOpen,
  Brain,
  Code2,
  Cpu,
  Globe,
  Loader2,
  Mic,
  Moon,
  PanelLeft,
  PanelRight,
  Paperclip,
  SlidersHorizontal,
  Compass,
  Square,
  Sun,
  X,
} from 'lucide-react';
import type { Language, User } from '../../../types/index.ts';
import { apiUrl } from '../../../apiBase.ts';
import { OneAiAdminConsole } from '../OneAiAdminConsole.tsx';
import { SovereignSidebar, type SidebarTab } from './SovereignSidebar.tsx';
import { SovereignWorkbench } from './SovereignWorkbench.tsx';
import { SovereignMessageItem } from './SovereignMessageItem.tsx';
import { SovereignLiveOverlay } from './SovereignLiveOverlay.tsx';
import {
  MODE_META,
  buildSovereignHeaders,
  sovereignJson,
  streamSovereignSse,
  type DraftAttachment,
  type EnginePreference,
  type EnginesSnapshot,
  type ExecutionStep,
  type MemoryCategory,
  type PendingApproval,
  type ResearchPlan,
  type SovereignArtifact,
  type SovereignBackgroundTask,
  type SovereignBackgroundTaskLog,
  type SovereignMcpServer,
  type SovereignMemory,
  type SovereignMessage,
  type SovereignMode,
  type SovereignSession,
  type SovereignSkill,
} from './types.ts';

export interface SovereignAIHubProps {
  lang: Language;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  memberNumber?: string;
  isBoss?: boolean;
  onBack?: () => void;
  onNavigateTab?: (tab: string) => void;
  currentUser?: (Partial<User> & { memberNumber?: string }) | null;
  onOpenProfile?: () => void;
}

const STARTER_INTENTS: Array<{
  title: string;
  subtitle: string;
  mode: SovereignMode;
  prompt: string;
  icon: React.ReactNode;
}> = [
  {
    title: '全网深度研究简报',
    subtitle: '先共创大纲，再多信源核验并输出带引用研报',
    mode: 'research',
    prompt: '请深度调研 2026 年个人自主智能体与本地大模型协同架构的最新进展，比较主流路径的优缺点，并生成带引用来源的研究简报。',
    icon: <Globe className="w-4 h-4 text-[#E04A22]" />,
  },
  {
    title: '交互式画布原型工坊',
    subtitle: '直接编译可在右侧画布即时运行的单页应用',
    mode: 'sandbox',
    prompt: '帮我制作一个极简瑞士风的交互式复利与资产配置可视化计算器（HTML 单文件），支持滑块实时调节年化率、年限和月定投并绘出动态曲线图，发布到右侧画布。',
    icon: <Code2 className="w-4 h-4 text-[#E04A22]" />,
  },
  {
    title: '跨库精读与 FSRS 词卡',
    subtitle: '联动站内图书馆、语言词卡与互动自测卷',
    mode: 'ecosystem',
    prompt: '先检索站内图书馆里关于哲学或文学的经典书籍，挑选 5 个高价值英文/双语核心表达，生成一份互动自测卷放到右侧画布，并准备写入我的 FSRS 生词卡。',
    icon: <BookOpen className="w-4 h-4 text-[#E04A22]" />,
  },
  {
    title: '极限深度推演与验证',
    subtitle: 'xhigh 深度推理 + 代码沙盒数值核验',
    mode: 'think',
    prompt: '请从第一性原理拆解如何为个人知识库设计混合检索（BM25 + 向量 + 时间衰减）重排公式，并用 Python 沙盒模拟 3 组场景对比排序效果。',
    icon: <Brain className="w-4 h-4 text-[#E04A22]" />,
  },
];

export const SovereignAIHub: React.FC<SovereignAIHubProps> = ({
  theme = 'light',
  onToggleTheme,
  isBoss = false,
  onBack,
}) => {
  const isDark = theme === 'dark';

  // Layout state
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('threads');
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [workbenchTab, setWorkbenchTab] = useState<'canvas' | 'trace'>('canvas');
  const [workbenchFullscreen, setWorkbenchFullscreen] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  // Domain state
  const [engines, setEngines] = useState<EnginesSnapshot>({ geminiReady: true, ownModels: [] });
  const [sessions, setSessions] = useState<SovereignSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SovereignMessage[]>([]);
  const [artifacts, setArtifacts] = useState<SovereignArtifact[]>([]);
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [memories, setMemories] = useState<SovereignMemory[]>([]);
  const [skills, setSkills] = useState<SovereignSkill[]>([]);
  const [mcpServers, setMcpServers] = useState<SovereignMcpServer[]>([]);
  const [backgroundTasks, setBackgroundTasks] = useState<SovereignBackgroundTask[]>([]);
  const [backgroundTasksLoading, setBackgroundTasksLoading] = useState(false);

  // Composer state
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<SovereignMode>('auto');
  const [enginePref, setEnginePref] = useState<EnginePreference>('auto');
  const [collaborativePlan, setCollaborativePlan] = useState(true);
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [iteratingArtifact, setIteratingArtifact] = useState<SovereignArtifact | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [evolutionBanner, setEvolutionBanner] = useState<string | null>(null);
  const [recordingMemo, setRecordingMemo] = useState(false);
  const [transcribingMemo, setTranscribingMemo] = useState(false);
  const [speakingBusy, setSpeakingBusy] = useState(false);
  const [backgroundModeEnabled, setBackgroundModeEnabled] = useState(false);
  const [backgroundQueueing, setBackgroundQueueing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  // Bootstrap persistent data
  const loadBootstrap = useCallback(async () => {
    try {
      const data = await sovereignJson<{
        engines: EnginesSnapshot;
        sessions: SovereignSession[];
        memories: SovereignMemory[];
        skills: SovereignSkill[];
        mcpServers: SovereignMcpServer[];
        artifacts: SovereignArtifact[];
      }>('/api/sovereign-ai/bootstrap');
      setEngines(data.engines);
      setSessions(data.sessions);
      setMemories(data.memories);
      setSkills(data.skills);
      setMcpServers(data.mcpServers);
      setArtifacts(data.artifacts);
    } catch {
      // keep clean empty state if server is still warming up
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const loadBackgroundTasks = useCallback(async () => {
    setBackgroundTasksLoading(true);
    try {
      const data = await sovereignJson<{ backgroundTasks?: SovereignBackgroundTask[] }>('/api/sovereign-core/tasks');
      setBackgroundTasks(
        Array.isArray(data.backgroundTasks)
          ? [...data.backgroundTasks].sort((a, b) => b.createdAt - a.createdAt)
          : [],
      );
    } catch {
      // A signed-in session may not be available yet; do not interrupt the regular AI chat.
    } finally {
      setBackgroundTasksLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBackgroundTasks();
  }, [loadBackgroundTasks]);

  const hasActiveBackgroundTasks = useMemo(
    () => backgroundTasks.some((task) => ['queued', 'running', 'waiting_confirm'].includes(task.status)),
    [backgroundTasks],
  );

  useEffect(() => {
    if (!hasActiveBackgroundTasks) return;
    const timer = window.setInterval(() => {
      void loadBackgroundTasks();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveBackgroundTasks, loadBackgroundTasks]);

  // Load a specific session
  const handleSelectSession = useCallback(async (sessionId: string) => {
    setActiveSessionId(sessionId);
    try {
      const data = await sovereignJson<{
        session: SovereignSession;
        messages: SovereignMessage[];
        artifacts: SovereignArtifact[];
      }>(`/api/sovereign-ai/sessions/${encodeURIComponent(sessionId)}`);
      setMessages(data.messages);
      setMode(data.session.mode);
      setEnginePref(data.session.enginePref);
      if (data.artifacts.length > 0) {
        setArtifacts((prev) => {
          const map = new Map(prev.map((a) => [a.id, a]));
          for (const a of data.artifacts) map.set(a.id, a);
          return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
        });
        setActiveArtifactId(data.artifacts[0].id);
      }
    } catch {
      // ignore load error
    }
  }, []);

  const handleNewSession = useCallback(() => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setActiveSessionId(null);
    setMessages([]);
    setIteratingArtifact(null);
    setWorkbenchOpen(false);
    setEvolutionBanner(null);
    textareaRef.current?.focus();
  }, []);

  // Scroll to bottom gently as stream updates
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isStreaming]);

  // Slash command filtering from active Evolved Skills
  const slashMatches = useMemo(() => {
    const m = draft.match(/^\/([a-z0-9_-]*)$/i);
    if (!m) return [];
    const q = m[1].toLowerCase();
    return skills.filter(
      (s) => s.status === 'active' && (s.slug.includes(q) || s.name.toLowerCase().includes(q)),
    );
  }, [draft, skills]);

  // Derived trace & sources from the latest assistant turn
  const latestTraceData = useMemo(() => {
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    return {
      steps: lastAssistant?.steps || [],
      sources: lastAssistant?.sources || [],
    };
  }, [messages]);

  // Session-scoped artifacts shown in Workbench
  const sessionArtifacts = useMemo(() => {
    if (!activeSessionId) return artifacts;
    const scoped = artifacts.filter((a) => a.sessionId === activeSessionId);
    return scoped.length > 0 ? scoped : artifacts;
  }, [artifacts, activeSessionId]);

  // Shared SSE handler for chat, research launch, and HITL approval resume
  const consumeStream = useCallback(
    async (
      endpoint: string,
      payload: Record<string, unknown>,
      placeholderAssistantId: string,
    ) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setIsStreaming(true);

      let resolvedAssistantId = placeholderAssistantId;

      try {
        await streamSovereignSse(
          endpoint,
          payload,
          (ev) => {
            if (ev.type === 'session') {
              const sid = String(ev.sessionId || '');
              const mid = String(ev.messageId || placeholderAssistantId);
              const title = String(ev.title || '新对话');
              if (sid) {
                setActiveSessionId(sid);
                setSessions((prev) => {
                  const exists = prev.some((s) => s.id === sid);
                  const nextSession: SovereignSession = {
                    id: sid,
                    title,
                    mode,
                    enginePref,
                    pinned: false,
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                  };
                  return exists
                    ? prev.map((s) => (s.id === sid ? { ...s, title, updatedAt: Date.now() } : s))
                    : [nextSession, ...prev];
                });
              }
              if (mid && mid !== resolvedAssistantId) {
                const prevId = resolvedAssistantId;
                resolvedAssistantId = mid;
                setMessages((prev) =>
                  prev.map((m) => (m.id === prevId ? { ...m, id: mid, sessionId: sid || m.sessionId } : m)),
                );
              }
            } else if (ev.type === 'step' && ev.step) {
              const incoming = ev.step as ExecutionStep;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== resolvedAssistantId) return m;
                  const exists = m.steps.some((s) => s.id === incoming.id);
                  return {
                    ...m,
                    steps: exists
                      ? m.steps.map((s) => (s.id === incoming.id ? incoming : s))
                      : [...m.steps, incoming],
                  };
                }),
              );
            } else if (ev.type === 'thought' && typeof ev.delta === 'string') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId ? { ...m, thoughtSummary: m.thoughtSummary + ev.delta } : m,
                ),
              );
            } else if (ev.type === 'delta' && typeof ev.text === 'string') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId ? { ...m, content: m.content + ev.text } : m,
                ),
              );
            } else if (ev.type === 'source' && ev.source) {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== resolvedAssistantId) return m;
                  if (m.sources.some((s) => s.url === ev.source.url)) return m;
                  return { ...m, sources: [...m.sources, ev.source] };
                }),
              );
            } else if (ev.type === 'artifact' && ev.artifact) {
              const art = ev.artifact as SovereignArtifact;
              setArtifacts((prev) => [art, ...prev.filter((a) => a.id !== art.id)]);
              setActiveArtifactId(art.id);
              setWorkbenchTab('canvas');
              setWorkbenchOpen(true);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId && !m.artifactIds.includes(art.id)
                    ? { ...m, artifactIds: [...m.artifactIds, art.id] }
                    : m,
                ),
              );
            } else if (ev.type === 'research_plan' && ev.plan) {
              setMessages((prev) =>
                prev.map((m) => (m.id === resolvedAssistantId ? { ...m, researchPlan: ev.plan } : m)),
              );
            } else if (ev.type === 'approval_required' && ev.approval) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId ? { ...m, pendingApproval: ev.approval } : m,
                ),
              );
            } else if (ev.type === 'evolution') {
              const mems = Array.isArray(ev.memoriesAdded) ? ev.memoriesAdded : [];
              const skillProp = ev.skillProposed;
              if (mems.length > 0 || skillProp) {
                loadBootstrap();
                const parts: string[] = [];
                if (mems.length > 0) parts.push(`已自动沉淀 ${mems.length} 条长期记忆`);
                if (skillProp) parts.push(`提议新技能「/${skillProp.slug}」（在左侧技能库一键批准）`);
                setEvolutionBanner(parts.join(' · '));
              }
            } else if (ev.type === 'done') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId
                    ? { ...m, isStreaming: false, routeMeta: ev.routeMeta || m.routeMeta }
                    : m,
                ),
              );
            } else if (ev.type === 'error') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId
                    ? { ...m, isStreaming: false, errorText: String(ev.message || '执行出错') }
                    : m,
                ),
              );
            }
          },
          ctrl.signal,
        );
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === resolvedAssistantId
                ? {
                    ...m,
                    isStreaming: false,
                    errorText: err instanceof Error ? err.message : '网络中断，请重试。',
                  }
                : m,
            ),
          );
        } else {
          setMessages((prev) =>
            prev.map((m) => (m.id === resolvedAssistantId ? { ...m, isStreaming: false } : m)),
          );
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [mode, enginePref, loadBootstrap],
  );

  const handleQueueBackgroundTask = useCallback(async (goal: string) => {
    const cleanGoal = goal.trim();
    if (!cleanGoal || backgroundQueueing) return;
    if (attachments.length > 0 || iteratingArtifact) {
      setEvolutionBanner('后台运行目前接收纯文本目标。请先移除附件或退出产物迭代，再提交后台任务。');
      return;
    }
    setBackgroundQueueing(true);
    setEvolutionBanner(null);
    try {
      const data = await sovereignJson<{
        runtimeTask: SovereignBackgroundTask;
        deduplicated?: boolean;
      }>('/api/sovereign-core/tasks/queue', {
        method: 'POST',
        body: JSON.stringify({
          goal: cleanGoal,
          sessionId: activeSessionId || undefined,
          idempotencyKey: `sov_ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
          enableLiveWeb: true,
          lang: 'zh',
        }),
      });
      setBackgroundTasks((prev) => [
        data.runtimeTask,
        ...prev.filter((task) => task.id !== data.runtimeTask.id),
      ].sort((a, b) => b.createdAt - a.createdAt));
      setDraft('');
      setSidebarTab('tasks');
      setSidebarOpen(true);
      setEvolutionBanner(
        data.deduplicated
          ? '这个后台任务已存在，已恢复显示原任务。'
          : '已交给 ONE 后台持续运行。你可以关闭页面，任务会保存在后台队列中。',
      );
    } catch (error) {
      setEvolutionBanner(error instanceof Error ? error.message : '后台任务提交失败，请检查登录状态后重试。');
    } finally {
      setBackgroundQueueing(false);
    }
  }, [backgroundQueueing, attachments.length, iteratingArtifact, activeSessionId]);

  const handleCancelBackgroundTask = useCallback(async (runtimeTaskId: string) => {
    const data = await sovereignJson<{ runtimeTask: SovereignBackgroundTask }>(
      `/api/sovereign-core/background/${encodeURIComponent(runtimeTaskId)}/cancel`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    setBackgroundTasks((prev) => prev.map((task) => task.id === runtimeTaskId ? data.runtimeTask : task));
  }, []);

  const handleResumeBackgroundTask = useCallback(async (sovereignTaskId: string) => {
    const data = await sovereignJson<{ runtimeTask: SovereignBackgroundTask }>(
      `/api/sovereign-core/tasks/${encodeURIComponent(sovereignTaskId)}/queue-resume`,
      {
        method: 'POST',
        body: JSON.stringify({
          sessionId: activeSessionId || undefined,
          idempotencyKey: `sov_resume_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          enableLiveWeb: true,
          lang: 'zh',
        }),
      },
    );
    setBackgroundTasks((prev) => [
      data.runtimeTask,
      ...prev.filter((task) => task.id !== data.runtimeTask.id),
    ].sort((a, b) => b.createdAt - a.createdAt));
  }, [activeSessionId]);

  const handleLoadBackgroundTaskLogs = useCallback(async (runtimeTaskId: string) => {
    const data = await sovereignJson<{ logs?: SovereignBackgroundTaskLog[] }>(
      `/api/sovereign-core/background/${encodeURIComponent(runtimeTaskId)}`,
    );
    return Array.isArray(data.logs) ? data.logs : [];
  }, []);

  const handleDiscoverTools = useCallback(async (goal: string) => {
    const data = await sovereignJson<{ runtimeTask: SovereignBackgroundTask; deduplicated?: boolean }>(
      '/api/sovereign-core/tools/discover',
      {
        method: 'POST',
        body: JSON.stringify({
          goal,
          sessionId: activeSessionId || undefined,
          idempotencyKey: `tool_scout_ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`,
          lang: 'zh',
        }),
      },
    );
    setBackgroundTasks((prev) => [
      data.runtimeTask,
      ...prev.filter((task) => task.id !== data.runtimeTask.id),
    ].sort((a, b) => b.createdAt - a.createdAt));
    setSidebarTab('tasks');
    setSidebarOpen(true);
    setEvolutionBanner(
      data.deduplicated
        ? '这个工具研究任务已存在，已重新显示原任务。'
        : '已启动后台工具研究。它会检查公开资料和当前只读工具，再运行沙箱验证；不会自行启用候选技能。',
    );
  }, [activeSessionId]);

  const handleApproveDiscoveredSkill = useCallback(async (skillId: string) => {
    await sovereignJson<{ skill: SovereignSkill }>(
      `/api/sovereign-core/skills/${encodeURIComponent(skillId)}/approve`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    await loadBootstrap();
    await loadBackgroundTasks();
    setEvolutionBanner('技能已由有权限的用户批准并发布。');
  }, [loadBootstrap, loadBackgroundTasks]);

  const handleSend = useCallback(
    async (overridePrompt?: string, overrideMode?: SovereignMode) => {
      const text = (overridePrompt ?? draft).trim();
      if (!text || isStreaming || backgroundQueueing) return;
      if (backgroundModeEnabled) {
        await handleQueueBackgroundTask(text);
        return;
      }

      const effectiveMode = overrideMode ?? mode;
      if (overrideMode) setMode(overrideMode);
      setDraft('');
      setEvolutionBanner(null);

      const userTempId = `u_${Date.now().toString(36)}`;
      const assistantTempId = `a_${Date.now().toString(36)}`;
      const currentAttachments = [...attachments];
      const currentIterArt = iteratingArtifact;
      setAttachments([]);
      setIteratingArtifact(null);

      setMessages((prev) => [
        ...prev,
        {
          id: userTempId,
          sessionId: activeSessionId || 'pending',
          role: 'user',
          content: text,
          thoughtSummary: '',
          steps: [],
          sources: [],
          artifactIds: [],
          pendingApproval: null,
          researchPlan: null,
          routeMeta: null,
          createdAt: Date.now(),
        },
        {
          id: assistantTempId,
          sessionId: activeSessionId || 'pending',
          role: 'assistant',
          content: '',
          thoughtSummary: '',
          steps: [],
          sources: [],
          artifactIds: [],
          pendingApproval: null,
          researchPlan: null,
          routeMeta: null,
          createdAt: Date.now(),
          isStreaming: true,
        },
      ]);

      await consumeStream(
        '/api/sovereign-ai/chat/stream',
        {
          sessionId: activeSessionId || undefined,
          prompt: text,
          mode: effectiveMode,
          enginePref,
          collaborativePlan: effectiveMode === 'research' && collaborativePlan,
          artifactId: currentIterArt?.id,
          attachments: currentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            base64Data: a.base64Data,
            textContent: a.textContent,
          })),
        },
        assistantTempId,
      );
    },
    [draft, isStreaming, backgroundQueueing, backgroundModeEnabled, handleQueueBackgroundTask, mode, attachments, iteratingArtifact, activeSessionId, enginePref, collaborativePlan, consumeStream],
  );

  const handleResolveApproval = useCallback(
    async (approval: PendingApproval, approved: boolean) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === approval.messageId
            ? {
                ...m,
                isStreaming: true,
                pendingApproval: { ...approval, status: approved ? 'approved' : 'rejected', resolvedAt: Date.now() },
              }
            : m,
        ),
      );
      await consumeStream(
        `/api/sovereign-ai/approvals/${encodeURIComponent(approval.id)}/resolve`,
        { approved },
        approval.messageId,
      );
    },
    [consumeStream],
  );

  const handleLaunchResearchPlan = useCallback(
    async (messageId: string, plan: ResearchPlan) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, researchPlan: { ...plan, executed: true, approved: true } } : m)),
      );
      const assistantTempId = `res_${Date.now().toString(36)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: assistantTempId,
          sessionId: activeSessionId || 'pending',
          role: 'assistant',
          content: '',
          thoughtSummary: '',
          steps: [],
          sources: [],
          artifactIds: [],
          pendingApproval: null,
          researchPlan: null,
          routeMeta: null,
          createdAt: Date.now(),
          isStreaming: true,
        },
      ]);
      await consumeStream(
        '/api/sovereign-ai/research/execute',
        {
          sessionId: activeSessionId,
          messageId,
          topic: plan.topic,
          objective: plan.objective,
          angles: plan.angles,
          enginePref,
        },
        assistantTempId,
      );
    },
    [activeSessionId, enginePref, consumeStream],
  );

  // Attachment upload handler
  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: DraftAttachment[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > 8 * 1024 * 1024) continue;
      if (file.type.startsWith('text/') || /\.(md|txt|json|ts|tsx|js|py|css|html|csv)$/i.test(file.name)) {
        const textContent = await file.text();
        next.push({ id: `${Date.now()}_${file.name}`, name: file.name, mimeType: file.type || 'text/plain', size: file.size, textContent });
      } else {
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.readAsDataURL(file);
        });
        const base64Data = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
        next.push({
          id: `${Date.now()}_${file.name}`,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          base64Data,
          previewUrl: file.type.startsWith('image/') ? dataUrl : undefined,
        });
      }
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
  };

  // Voice memo recording -> Gemini 3.5 Transcribe
  const handleToggleVoiceMemo = async () => {
    if (recordingMemo) {
      mediaRecorderRef.current?.stop();
      setRecordingMemo(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        setTranscribingMemo(true);
        try {
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.readAsDataURL(blob);
          });
          const base64Audio = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          const res = await sovereignJson<{ text: string }>('/api/sovereign-ai/transcribe', {
            method: 'POST',
            body: JSON.stringify({ base64Audio, mimeType: blob.type || 'audio/webm' }),
          });
          if (res.text) {
            setDraft((prev) => (prev ? `${prev} ${res.text}` : res.text));
            textareaRef.current?.focus();
          }
        } catch (err) {
          setEvolutionBanner(err instanceof Error ? `语音转写失败：${err.message}` : '语音转写失败');
        } finally {
          setTranscribingMemo(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingMemo(true);
    } catch {
      setEvolutionBanner('无法访问麦克风，请检查浏览器权限');
    }
  };

  // Real Studio TTS read-aloud (`gemini-3.8-flash-lite-tts`)
  const handleSpeakText = useCallback(async (text: string) => {
    const clean = text.replace(/[#*`>\[\]]/g, '').trim().slice(0, 1000);
    if (!clean) return;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    setSpeakingBusy(true);
    try {
      const res = await fetch(apiUrl('/api/sovereign-ai/tts'), {
        method: 'POST',
        credentials: 'include',
        headers: buildSovereignHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: clean, voice: 'Kore' }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(String((errData as any)?.error || '朗读失败'));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioElRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      setEvolutionBanner(err instanceof Error ? `朗读失败：${err.message}` : '朗读失败');
    } finally {
      setSpeakingBusy(false);
    }
  }, []);

  // Sidebar CRUD callbacks
  const handleDeleteSession = async (id: string) => {
    await sovereignJson(`/api/sovereign-ai/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) handleNewSession();
  };

  const handleTogglePinSession = async (s: SovereignSession) => {
    const res = await sovereignJson<{ session: SovereignSession }>(`/api/sovereign-ai/sessions/${encodeURIComponent(s.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !s.pinned }),
    });
    setSessions((prev) => prev.map((x) => (x.id === s.id ? res.session : x)));
  };

  const handleAddMemory = async (category: MemoryCategory, summary: string) => {
    const res = await sovereignJson<{ memory: SovereignMemory }>('/api/sovereign-ai/memories', {
      method: 'POST',
      body: JSON.stringify({ category, summary }),
    });
    setMemories((prev) => [res.memory, ...prev.filter((m) => m.id !== res.memory.id)]);
  };

  const handleToggleMemory = async (m: SovereignMemory) => {
    const res = await sovereignJson<{ memory: SovereignMemory }>(`/api/sovereign-ai/memories/${encodeURIComponent(m.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !m.enabled }),
    });
    setMemories((prev) => prev.map((x) => (x.id === m.id ? res.memory : x)));
  };

  const handleDeleteMemory = async (id: string) => {
    await sovereignJson(`/api/sovereign-ai/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  const handleApproveSkill = async (id: string) => {
    const res = await sovereignJson<{ skill: SovereignSkill }>(`/api/sovereign-ai/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'active' }),
    });
    setSkills((prev) => prev.map((s) => (s.id === id ? res.skill : s)));
  };

  const handleToggleSkill = async (sk: SovereignSkill) => {
    const nextStatus = sk.status === 'active' ? 'disabled' : 'active';
    const res = await sovereignJson<{ skill: SovereignSkill }>(`/api/sovereign-ai/skills/${encodeURIComponent(sk.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    setSkills((prev) => prev.map((s) => (s.id === sk.id ? res.skill : s)));
  };

  const handleCreateSkill = async (payload: {
    slug: string;
    name: string;
    description: string;
    systemDirective: string;
  }) => {
    const res = await sovereignJson<{ skill: SovereignSkill }>('/api/sovereign-ai/skills', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSkills((prev) => [res.skill, ...prev.filter((s) => s.id !== res.skill.id)]);
  };

  const handleDeleteSkill = async (id: string) => {
    await sovereignJson(`/api/sovereign-ai/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setSkills((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddMcpServer = async (payload: {
    name: string;
    url: string;
    authHeaderName?: string;
    authSecret?: string;
  }) => {
    const res = await sovereignJson<{ server: SovereignMcpServer }>('/api/sovereign-ai/mcp', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMcpServers((prev) => [res.server, ...prev]);
  };

  const handleDiscoverMcp = async (id: string) => {
    const res = await sovereignJson<{ server: SovereignMcpServer }>(
      `/api/sovereign-ai/mcp/${encodeURIComponent(id)}/discover`,
      { method: 'POST' },
    );
    setMcpServers((prev) => prev.map((s) => (s.id === id ? res.server : s)));
  };

  const handleDeleteMcpServer = async (id: string) => {
    await sovereignJson(`/api/sovereign-ai/mcp/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setMcpServers((prev) => prev.filter((s) => s.id !== id));
  };

  const handleCreateLocalArtifactFromCode = (code: string, langTag: string) => {
    const clean = langTag.toLowerCase();
    const kind = clean === 'html' ? 'html' : clean === 'svg' ? 'svg' : clean === 'mermaid' ? 'mermaid' : 'code';
    const localArt: SovereignArtifact = {
      id: `local_${Date.now().toString(36)}`,
      sessionId: activeSessionId || 'local',
      groupId: `lgrp_${Date.now().toString(36)}`,
      version: 1,
      kind,
      title: kind === 'html' ? '网页实时预览' : kind === 'svg' ? 'SVG 图示预览' : `${langTag || '代码'} 片段`,
      language: langTag,
      content: code,
      createdAt: Date.now(),
    };
    setArtifacts((prev) => [localArt, ...prev]);
    setActiveArtifactId(localArt.id);
    setWorkbenchTab('canvas');
    setWorkbenchOpen(true);
  };

  const canvasBg = isDark ? 'bg-[#0E0F12]' : 'bg-[#FFFFFF]';
  const borderCol = isDark ? 'border-white/[0.09]' : 'border-[#E6E4DD]';
  const textMain = isDark ? 'text-[#F3F2EC]' : 'text-[#141413]';
  const textMuted = isDark ? 'text-[#9A9991]' : 'text-[#66655F]';

  return (
    <div
      className={`h-full w-full flex overflow-hidden ${canvasBg} ${textMain}`}
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC', sans-serif" }}
    >
      {/* Left Collapsible Navigation & Self-Evolution Rail */}
      <SovereignSidebar
        isDark={isDark}
        open={sidebarOpen}
        activeTab={sidebarTab}
        onSelectTab={setSidebarTab}
        onCloseMobile={() => {
          if (typeof window !== 'undefined' && window.innerWidth < 768) setSidebarOpen(false);
        }}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        onDeleteSession={handleDeleteSession}
        onTogglePinSession={handleTogglePinSession}
        artifacts={artifacts}
        onOpenArtifact={(art) => {
          setActiveArtifactId(art.id);
          setWorkbenchTab('canvas');
          setWorkbenchOpen(true);
        }}
        memories={memories}
        onAddMemory={handleAddMemory}
        onToggleMemory={handleToggleMemory}
        onDeleteMemory={handleDeleteMemory}
        skills={skills}
        onApproveSkill={handleApproveSkill}
        onToggleSkill={handleToggleSkill}
        onCreateSkill={handleCreateSkill}
        onDeleteSkill={handleDeleteSkill}
        onInsertSkillCommand={(slug) => {
          setDraft((prev) => `/${slug} ${prev.replace(/^\/[a-z0-9_-]+\s*/i, '')}`);
          textareaRef.current?.focus();
        }}
        mcpServers={mcpServers}
        engines={engines}
        onAddMcpServer={handleAddMcpServer}
        onDiscoverMcp={handleDiscoverMcp}
        onDeleteMcpServer={handleDeleteMcpServer}
        backgroundTasks={backgroundTasks}
        backgroundTasksLoading={backgroundTasksLoading}
        onRefreshBackgroundTasks={loadBackgroundTasks}
        onCancelBackgroundTask={handleCancelBackgroundTask}
        onResumeBackgroundTask={handleResumeBackgroundTask}
        onLoadBackgroundTaskLogs={handleLoadBackgroundTaskLogs}
        onDiscoverTools={handleDiscoverTools}
        canApproveDiscoveredSkills={isBoss}
        onApproveDiscoveredSkill={handleApproveDiscoveredSkill}
      />

      {/* Main Column: Minimalist Flagship Conversation */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 relative">
        {/* Clean Single-Row Top Bar */}
        <header className={`h-12 px-3.5 border-b ${borderCol} flex items-center justify-between gap-2 shrink-0`}>
          <div className="flex items-center gap-2 min-w-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
                title="返回首页"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
              title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0 flex items-baseline gap-2">
              <span className="text-[13.5px] font-semibold tracking-[-0.01em] truncate">
                {sessions.find((s) => s.id === activeSessionId)?.title || 'ONE 独一智枢'}
              </span>
              <span className={`hidden sm:inline text-[11.5px] font-mono ${textMuted} truncate`}>
                {MODE_META[mode].label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Engine Selector (Zero Paid Gates: Dual Core / Gemini 4 / User's Own Gateway) */}
            <div
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md border ${borderCol} text-[11.5px]`}
              title="在原生智核与你的自有模型网关之间自由调度"
            >
              <Cpu className="w-3.5 h-3.5 text-[#E04A22]" />
              <select
                value={enginePref}
                onChange={(e) => setEnginePref(e.target.value as EnginePreference)}
                className={`bg-transparent outline-none cursor-pointer ${textMain}`}
              >
                <option value="auto" className={isDark ? 'bg-[#14161B]' : 'bg-white'}>
                  双核自动
                </option>
                <option value="gemini" className={isDark ? 'bg-[#14161B]' : 'bg-white'}>
                  ONE 原生智核
                </option>
                <option value="own_gateway" className={isDark ? 'bg-[#14161B]' : 'bg-white'}>
                  自有模型网关 ({engines.ownModels.length})
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setWorkbenchOpen((v) => !v);
                if (!workbenchOpen) setWorkbenchTab(sessionArtifacts.length > 0 ? 'canvas' : 'trace');
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[12px] font-medium whitespace-nowrap transition-colors ${
                workbenchOpen
                  ? 'border-[#E04A22] text-[#E04A22]'
                  : `${borderCol} ${textMuted} hover:opacity-100`
              }`}
              title="展开或收起右侧画布工作台"
            >
              <PanelRight className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">工作台</span>
              {sessionArtifacts.length > 0 ? (
                <span className="font-mono text-[11px] tabular-nums">{sessionArtifacts.length}</span>
              ) : null}
            </button>

            {isBoss ? (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
                title="管理自有模型与路由器"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            ) : null}

            {onToggleTheme ? (
              <button
                type="button"
                onClick={onToggleTheme}
                className={`p-1.5 rounded-md ${textMuted} hover:opacity-100`}
                title={isDark ? '切换亮色陶瓷模式' : '切换黑曜石深色模式'}
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            ) : null}
          </div>
        </header>

        {/* Subtle Self-Evolution Notice Strip */}
        {evolutionBanner ? (
          <div
            className={`px-4 py-2 border-b ${borderCol} ${
              isDark ? 'bg-[#161921]' : 'bg-[#F8F6F0]'
            } flex items-center justify-between gap-2 text-[12px]`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="w-3.5 h-3.5 text-[#E04A22] shrink-0" />
              <span className="truncate">{evolutionBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setEvolutionBanner(null)}
              className={`${textMuted} hover:opacity-100 shrink-0`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null}

        {/* Conversation Feed or Clean Zero-State Launch */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6">
          {messages.length === 0 ? (
            <div className="min-h-full max-w-[720px] mx-auto flex flex-col justify-center py-10 space-y-8">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-[7px] bg-[#E04A22] text-white flex items-center justify-center text-[15px] font-semibold">
                    一
                  </div>
                  <span className={`text-[12px] font-mono uppercase tracking-[0.14em] ${textMuted}`}>
                    EARTH ONE · SOVEREIGN INTELLIGENCE
                  </span>
                </div>
                <h1
                  className="text-[28px] sm:text-[34px] font-semibold tracking-[-0.025em] leading-[1.2]"
                  style={{ fontFamily: "'Noto Serif SC', Georgia, serif" }}
                >
                  今天想推进什么重要事务？
                </h1>
                <p className={`text-[14.5px] leading-relaxed max-w-[54ch] ${textMuted}`}>
                  自动校准思考深度、实时联网核验信源、沙盒运行代码并在右侧画布即时交付，同时在你的确认边界内持续沉淀长期记忆与个人技能。
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTER_INTENTS.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSend(item.prompt, item.mode)}
                    className={`group text-left p-4 rounded-xl border ${borderCol} ${
                      isDark ? 'bg-[#14161B] hover:border-white/25' : 'bg-[#FAF9F6] hover:border-[#141413]/25'
                    } transition-colors space-y-1.5`}
                  >
                    <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                      {item.icon}
                      <span>{item.title}</span>
                    </div>
                    <p className={`text-[12.5px] leading-relaxed ${textMuted}`}>{item.subtitle}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-[760px] mx-auto py-4 divide-y divide-current/[0.06]">
              {messages.map((msg, idx) => {
                const prevUserMsg =
                  msg.role === 'assistant'
                    ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')
                    : undefined;
                return (
                  <SovereignMessageItem
                    key={msg.id}
                    isDark={isDark}
                    message={msg}
                    artifacts={artifacts}
                    onOpenArtifact={(art) => {
                      setActiveArtifactId(art.id);
                      setWorkbenchTab('canvas');
                      setWorkbenchOpen(true);
                    }}
                    onCreateLocalArtifactFromCode={handleCreateLocalArtifactFromCode}
                    onOpenTrace={() => {
                      setWorkbenchTab('trace');
                      setWorkbenchOpen(true);
                    }}
                    onResolveApproval={handleResolveApproval}
                    onLaunchResearchPlan={handleLaunchResearchPlan}
                    onSpeakText={handleSpeakText}
                    onRegenerate={
                      prevUserMsg && !isStreaming ? () => handleSend(prevUserMsg.content) : undefined
                    }
                    speakingBusy={speakingBusy}
                  />
                );
              })}
              <div ref={messagesEndRef} className="h-4" />
            </div>
          )}
        </div>

        {/* Minimalist Command Composer */}
        <div className={`px-4 sm:px-6 pb-4 pt-2 border-t ${borderCol} ${canvasBg} shrink-0`}>
          <div className="max-w-[760px] mx-auto space-y-2 relative">
            {/* Slash Command Autocomplete (Active Evolved Skills) */}
            {slashMatches.length > 0 ? (
              <div
                className={`absolute bottom-full left-0 right-0 mb-2 rounded-xl border ${borderCol} ${
                  isDark ? 'bg-[#161921]' : 'bg-white'
                }  overflow-hidden z-20`}
              >
                <div className={`px-3 py-1.5 text-[11px] font-mono border-b ${borderCol} ${textMuted}`}>
                  个人自主技能（按 Enter 或点击插入）
                </div>
                {slashMatches.slice(0, 5).map((sk) => (
                  <button
                    key={sk.id}
                    type="button"
                    onClick={() => {
                      setDraft(`/${sk.slug} `);
                      textareaRef.current?.focus();
                    }}
                    className={`w-full text-left px-3 py-2 flex items-baseline justify-between gap-3 ${
                      isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-[#F5F4EF]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-[12.5px] text-[#E04A22] mr-2">/{sk.slug}</span>
                      <span className="text-[13px] font-medium">{sk.name}</span>
                    </div>
                    <span className={`text-[11.5px] truncate max-w-[260px] ${textMuted}`}>{sk.description}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {/* Iterating Artifact or Attachments Preview Strip */}
            {(iteratingArtifact || attachments.length > 0) ? (
              <div className="flex flex-wrap items-center gap-2">
                {iteratingArtifact ? (
                  <div
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E04A22]/40 bg-[#E04A22]/10 text-[12px]`}
                  >
                    <Compass className="w-3.5 h-3.5 text-[#E04A22]" />
                    <span>正在迭代：{iteratingArtifact.title} (v{iteratingArtifact.version})</span>
                    <button type="button" onClick={() => setIteratingArtifact(null)}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null}
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${borderCol} text-[12px]`}
                  >
                    <span className="truncate max-w-[160px]">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Composer Box */}
            <div
              className={`rounded-lg border transition-colors ${
                isDark
                  ? 'bg-[#15171D] border-white/[0.11] focus-within:border-[#E04A22]/60'
                  : 'bg-[#FAF9F6] border-[#DFDDD4] focus-within:border-[#E04A22]/70'
              }`}
            >
              <textarea
                ref={textareaRef}
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={
                  iteratingArtifact
                    ? `描述如何改进「${iteratingArtifact.title}」...`
                    : `${MODE_META[mode].hint}（输入 / 调用个人技能）`
                }
                className="w-full px-4 pt-3 pb-2 bg-transparent outline-none resize-none text-[14.5px] leading-relaxed max-h-[180px]"
              />

              {/* Bottom Control Strip */}
              <div className="px-3 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2">
                {/* Mode Segmented Switcher */}
                <div className="flex items-center gap-1 overflow-x-auto">
                  {(['auto', 'think', 'research', 'sandbox', 'ecosystem'] as SovereignMode[]).map((m) => {
                    const active = mode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={`px-2.5 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-[#E04A22] text-white'
                            : `${textMuted} ${isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'}`
                        }`}
                      >
                        {MODE_META[m].short}
                      </button>
                    );
                  })}
                  {mode === 'research' ? (
                    <label className={`ml-1.5 inline-flex items-center gap-1 text-[11.5px] cursor-pointer whitespace-nowrap ${textMuted}`}>
                      <input
                        type="checkbox"
                        checked={collaborativePlan}
                        onChange={(e) => setCollaborativePlan(e.target.checked)}
                        className="accent-[#E04A22]"
                      />
                      <span>先规划大纲</span>
                    </label>
                  ) : null}
                  <label
                    className={`ml-1.5 inline-flex items-center gap-1 text-[11.5px] cursor-pointer whitespace-nowrap ${backgroundModeEnabled ? 'text-[#E04A22]' : textMuted}`}
                    title="将纯文本目标交给服务器后台持续运行；普通发送方式不变"
                  >
                    <input
                      type="checkbox"
                      checked={backgroundModeEnabled}
                      onChange={(e) => setBackgroundModeEnabled(e.target.checked)}
                      disabled={backgroundQueueing}
                      className="accent-[#E04A22]"
                    />
                    <span>后台持续运行</span>
                  </label>
                </div>

                {/* Action Icons + Send/Stop */}
                <div className="flex items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,application/pdf,.txt,.md,.json,.ts,.tsx,.js,.py,.csv,.html"
                    className="hidden"
                    onChange={(e) => {
                      handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`p-2 rounded-lg ${textMuted} ${isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'}`}
                    title="上传图片、PDF 或代码/文档附件"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleVoiceMemo}
                    disabled={transcribingMemo}
                    className={`p-2 rounded-lg transition-colors ${
                      recordingMemo
                        ? 'bg-[#DC2626] text-white'
                        : `${textMuted} ${isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'}`
                    }`}
                    title={recordingMemo ? '停止录音并转文字' : '语音转写输入'}
                  >
                    {transcribingMemo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setLiveVoiceOpen(true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ${borderCol} text-[12px] font-medium whitespace-nowrap ${
                      isDark ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.04]'
                    }`}
                    title="开启实时全双工语音通话"
                  >
                    <AudioLines className="w-3.5 h-3.5 text-[#E04A22]" />
                    <span className="hidden sm:inline">实时语音</span>
                  </button>

                  {backgroundQueueing ? (
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#E04A22] text-white opacity-70"
                      title="正在提交后台任务"
                    >
                      <Loader2 className="w-4 h-4 animate-spin" />
                    </button>
                  ) : isStreaming ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#141413] dark:bg-[#F3F2EC] text-white dark:text-[#141413]"
                      title="停止生成"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!draft.trim()}
                      onClick={() => handleSend()}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#E04A22] text-white disabled:opacity-35 transition-opacity"
                      title={backgroundModeEnabled ? '提交后台任务 (Enter)' : '发送指令 (Enter)'}
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Expandable Right-Side Real-Time Workbench */}
      <SovereignWorkbench
        isDark={isDark}
        open={workbenchOpen}
        fullscreen={workbenchFullscreen}
        onToggleFullscreen={() => setWorkbenchFullscreen((v) => !v)}
        onClose={() => {
          setWorkbenchOpen(false);
          setWorkbenchFullscreen(false);
        }}
        activeTab={workbenchTab}
        onSelectTab={setWorkbenchTab}
        artifacts={sessionArtifacts}
        activeArtifactId={activeArtifactId}
        onSelectArtifact={setActiveArtifactId}
        onIterateArtifact={(art) => {
          setIteratingArtifact(art);
          textareaRef.current?.focus();
        }}
        onSpeakText={handleSpeakText}
        speakingBusy={speakingBusy}
        steps={latestTraceData.steps}
        sources={latestTraceData.sources}
      />

      {/* Real-Time Full-Duplex Voice Overlay */}
      <SovereignLiveOverlay
        isDark={isDark}
        open={liveVoiceOpen}
        onClose={() => setLiveVoiceOpen(false)}
      />

      {/* Boss Own-Model & Router Management Modal */}
      {isBoss && adminOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
          <div
            className={`w-full max-w-[1040px] h-[86vh] rounded-lg border overflow-hidden flex flex-col ${
              isDark ? 'bg-[#121419] border-white/[0.12]' : 'bg-white border-[#E6E4DD]'
            }`}
          >
            <div className={`px-4 py-3 border-b ${borderCol} flex items-center justify-between`}>
              <span className="text-[14px] font-semibold">ONE 自有模型与路由控制台</span>
              <button type="button" onClick={() => { setAdminOpen(false); loadBootstrap(); }} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto">
              <OneAiAdminConsole isZh embedded onClose={() => { setAdminOpen(false); loadBootstrap(); }} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

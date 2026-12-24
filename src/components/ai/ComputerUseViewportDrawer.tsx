import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crosshair,
  FastForward,
  Laptop,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Unlink,
  UserPlus,
  VolumeX,
  X,
} from 'lucide-react';
import { apiUrl } from '../../apiBase.ts';

export interface DesktopBridgeNodeView {
  userId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  arch: string;
  screenWidth: number;
  screenHeight: number;
  scaleFactor: number;
  frontmostApp?: string;
  frontmostTitle?: string;
  permissions: {
    screenRecording: boolean;
    accessibility: boolean;
  };
  connectedAt: number;
  lastHeartbeatAt: number;
  online: boolean;
}

export interface DesktopScreenshotFrameView {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  frontmostApp?: string;
  frontmostTitle?: string;
  capturedAt: number;
}

export interface PinnedSessionView {
  id: string;
  userId: string;
  appKey: string;
  displayName: string;
  channel: 'macos_local' | 'cloud_browser' | 'embedded_browser';
  targetHandle: string;
  windowTitle: string;
  currentUrl?: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  lastAction?: string;
}

export interface ContactAliasView {
  id: string;
  userId: string;
  alias: string;
  platform: 'wechat' | 'sms' | 'email' | 'other';
  targetName: string;
  source?: 'auto_learned' | 'manual';
  confidence?: number;
  notes?: string;
  updatedAt: number;
}

export interface VisionStepTraceView {
  stepIndex: number;
  phase: 'perceive' | 'decide' | 'confirm' | 'act' | 'verify';
  summary: string;
  thought?: string;
  clickPoint?: { x: number; y: number; width: number; height: number };
  screenshotBase64?: string;
  screenshotMimeType?: 'image/jpeg' | 'image/png';
  durationMs: number;
  verified: boolean;
  timestamp: number;
}

export interface WeChatCandidateView {
  name: string;
  reason: string;
  x?: number;
  y?: number;
  source: 'pinned_chat' | 'recent_chat' | 'search_result' | 'memory_hint';
}

export interface PendingContactPickView {
  rawContact: string;
  message: string;
  prompt: string;
  screenshotBase64?: string;
  screenshotMimeType?: 'image/jpeg' | 'image/png';
  candidates: WeChatCandidateView[];
}

export interface VisionRunView {
  runId: string;
  userId: string;
  goal: string;
  channel: 'macos_local' | 'cloud_browser';
  pinnedAppKey?: string;
  pinnedSession?: PinnedSessionView | null;
  status:
    | 'perceiving'
    | 'deciding'
    | 'acting'
    | 'verifying'
    | 'waiting_confirm'
    | 'waiting_contact_pick'
    | 'completed'
    | 'stopped'
    | 'failed';
  stepCount: number;
  maxSteps: number;
  pendingConfirm?: {
    stepIndex: number;
    prompt: string;
    screenshotBase64?: string;
    screenshotMimeType?: 'image/jpeg' | 'image/png';
    decision?: {
      action?: string;
      targetDescription?: string;
      riskReason?: string;
    };
  } | null;
  pendingContactPick?: PendingContactPickView | null;
  steps: VisionStepTraceView[];
  finalSummary?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

interface PairingInfo {
  token: string;
  expiresAt: number;
  wsUrl: string;
  scriptUrl: string;
  oneLineCommand: string;
}

interface ComputerUseViewportDrawerProps {
  open: boolean;
  onClose: () => void;
  theme?: 'light' | 'dark';
  initialUrl?: string;
  initialGoal?: string;
  initialRunId?: string | null;
}

const PHASE_STEPS: Array<{ key: VisionRunView['status']; num: string; label: string }> = [
  { key: 'perceiving', num: '01', label: '看屏感知' },
  { key: 'deciding', num: '02', label: '视觉推理' },
  { key: 'acting', num: '03', label: '键鼠执行' },
  { key: 'verifying', num: '04', label: '截图核验' },
];

const STATUS_LABELS: Record<VisionRunView['status'], string> = {
  perceiving: '看屏中',
  deciding: '精准规划中',
  acting: '执行动作中',
  verifying: '视觉核验中',
  waiting_confirm: '等待高危确认',
  waiting_contact_pick: '请点选一次联系人',
  completed: '已完成',
  stopped: '已急停接管',
  failed: '执行中断',
};

const QUICK_ALIAS_PRESETS = ['老婆', '老公', '妈妈', '爸爸', '老板'];

/**
 * 贾维斯电脑接管控制台
 * 双轨（macOS 本机全控 + 云端固定窗口浏览器）、单实例窗口锁死、称呼通讯录映射与高自主安全护栏。
 */
export const ComputerUseViewportDrawer: React.FC<ComputerUseViewportDrawerProps> = ({
  open,
  onClose,
  theme = 'light',
  initialUrl = '',
  initialGoal = '',
  initialRunId = null,
}) => {
  const isDark = theme === 'dark';

  const [macNode, setMacNode] = useState<DesktopBridgeNodeView | null>(null);
  const [latestFrame, setLatestFrame] = useState<DesktopScreenshotFrameView | null>(null);
  const [pinnedSessions, setPinnedSessions] = useState<PinnedSessionView[]>([]);
  const [aliases, setAliases] = useState<ContactAliasView[]>([]);
  const [recentRuns, setRecentRuns] = useState<VisionRunView[]>([]);
  const [activeRun, setActiveRun] = useState<VisionRunView | null>(null);

  const [channel, setChannel] = useState<'auto' | 'macos_local' | 'cloud_browser'>('auto');
  const [goalInput, setGoalInput] = useState(initialGoal);
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [showUrlField, setShowUrlField] = useState(Boolean(initialUrl));
  const [activeTab, setActiveTab] = useState<'trace' | 'aliases' | 'mac'>('trace');

  const [submitting, setSubmitting] = useState(false);
  const [refreshingFrame, setRefreshingFrame] = useState(false);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Contact alias optional manual form & one-tap ambiguity picker state
  const [showManualAliasForm, setShowManualAliasForm] = useState(false);
  const [aliasInput, setAliasInput] = useState('');
  const [targetNameInput, setTargetNameInput] = useState('');
  const [savingAlias, setSavingAlias] = useState(false);
  const [customPickName, setCustomPickName] = useState('');
  const [pickingContact, setPickingContact] = useState(false);

  // macOS pairing state
  const [pairingInfo, setPairingInfo] = useState<PairingInfo | null>(null);
  const [generatingPairing, setGeneratingPairing] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const bgCls = isDark ? 'bg-[#0B0B0C] text-[#F4F4F0]' : 'bg-[#FFFFFF] text-[#111111]';
  const surfaceCls = isDark ? 'bg-[#131316]' : 'bg-[#F7F7F5]';
  const borderCls = isDark ? 'border-[#242429]' : 'border-[#E4E4E0]';
  const divideCls = isDark ? 'divide-[#242429]' : 'divide-[#E4E4E0]';
  const mutedCls = isDark ? 'text-[#8C8C92]' : 'text-[#666663]';

  const fetchStatus = useCallback(
    async (preferRunId?: string | null) => {
      try {
        const res = await fetch(apiUrl('/api/desktop-control/status'), { credentials: 'include' });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) return;
        setMacNode(data.macNode || null);
        if (data.latestFrame) setLatestFrame(data.latestFrame);
        setPinnedSessions(Array.isArray(data.pinnedSessions) ? data.pinnedSessions : []);
        setAliases(Array.isArray(data.aliases) ? data.aliases : []);
        const runsList: VisionRunView[] = Array.isArray(data.runs) ? data.runs : [];
        setRecentRuns(runsList);
        if (preferRunId) {
          const found = runsList.find((r) => r.runId === preferRunId);
          if (found) {
            setActiveRun(found);
          } else {
            const singleRes = await fetch(
              apiUrl(`/api/desktop-control/runs/${encodeURIComponent(preferRunId)}`),
              { credentials: 'include' },
            );
            const singleData = await singleRes.json().catch(() => null);
            if (singleRes.ok && singleData?.ok && singleData.run) {
              setActiveRun(singleData.run);
            }
          }
        } else {
          setActiveRun((prev) => {
            if (!prev) return runsList[0] || null;
            const refreshed = runsList.find((r) => r.runId === prev.runId);
            return refreshed || prev;
          });
        }
      } catch {
        // Silent background refresh
      }
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    void fetchStatus(initialRunId);
  }, [open, initialRunId, fetchStatus]);

  useEffect(() => {
    if (initialGoal) setGoalInput(initialGoal);
  }, [initialGoal]);

  useEffect(() => {
    if (initialUrl) {
      setUrlInput(initialUrl);
      setShowUrlField(true);
    }
  }, [initialUrl]);

  // Poll Mac connection status lightly while on the Mac setup tab and waiting for pairing
  useEffect(() => {
    if (!open || activeTab !== 'mac' || macNode?.online) {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }
    pollTimerRef.current = setInterval(() => {
      void fetchStatus();
    }, 3500);
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [open, activeTab, macNode?.online, fetchStatus]);

  // Live SSE stream subscription while a run is active
  useEffect(() => {
    if (!open || !activeRun?.runId) return;
    if (['completed', 'failed', 'stopped'].includes(activeRun.status)) return;
    const es = new EventSource(
      apiUrl(`/api/desktop-control/runs/${encodeURIComponent(activeRun.runId)}/stream`),
      { withCredentials: true },
    );
    es.onmessage = (ev) => {
      try {
        const next = JSON.parse(ev.data) as VisionRunView;
        setActiveRun(next);
        setRecentRuns((prev) => [next, ...prev.filter((r) => r.runId !== next.runId)].slice(0, 16));
        if (['completed', 'failed', 'stopped'].includes(next.status)) {
          void fetchStatus(next.runId);
        }
      } catch {
        // ignore malformed frame
      }
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [open, activeRun?.runId, activeRun?.status, fetchStatus]);

  const startCommand = useCallback(
    async (goalText: string, overrideUrl?: string) => {
      const cleanGoal = goalText.trim();
      if (!cleanGoal || submitting) return;
      setErrorMsg(null);
      setNoticeMsg(null);
      setSubmitting(true);
      setActiveTab('trace');
      try {
        const rawUrl = (overrideUrl ?? urlInput).trim();
        const normalizedUrl = rawUrl
          ? /^https?:\/\//i.test(rawUrl)
            ? rawUrl
            : `https://${rawUrl}`
          : undefined;
        const res = await fetch(apiUrl('/api/desktop-control/runs/start'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'include',
          body: JSON.stringify({
            goal: cleanGoal,
            channel,
            url: normalizedUrl,
            maxSteps: 12,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || !data.run) {
          setErrorMsg(data?.error || '未能启动电脑操控，请确认已登录');
        } else {
          const started = data.run as VisionRunView;
          setActiveRun(started);
          setRecentRuns((prev) => [started, ...prev.filter((r) => r.runId !== started.runId)].slice(0, 16));
          setGoalInput('');
          void fetchStatus(started.runId);
        }
      } catch {
        setErrorMsg('网络异常，未能连接操控服务');
      } finally {
        setSubmitting(false);
      }
    },
    [channel, fetchStatus, submitting, urlInput],
  );

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startCommand(goalInput);
  };

  const handleEmergencyStop = async () => {
    if (stoppingAll) return;
    setStoppingAll(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/desktop-control/emergency-stop'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setNoticeMsg('已急停所有自动键鼠动作，控制权已交回给你。');
        void fetchStatus(activeRun?.runId);
      }
    } catch {
      setErrorMsg('急停请求发送失败，请重试');
    } finally {
      setStoppingAll(false);
    }
  };

  const handleConfirmPending = async (approved: boolean) => {
    if (!activeRun) return;
    try {
      const res = await fetch(
        apiUrl(`/api/desktop-control/runs/${encodeURIComponent(activeRun.runId)}/confirm`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'include',
          body: JSON.stringify({ approved }),
        },
      );
      const data = await res.json().catch(() => null);
      if (data?.ok && data.run) {
        setActiveRun(data.run);
      }
    } catch {
      setErrorMsg('确认指令发送失败');
    }
  };

  const handlePickContact = async (choice: { name: string; x?: number; y?: number; cancel?: boolean }) => {
    if (!activeRun || pickingContact) return;
    setPickingContact(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        apiUrl(`/api/desktop-control/runs/${encodeURIComponent(activeRun.runId)}/pick-contact`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          credentials: 'include',
          body: JSON.stringify(choice),
        },
      );
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.run) {
        setActiveRun(data.run);
        setCustomPickName('');
      } else {
        setErrorMsg(data?.error || '选择联系人失败');
      }
    } catch {
      setErrorMsg('提交联系人选择失败');
    } finally {
      setPickingContact(false);
    }
  };

  const handleRefreshScreenshot = async () => {
    if (!macNode?.online || refreshingFrame) return;
    setRefreshingFrame(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/desktop-control/screenshot'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.screenshot) {
        setLatestFrame(data.screenshot);
      } else {
        setErrorMsg(data?.error || '未能获取 Mac 实时画面，请检查屏幕录制权限');
      }
    } catch {
      setErrorMsg('刷新画面失败');
    } finally {
      setRefreshingFrame(false);
    }
  };

  const handleFocusPinned = async (appKey: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/desktop-control/pinned/focus'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({ appKey }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        if (data.screenshot) setLatestFrame(data.screenshot);
        setNoticeMsg(`已切回锁定的 ${data.session?.displayName || appKey} 原窗口`);
      } else {
        setErrorMsg(data?.error || '切换锁定窗口失败');
      }
    } catch {
      setErrorMsg('切换锁定窗口失败');
    }
  };

  const handleUnpinSession = async (appKey: string) => {
    try {
      const res = await fetch(apiUrl(`/api/desktop-control/pinned/${encodeURIComponent(appKey)}`), {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && Array.isArray(data.pinnedSessions)) {
        setPinnedSessions(data.pinnedSessions);
      }
    } catch {
      setErrorMsg('释放窗口锁定失败');
    }
  };

  const handleSaveAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAlias = aliasInput.trim();
    const cleanTarget = targetNameInput.trim();
    if (!cleanAlias || !cleanTarget || savingAlias) return;
    setSavingAlias(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/desktop-control/aliases'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({
          alias: cleanAlias,
          targetName: cleanTarget,
          platform: 'wechat',
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && Array.isArray(data.aliases)) {
        setAliases(data.aliases);
        setAliasInput('');
        setTargetNameInput('');
        setNoticeMsg(`已保存称呼映射：${cleanAlias} → ${cleanTarget}`);
      } else {
        setErrorMsg(data?.error || '保存称呼映射失败');
      }
    } catch {
      setErrorMsg('保存称呼映射失败');
    } finally {
      setSavingAlias(false);
    }
  };

  const handleDeleteAlias = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/desktop-control/aliases/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && Array.isArray(data.aliases)) {
        setAliases(data.aliases);
      }
    } catch {
      setErrorMsg('删除称呼映射失败');
    }
  };

  const handleGeneratePairing = async () => {
    if (generatingPairing) return;
    setGeneratingPairing(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/desktop-control/pairing-token'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data.oneLineCommand) {
        setPairingInfo(data as PairingInfo);
        setCopiedCmd(false);
      } else {
        setErrorMsg(data?.error || '生成配对命令失败，请先登录');
      }
    } catch {
      setErrorMsg('生成配对命令失败');
    } finally {
      setGeneratingPairing(false);
    }
  };

  const handleCopyCommand = async () => {
    if (!pairingInfo?.oneLineCommand) return;
    try {
      await navigator.clipboard.writeText(pairingInfo.oneLineCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      setErrorMsg('复制失败，请手动全选终端命令');
    }
  };

  const handleDisconnectMac = async () => {
    try {
      const res = await fetch(apiUrl('/api/desktop-control/disconnect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      if (res.ok) {
        setMacNode(null);
        setNoticeMsg('已断开本机 Mac 连接');
      }
    } catch {
      setErrorMsg('断开连接失败');
    }
  };

  const isRunning = Boolean(
    activeRun && !['completed', 'failed', 'stopped'].includes(activeRun.status),
  );

  const youtubePinned = useMemo(
    () => pinnedSessions.find((s) => s.appKey === 'youtube') || null,
    [pinnedSessions],
  );

  const viewportFrame = useMemo(() => {
    if (activeRun?.pendingContactPick?.screenshotBase64) {
      return {
        base64: activeRun.pendingContactPick.screenshotBase64,
        mime: activeRun.pendingContactPick.screenshotMimeType || 'image/jpeg',
        clickPoint: undefined,
        caption: '微信联系人点选画面',
      };
    }
    if (activeRun?.pendingConfirm?.screenshotBase64) {
      return {
        base64: activeRun.pendingConfirm.screenshotBase64,
        mime: activeRun.pendingConfirm.screenshotMimeType || 'image/jpeg',
        clickPoint: undefined,
        caption: '高危动作待确认画面',
      };
    }
    const latestStepWithShot = activeRun?.steps
      ? [...activeRun.steps].reverse().find((s) => s.screenshotBase64)
      : undefined;
    if (latestStepWithShot?.screenshotBase64) {
      return {
        base64: latestStepWithShot.screenshotBase64,
        mime: latestStepWithShot.screenshotMimeType || 'image/jpeg',
        clickPoint: latestStepWithShot.clickPoint,
        caption: latestStepWithShot.summary,
      };
    }
    if (latestFrame?.imageBase64) {
      return {
        base64: latestFrame.imageBase64,
        mime: latestFrame.mimeType || 'image/jpeg',
        clickPoint: undefined,
        caption: latestFrame.frontmostApp
          ? `本机实时画面 · ${latestFrame.frontmostApp}`
          : '本机实时画面',
      };
    }
    return null;
  }, [activeRun, latestFrame]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45"
      role="dialog"
      aria-modal="true"
      aria-label="贾维斯电脑接管控制台"
    >
      <div className="flex-1" onClick={onClose} />
      <aside
        className={`flex h-full w-full max-w-[540px] flex-col border-l ${borderCls} ${bgCls}`}
      >
        {/* Top Control Header */}
        <header className={`flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4 ${borderCls}`}>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 shrink-0 text-[#FF4F00]" strokeWidth={1.75} />
              <h2 className="text-[14.5px] font-semibold truncate">贾维斯电脑接管控制台</h2>
            </div>
            <p className={`text-[11.5px] truncate ${mutedCls}`}>
              {macNode?.online
                ? `Mac 已连接 · ${macNode.deviceName}${macNode.frontmostApp ? ` · ${macNode.frontmostApp}` : ''}`
                : '未连接本机 Mac · 云端自主浏览器就绪'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleEmergencyStop()}
              disabled={stoppingAll}
              className="inline-flex h-8 items-center gap-1.5 bg-[#FF4F00] px-2.5 text-[12px] font-semibold text-white cursor-pointer whitespace-nowrap disabled:opacity-50"
              title="立刻中止全部自动键鼠与页面操作"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>急停接管</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭控制台"
              className={`flex h-8 w-8 items-center justify-center cursor-pointer ${mutedCls}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Channel Switcher + Quick Command Bar */}
        <div className={`shrink-0 border-b px-4 py-3 space-y-2.5 ${borderCls} ${surfaceCls}`}>
          <div className="flex items-center justify-between gap-2">
            <div className={`inline-flex border ${borderCls} ${bgCls}`}>
              {(
                [
                  { id: 'auto', label: '智能双轨' },
                  { id: 'macos_local', label: 'Mac 本机' },
                  { id: 'cloud_browser', label: '云端浏览' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChannel(opt.id)}
                  className={`h-7 px-2.5 text-[11.5px] font-medium whitespace-nowrap cursor-pointer ${
                    channel === opt.id ? 'bg-[#111111] text-white dark:bg-[#F4F4F0] dark:text-[#0B0B0C]' : mutedCls
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {macNode?.online ? (
                <button
                  type="button"
                  onClick={() => void handleRefreshScreenshot()}
                  disabled={refreshingFrame}
                  className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingFrame ? 'animate-spin' : ''}`} />
                  <span>刷新画面</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('mac')}
                  className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] font-medium text-[#FF4F00] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                >
                  <Laptop className="h-3 w-3" />
                  <span>配对 Mac</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void startCommand('打开 YouTube')}
                disabled={submitting}
                className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
              >
                <Play className="h-3 w-3" />
                <span>YouTube</span>
              </button>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                placeholder="下达电脑指令（如：打开微信给老婆发消息说到家了 / 在YouTube搜周杰伦）"
                className={`min-w-0 flex-1 h-9 border px-3 text-[12.5px] outline-none ${borderCls} ${bgCls}`}
              />
              <button
                type="submit"
                disabled={!goalInput.trim() || submitting}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 bg-[#111111] px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-45 cursor-pointer whitespace-nowrap dark:bg-[#F4F4F0] dark:text-[#0B0B0C]"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                <span>执行</span>
              </button>
            </div>

            {showUrlField ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="可选目标网址（如 https://www.youtube.com）"
                  className={`min-w-0 flex-1 h-8 border px-2.5 text-[12px] outline-none ${borderCls} ${bgCls}`}
                />
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    setShowUrlField(false);
                  }}
                  className={`text-[11.5px] px-2 cursor-pointer whitespace-nowrap ${mutedCls}`}
                >
                  隐藏网址
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between text-[11.5px]">
                <span className={mutedCls}>
                  高自主模式：常规操作与微信发送自动执行，仅永久删除和支付转账前弹窗确认
                </span>
                <button
                  type="button"
                  onClick={() => setShowUrlField(true)}
                  className={`shrink-0 ml-2 underline underline-offset-2 cursor-pointer whitespace-nowrap ${mutedCls}`}
                >
                  指定网址
                </button>
              </div>
            )}
          </form>

          {errorMsg && <p className="text-[12px] text-[#FF4F00]">{errorMsg}</p>}
          {noticeMsg && !errorMsg && <p className="text-[12px] text-[#15803D] dark:text-[#4ADE80]">{noticeMsg}</p>}
        </div>

        {/* Pinned Single-Instance Window Lock Strip */}
        {pinnedSessions.length > 0 && (
          <div className={`shrink-0 border-b px-4 py-2.5 space-y-2 ${borderCls}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                <Lock className="h-3 w-3 text-[#FF4F00]" />
                <span>单实例固定锁定窗口（后续指令全部在原窗内执行，说“新开”才开新窗）</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {pinnedSessions.map((sess) => (
                <div
                  key={sess.id}
                  className={`inline-flex items-center border text-[11.5px] ${borderCls} ${surfaceCls}`}
                >
                  <button
                    type="button"
                    onClick={() => void handleFocusPinned(sess.appKey)}
                    className="inline-flex items-center gap-1.5 px-2.5 h-7 cursor-pointer whitespace-nowrap"
                    title={`切回锁定的 ${sess.displayName} 原窗口`}
                  >
                    <span className="font-medium">{sess.displayName}</span>
                    <span className={mutedCls}>
                      · {sess.channel === 'macos_local' ? 'Mac 原窗' : '云端原窗'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUnpinSession(sess.appKey)}
                    aria-label={`释放 ${sess.displayName} 窗口锁定`}
                    title="释放窗口锁定"
                    className={`flex h-7 w-7 items-center justify-center border-l cursor-pointer ${borderCls} ${mutedCls} hover:text-[#FF4F00]`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>

            {/* Direct In-Window YouTube Playback Strip when YouTube is Pinned */}
            {youtubePinned && (
              <div className={`flex items-center justify-between gap-2 border-t pt-2 ${borderCls}`}>
                <span className={`text-[11.5px] truncate ${mutedCls}`}>
                  YouTube 原窗直控
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void startCommand('暂停或继续播放 YouTube 当前视频')}
                    disabled={submitting}
                    className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                  >
                    <Play className="h-3 w-3" />
                    <span>播/停</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startCommand('YouTube 快进 15 秒')}
                    disabled={submitting}
                    className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                  >
                    <FastForward className="h-3 w-3" />
                    <span>+15s</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startCommand('YouTube 静音')}
                    disabled={submitting}
                    className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                  >
                    <VolumeX className="h-3 w-3" />
                    <span>静音</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startCommand('YouTube 全屏播放')}
                    disabled={submitting}
                    className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>全屏</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Main Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Focal Anchor: Live 16:10 Screen Viewport */}
          <div className={`border-b p-4 space-y-3 ${borderCls}`}>
            {activeRun && (
              <div className={`grid grid-cols-4 border ${borderCls} divide-x ${divideCls}`}>
                {PHASE_STEPS.map((p) => {
                  const active = activeRun.status === p.key;
                  return (
                    <div
                      key={p.key}
                      className={`px-1.5 py-1.5 text-center font-mono text-[11px] whitespace-nowrap ${
                        active ? 'bg-[#FF4F00] text-white font-semibold' : mutedCls
                      }`}
                    >
                      {p.num} {p.label}
                    </div>
                  );
                })}
              </div>
            )}

            <div className={`relative aspect-[16/10] w-full overflow-hidden border ${borderCls} bg-[#0F1013]`}>
              {viewportFrame ? (
                <>
                  <img
                    src={`data:${viewportFrame.mime};base64,${viewportFrame.base64}`}
                    alt={viewportFrame.caption}
                    className="h-full w-full object-contain block"
                  />
                  {viewportFrame.clickPoint &&
                    viewportFrame.clickPoint.width > 0 &&
                    viewportFrame.clickPoint.height > 0 && (
                      <div
                        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                        style={{
                          left: `${Math.min(100, Math.max(0, (viewportFrame.clickPoint.x / viewportFrame.clickPoint.width) * 100))}%`,
                          top: `${Math.min(100, Math.max(0, (viewportFrame.clickPoint.y / viewportFrame.clickPoint.height) * 100))}%`,
                        }}
                      >
                        <div className="flex h-7 w-7 items-center justify-center border-2 border-[#FF4F00] bg-[#FF4F00]/20 text-[#FF4F00]">
                          <Crosshair className="h-4 w-4" />
                        </div>
                      </div>
                    )}
                </>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center text-[#9A9AA0] space-y-2">
                  <Monitor className="h-7 w-7 opacity-60" strokeWidth={1.4} />
                  <p className="text-[13px] font-medium text-[#E4E4E0]">
                    {macNode?.online ? '点击「刷新画面」或直接下达指令' : '视觉看屏操控已就绪'}
                  </p>
                  <p className="text-[11.5px] leading-relaxed max-w-[340px]">
                    连接本机 Mac 后可实时看屏并接管微信、YouTube 与全部桌面软件；未连接时可直接用云端固定窗口执行网页任务。
                  </p>
                </div>
              )}

              {/* One-Tap Visual Contact Picker Overlay (Only when genuinely ambiguous; remembers forever) */}
              {activeRun?.status === 'waiting_contact_pick' && activeRun.pendingContactPick && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/78 p-3 overflow-y-auto">
                  <div className={`w-full max-w-[420px] border-2 border-[#FF4F00] p-3.5 space-y-2.5 ${bgCls}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#FF4F00]">
                        点选一次「{activeRun.pendingContactPick.rawContact}」，以后永久自动发
                      </span>
                      <button
                        type="button"
                        onClick={() => void handlePickContact({ name: '', cancel: true })}
                        className={`text-[11.5px] cursor-pointer whitespace-nowrap ${mutedCls} hover:text-[#FF4F00]`}
                      >
                        取消
                      </button>
                    </div>
                    <p className={`text-[12px] leading-relaxed ${mutedCls}`}>
                      待发内容：「{activeRun.pendingContactPick.message}」
                    </p>

                    {activeRun.pendingContactPick.candidates.length > 0 && (
                      <div className={`divide-y border ${borderCls} ${divideCls}`}>
                        {activeRun.pendingContactPick.candidates.map((cand, idx) => (
                          <button
                            key={`${cand.name}_${idx}`}
                            type="button"
                            disabled={pickingContact}
                            onClick={() =>
                              void handlePickContact({
                                name: cand.name,
                                x: cand.x,
                                y: cand.y,
                              })
                            }
                            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] cursor-pointer hover:bg-[#FF4F00]/10 disabled:opacity-50`}
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="font-mono text-[11px] tabular-nums text-[#FF4F00]">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="font-semibold truncate">{cand.name}</span>
                            </div>
                            <span className={`text-[11.5px] truncate max-w-[180px] ${mutedCls}`}>
                              {cand.reason}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!customPickName.trim()) return;
                        void handlePickContact({ name: customPickName.trim() });
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={customPickName}
                        onChange={(e) => setCustomPickName(e.target.value)}
                        placeholder="或输入对方在微信里的备注名"
                        className={`min-w-0 flex-1 h-8 border px-2.5 text-[12px] outline-none ${borderCls} ${bgCls}`}
                      />
                      <button
                        type="submit"
                        disabled={!customPickName.trim() || pickingContact}
                        className="inline-flex h-8 shrink-0 items-center bg-[#FF4F00] px-3 text-[12px] font-semibold text-white cursor-pointer whitespace-nowrap disabled:opacity-45"
                      >
                        发送并记住
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {/* High-Risk Confirmation Overlay (Only for Permanent Delete or Payment/Transfer) */}
              {activeRun?.status === 'waiting_confirm' && activeRun.pendingConfirm && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/75 p-4">
                  <div className={`w-full max-w-[380px] border-2 border-[#FF4F00] p-4 space-y-3 ${bgCls}`}>
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-[#FF4F00]">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      <span>高危操作需你在屏幕上确认</span>
                    </div>
                    <p className="text-[12.5px] leading-relaxed">{activeRun.pendingConfirm.prompt}</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmPending(true)}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 bg-[#FF4F00] text-[12.5px] font-semibold text-white cursor-pointer whitespace-nowrap"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>屏幕确认继续</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmPending(false)}
                        className={`h-9 flex-1 border text-[12.5px] font-medium cursor-pointer whitespace-nowrap ${borderCls}`}
                      >
                        拒绝并停止
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Concise Run Telemetry Line */}
            {activeRun && (
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className={`font-mono tabular-nums truncate ${mutedCls}`}>
                  步数 {activeRun.stepCount}/{activeRun.maxSteps} · {STATUS_LABELS[activeRun.status]} ·{' '}
                  {activeRun.channel === 'macos_local' ? 'Mac 本机' : '云端浏览器'}
                </span>
                {isRunning && (
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-[#FF4F00] shrink-0">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>自动执行中</span>
                  </span>
                )}
              </div>
            )}

            {activeRun?.finalSummary && (
              <div className={`border p-3 text-[12.5px] leading-relaxed ${borderCls} ${surfaceCls}`}>
                {activeRun.finalSummary}
              </div>
            )}
            {activeRun?.error && (
              <div className="border border-[#FF4F00] p-3 text-[12.5px] leading-relaxed text-[#FF4F00]">
                {activeRun.error}
              </div>
            )}
          </div>

          {/* 3 Clean Segmented Sub-Tabs */}
          <div className={`grid grid-cols-3 border-b ${borderCls} divide-x ${divideCls}`}>
            {(
              [
                { id: 'trace', label: `执行轨迹 (${activeRun?.steps.length || 0})` },
                { id: 'aliases', label: `已学会联系人 (${aliases.length})` },
                { id: 'mac', label: macNode?.online ? 'Mac 已连接' : '连接 Mac' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-10 text-[12.5px] font-medium cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-b-2 border-b-[#FF4F00] text-[#FF4F00]'
                    : mutedCls
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Execution Trace & Recent Runs */}
          {activeTab === 'trace' && (
            <div className="p-4 space-y-4">
              {activeRun && activeRun.steps.length > 0 ? (
                <div className={`divide-y border-y ${borderCls} ${divideCls}`}>
                  {activeRun.steps.map((step) => (
                    <div key={`${step.stepIndex}_${step.timestamp}`} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="font-semibold text-[#FF4F00]">
                          STEP {String(step.stepIndex).padStart(2, '0')} · {step.phase.toUpperCase()}
                        </span>
                        <span className={mutedCls}>
                          {step.durationMs}ms · {step.verified ? '已核验' : '待确认'}
                        </span>
                      </div>
                      <div className="text-[12.5px] font-medium">{step.summary}</div>
                      {step.thought && (
                        <div className={`text-[11.5px] leading-relaxed ${mutedCls}`}>{step.thought}</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className={`text-[12.5px] leading-relaxed ${mutedCls}`}>
                  暂无执行步骤。你可以直接对贾维斯说「打开微信给老婆发消息说晚上回家吃饭」或「打开 YouTube 搜一首歌」，无需提前绑定备注名。
                </p>
              )}

              {recentRuns.length > 1 && (
                <div className="space-y-2 pt-1">
                  <div className={`font-mono text-[11px] ${mutedCls}`}>最近操控记录</div>
                  <div className={`divide-y border-y ${borderCls} ${divideCls}`}>
                    {recentRuns.slice(0, 6).map((run) => (
                      <button
                        key={run.runId}
                        type="button"
                        onClick={() => setActiveRun(run)}
                        className={`flex w-full items-center justify-between py-2 text-left text-[12px] cursor-pointer ${
                          activeRun?.runId === run.runId ? 'font-semibold text-[#FF4F00]' : ''
                        }`}
                      >
                        <span className="truncate pr-3">{run.goal}</span>
                        <span className={`font-mono text-[11px] shrink-0 ${mutedCls}`}>
                          {STATUS_LABELS[run.status]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Auto-Learned Contacts (Zero-Config First, Manual Optional) */}
          {activeTab === 'aliases' && (
            <div className="p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-[13px] font-medium">贾维斯已自动学会的微信联系人</p>
                  <p className={`text-[12px] leading-relaxed ${mutedCls}`}>
                    无需提前手动绑定——直接说「给老婆发消息」，贾维斯会自动看微信置顶与聊天记录并结合个人记忆找人，学会一次后记在这里，以后直接秒发。
                  </p>
                </div>
              </div>

              {aliases.length > 0 ? (
                <div className={`divide-y border-y ${borderCls} ${divideCls}`}>
                  {aliases.map((item) => (
                    <div key={item.id} className="flex items-center justify-between py-2.5 text-[12.5px]">
                      <div className="min-w-0 pr-2">
                        <span className="font-semibold">{item.alias}</span>
                        <span className={`mx-2 ${mutedCls}`}>→</span>
                        <span>{item.targetName}</span>
                        <span className={`ml-2 text-[11px] ${mutedCls}`}>
                          · {item.source === 'auto_learned' ? '看屏自动学会' : '手动补充'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAlias(item.id)}
                        aria-label={`删除 ${item.alias}`}
                        className={`flex h-7 w-7 items-center justify-center cursor-pointer ${mutedCls} hover:text-[#FF4F00]`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`border p-3.5 text-[12px] leading-relaxed ${borderCls} ${surfaceCls} ${mutedCls}`}>
                  当前还没有记录。直接给贾维斯下达微信指令，它看屏找到人并成功发出后就会自动出现在这里。
                </div>
              )}

              {/* Optional collapsed manual override */}
              <div className="pt-1">
                {!showManualAliasForm ? (
                  <button
                    type="button"
                    onClick={() => setShowManualAliasForm(true)}
                    className={`text-[12px] underline underline-offset-4 cursor-pointer ${mutedCls} hover:text-[#FF4F00]`}
                  >
                    需要提前手动补充联系人？点此展开
                  </button>
                ) : (
                  <form onSubmit={handleSaveAlias} className={`border p-3 space-y-2.5 ${borderCls} ${surfaceCls}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium">手动补充联系人（可选）</span>
                      <button
                        type="button"
                        onClick={() => setShowManualAliasForm(false)}
                        className={`text-[11.5px] cursor-pointer ${mutedCls}`}
                      >
                        收起
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_ALIAS_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAliasInput(preset)}
                          className={`h-6 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={aliasInput}
                        onChange={(e) => setAliasInput(e.target.value)}
                        placeholder="称呼（如：老婆）"
                        className={`h-9 border px-2.5 text-[12.5px] outline-none ${borderCls} ${bgCls}`}
                      />
                      <input
                        type="text"
                        value={targetNameInput}
                        onChange={(e) => setTargetNameInput(e.target.value)}
                        placeholder="微信备注名 / 昵称"
                        className={`h-9 border px-2.5 text-[12.5px] outline-none ${borderCls} ${bgCls}`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!aliasInput.trim() || !targetNameInput.trim() || savingAlias}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 bg-[#111111] text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-45 dark:bg-[#F4F4F0] dark:text-[#0B0B0C]"
                    >
                      {savingAlias ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                      <span>保存联系人</span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* Tab 3: macOS Local Companion Pairing & Permissions */}
          {activeTab === 'mac' && (
            <div className="p-4 space-y-4">
              {macNode?.online ? (
                <div className={`border p-3.5 space-y-3 ${borderCls} ${surfaceCls}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[13px] font-semibold">本机 Mac 已在线接管</p>
                      <p className={`text-[12px] font-mono tabular-nums ${mutedCls}`}>
                        {macNode.deviceName} · {macNode.screenWidth}×{macNode.screenHeight} · {macNode.arch}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectMac()}
                      className={`inline-flex h-8 items-center gap-1 border px-2.5 text-[12px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>断开</span>
                    </button>
                  </div>

                  <div className={`grid grid-cols-2 gap-2 border-t pt-2.5 text-[12px] ${borderCls}`}>
                    <div className="flex items-center justify-between">
                      <span className={mutedCls}>屏幕录制权限</span>
                      <span className={macNode.permissions.screenRecording ? 'text-[#15803D] font-medium' : 'text-[#FF4F00] font-medium'}>
                        {macNode.permissions.screenRecording ? '已就绪' : '待授权'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className={mutedCls}>辅助功能权限</span>
                      <span className={macNode.permissions.accessibility ? 'text-[#15803D] font-medium' : 'text-[#FF4F00] font-medium'}>
                        {macNode.permissions.accessibility ? '已就绪' : '待授权'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <p className="text-[13px] font-medium">一键连接你的 macOS 电脑</p>
                    <p className={`text-[12px] leading-relaxed ${mutedCls}`}>
                      生成 15 分钟一次性加密配对命令，在 Mac 终端粘贴运行即可接管本机微信、浏览器与全部桌面应用。
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleGeneratePairing()}
                    disabled={generatingPairing}
                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 bg-[#FF4F00] text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {generatingPairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                    <span>生成本机 Mac 一键配对命令</span>
                  </button>

                  {pairingInfo && (
                    <div className={`border p-3 space-y-2.5 ${borderCls} ${surfaceCls}`}>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
                          <Terminal className="h-3.5 w-3.5 text-[#FF4F00]" />
                          <span>在 Mac 终端（Terminal）粘贴运行</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCommand()}
                          className={`inline-flex h-7 items-center gap-1 border px-2 text-[11.5px] cursor-pointer whitespace-nowrap ${borderCls} ${bgCls}`}
                        >
                          {copiedCmd ? <Check className="h-3 w-3 text-[#15803D]" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedCmd ? '已复制' : '复制命令'}</span>
                        </button>
                      </div>
                      <pre className={`overflow-x-auto border p-2.5 font-mono text-[11px] leading-relaxed select-all ${borderCls} ${bgCls}`}>
                        {pairingInfo.oneLineCommand}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              <div className={`border p-3.5 space-y-2 text-[12px] ${borderCls}`}>
                <p className="font-medium">macOS 首次授权清单（系统设置 → 隐私与安全性）</p>
                <ol className={`list-decimal pl-4 space-y-1 leading-relaxed ${mutedCls}`}>
                  <li>开启「辅助功能」：勾选你运行命令的终端（Terminal / iTerm2）以允许精确键鼠操控。</li>
                  <li>开启「屏幕录制」：勾选终端以允许贾维斯高清看屏与视觉定位。</li>
                  <li>开启「自动化」：首次操控 Chrome / Safari / 微信时在系统弹窗点「允许」。</li>
                </ol>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

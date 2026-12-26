import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  Loader2,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  confirmAndStreamJarvisTask,
  getStoredBridgeToken,
  probeJarvisDesktop,
  resumeAndStreamJarvisTask,
  runAutonomousDesktopTask,
  runJarvisComputerUseDiagnostics,
  saveBridgeToken,
  steerJarvisTask,
  type JarvisConfirmPrompt,
  type JarvisDesktopStatus,
  type JarvisComputerUseDiagnostics,
  type JarvisSpeedMode,
} from '../../services/jarvis/localDesktopBridge.ts';
import { NexusControlPanel } from './NexusControlPanel.tsx';

interface Props {
  lang: Language;
  onOpenBook?: (bookId: string) => void;
}

interface PairSessionData {
  code: string;
  bridgeToken: string;
  expiresAt: number;
  ttlSeconds: number;
  terminalCommand: string;
  commandFileUrl: string;
}

interface ConsoleRunEntry {
  id: string;
  taskId?: string;
  goal: string;
  running: boolean;
  ok?: boolean;
  steps: string[];
  summary: string;
  confirmRequired?: JarvisConfirmPrompt;
  humanTakeover?: boolean;
  screenshotBase64?: string;
  screenshotMimeType?: string;
  startedAt: number;
}

const QUICK_COMMANDS_ZH = [
  { label: '检查电脑缓存', cmd: '检查电脑缓存情况' },
  { label: '内存与 CPU', cmd: '检查电脑内存占用' },
  { label: '清理后台', cmd: '清理后台闲置软件' },
  { label: '打开照片', cmd: '打开照片' },
  { label: '看看屏幕', cmd: '看看我现在的屏幕在哪个页面' },
  { label: '打开苹果屏幕共享', cmd: '打开苹果屏幕共享' },
  { label: '检查电量', cmd: '检查电脑电量' },
];

const QUICK_COMMANDS_EN = [
  { label: 'Audit Cache', cmd: '检查电脑缓存情况' },
  { label: 'RAM & CPU', cmd: '检查电脑内存占用' },
  { label: 'Clean Background', cmd: '清理后台闲置软件' },
  { label: 'Open Photos', cmd: '打开照片' },
  { label: 'Inspect Screen', cmd: '看看我现在的屏幕在哪个页面' },
  { label: 'Apple Screen Sharing', cmd: '打开苹果屏幕共享' },
  { label: 'Battery', cmd: '检查电脑电量' },
];

function formatCountdown(msRemaining: number): string {
  const sec = Math.max(0, Math.floor(msRemaining / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const MacConsolePage: React.FC<Props> = ({ lang, onOpenBook }) => {
  const isEn = lang === 'en';
  const [status, setStatus] = useState<JarvisDesktopStatus>({ connected: false });
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [autoConnecting, setAutoConnecting] = useState(false);
  const [autoConnectNotice, setAutoConnectNotice] = useState('');
  const [diagnosticRunning, setDiagnosticRunning] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<JarvisComputerUseDiagnostics | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [pairLoading, setPairLoading] = useState(false);
  const [pairError, setPairError] = useState('');
  const [pairSession, setPairSession] = useState<PairSessionData | null>(null);
  const [pairCopied, setPairCopied] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const [goalInput, setGoalInput] = useState('');
  const [speedMode, setSpeedMode] = useState<JarvisSpeedMode>('default');
  const [steerInputs, setSteerInputs] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<ConsoleRunEntry[]>([]);
  const activeAbortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const refreshStatus = useCallback(async () => {
    setCheckingStatus(true);
    try {
      const st = await probeJarvisDesktop();
      setStatus(st);
      if (st.connected) {
        setPairOpen(false);
      }
      return st;
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshStatus();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshStatus]);

  // Countdown tick + snappy 900ms auto-detect polling while pairing drawer is open
  useEffect(() => {
    if (!pairOpen || !pairSession) return;
    const tickId = window.setInterval(() => setNowTs(Date.now()), 1000);
    const pollId = window.setInterval(() => {
      void probeJarvisDesktop().then((st) => {
        setStatus(st);
        if (st.connected) {
          setPairOpen(false);
          setAutoConnectNotice(isEn ? 'Connected to your Mac automatically.' : '已自动连接到您的 Mac。');
        }
      });
    }, 900);
    return () => {
      window.clearInterval(tickId);
      window.clearInterval(pollId);
    };
  }, [isEn, pairOpen, pairSession]);

  const handleRunComputerUseDiagnostics = useCallback(async () => {
    if (diagnosticRunning || !status.connected) return;
    setDiagnosticRunning(true);
    setDiagnosticResult(null);
    try {
      const result = await runJarvisComputerUseDiagnostics();
      setDiagnosticResult(result);
    } finally {
      setDiagnosticRunning(false);
      void refreshStatus();
    }
  }, [diagnosticRunning, refreshStatus, status.connected]);

  const handleOpenPairFlow = useCallback(async () => {
    setPairOpen(true);
    setPairLoading(true);
    setPairError('');
    setPairSession(null);
    setPairCopied(false);
    try {
      const existingToken = getStoredBridgeToken();
      const res = await fetch('/api/jarvis/console/pair-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(existingToken ? { 'X-Jarvis-Bridge-Token': existingToken } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({ bridgeToken: existingToken || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.code && data.bridgeToken && data.terminalCommand && data.commandFileUrl) {
        saveBridgeToken(String(data.bridgeToken));
        setPairSession({
          code: String(data.code),
          bridgeToken: String(data.bridgeToken),
          expiresAt: Number(data.expiresAt || Date.now() + 600_000),
          ttlSeconds: Number(data.ttlSeconds || 600),
          terminalCommand: String(data.terminalCommand),
          commandFileUrl: String(data.commandFileUrl),
        });
        setNowTs(Date.now());
        // Auto-copy encrypted one-line command to clipboard immediately!
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(String(data.terminalCommand))
            .then(() => setPairCopied(true))
            .catch(() => {});
        }
      } else {
        const detail = String(data?.error || data?.message || '').trim().slice(0, 220);
        setPairError(
          isEn
            ? `Pairing could not be started (HTTP ${res.status}). ${detail || 'The server did not return a complete pairing ticket.'} Please refresh your sign-in and try again.`
            : `配对请求失败（HTTP ${res.status}）。${detail || '服务器没有返回完整的配对凭据。'}请确认登录状态后重试。`,
        );
      }
    } catch {
      setPairError(
        isEn
          ? 'Could not reach the pairing service. Check your connection and try again.'
          : '暂时无法连接配对服务，请检查网络后重试。',
      );
    } finally {
      setPairLoading(false);
    }
  }, [isEn]);

  /**
   * One-click Mac reconnect.
   * Dispatch the custom URL scheme synchronously in the original click gesture
   * (before any awaited network request), so Safari does not lose user activation.
   * Then verify the authenticated relay; only fall back to pairing if it stays offline.
   */
  const handleSmartConnect = useCallback(async () => {
    if (autoConnecting) return;
    setAutoConnecting(true);
    setAutoConnectNotice('');

    // Safari can reject custom-protocol launches after an await. Keep this dispatch
    // inside the real click gesture, and use an anchor rather than a hidden iframe.
    try {
      const token = getStoredBridgeToken();
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const uri = `earthone-jarvis://connect?token=${encodeURIComponent(token || '')}&origin=${encodeURIComponent(origin)}`;
      const wakeLink = document.createElement('a');
      wakeLink.href = uri;
      wakeLink.rel = 'noreferrer';
      wakeLink.tabIndex = -1;
      wakeLink.setAttribute('aria-hidden', 'true');
      wakeLink.style.position = 'fixed';
      wakeLink.style.left = '-10000px';
      wakeLink.style.width = '1px';
      wakeLink.style.height = '1px';
      document.body.appendChild(wakeLink);
      wakeLink.click();
      window.setTimeout(() => wakeLink.remove(), 1200);
      setAutoConnectNotice(isEn ? 'Wake request sent · verifying the secure Mac relay…' : '已发送 Mac 唤醒请求，正在确认加密中继…');
    } catch {
      setAutoConnectNotice(isEn ? 'Checking the Mac relay…' : '正在检查 Mac 加密中继…');
    }

    try {
      const firstCheck = await probeJarvisDesktop();
      setStatus(firstCheck);
      if (firstCheck.connected) {
        setPairOpen(false);
        setAutoConnectNotice(
          firstCheck.ocuReady
            ? isEn
              ? 'Mac connected · OCU runtime detected; live control verification is still required.'
              : '已连接本机 Mac · OCU 程序已检测，真实控制能力仍需验收'
            : isEn
              ? 'Mac connected automatically.'
              : '已自动连接本机 Mac',
        );
        return;
      }

      // The daemon may need a few seconds to launch and complete its outbound WSS handshake.
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => window.setTimeout(r, 500));
        const st = await probeJarvisDesktop();
        setStatus(st);
        if (st.connected) {
          setPairOpen(false);
          setAutoConnectNotice(
            st.ocuReady
              ? isEn
                ? 'Mac woken & connected · OCU runtime detected; live control verification is still required.'
                : '已自动唤醒并连接本机 Mac · OCU 程序已检测，真实控制能力仍需验收'
              : isEn
                ? 'Mac woken & connected automatically.'
                : '已自动唤醒并连接本机 Mac',
          );
          return;
        }
      }

      setAutoConnectNotice(isEn ? 'Mac relay did not respond · opening secure pairing…' : 'Mac 中继仍未响应，正在打开安全配对…');
      await handleOpenPairFlow();
    } finally {
      setAutoConnecting(false);
    }
  }, [autoConnecting, handleOpenPairFlow, isEn]);

  const handleConfirmStep = useCallback(
    (runId: string, taskId: string, approved: boolean) => {
      activeAbortRef.current?.abort();
      const ac = new AbortController();
      activeAbortRef.current = ac;
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                running: true,
                confirmRequired: undefined,
                steps: [...r.steps, approved ? (isEn ? 'Approved, continuing…' : '已确认，继续操控…') : (isEn ? 'Cancelling…' : '正在取消…')].slice(-10),
              }
            : r,
        ),
      );
      void confirmAndStreamJarvisTask(
        taskId,
        approved,
        (progressText) => {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? { ...r, steps: r.steps[r.steps.length - 1] === progressText ? r.steps : [...r.steps, progressText].slice(-10) }
                : r,
            ),
          );
        },
        (b64, mime) => {
          setRuns((prev) =>
            prev.map((r) => (r.id === runId ? { ...r, screenshotBase64: b64, screenshotMimeType: mime || 'image/jpeg' } : r)),
          );
        },
        ac.signal,
        {
          speedMode,
          onTaskId: (tid) => {
            setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, taskId: tid } : r)));
          },
        },
      ).then((res) => {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  running: false,
                  ok: res.ok,
                  taskId: res.taskId || r.taskId,
                  humanTakeover: res.humanTakeover,
                  confirmRequired: res.confirmRequired,
                  summary: res.summary,
                }
              : r,
          ),
        );
      });
    },
    [isEn],
  );

  const handleCopyCommand = useCallback(() => {
    if (!pairSession?.terminalCommand) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pairSession.terminalCommand).then(() => {
        setPairCopied(true);
        window.setTimeout(() => setPairCopied(false), 2600);
      });
    }
  }, [pairSession]);

  const handleSteerTask = useCallback(
    async (runId: string, taskId: string) => {
      const text = (steerInputs[runId] || '').trim();
      if (!text) return;
      setSteerInputs((prev) => ({ ...prev, [runId]: '' }));
      const res = await steerJarvisTask(taskId, text);
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                steps: [
                  ...r.steps,
                  res.ok
                    ? (isEn ? `Steered: ${text}` : `中途改口：${text}`)
                    : (res.error || (isEn ? 'Failed to steer task' : '中途指示发送失败')),
                ].slice(-12),
              }
            : r,
        ),
      );
    },
    [isEn, steerInputs],
  );

  const handleResumeTask = useCallback(
    (runId: string, taskId: string) => {
      activeAbortRef.current?.abort();
      const ac = new AbortController();
      activeAbortRef.current = ac;
      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                running: true,
                humanTakeover: false,
                steps: [...r.steps, isEn ? 'Resuming from checkpoint…' : '正在从断点恢复操控…'].slice(-12),
              }
            : r,
        ),
      );
      void resumeAndStreamJarvisTask(
        taskId,
        (progressText) => {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? { ...r, steps: r.steps[r.steps.length - 1] === progressText ? r.steps : [...r.steps, progressText].slice(-12) }
                : r,
            ),
          );
        },
        (b64, mime) => {
          setRuns((prev) =>
            prev.map((r) => (r.id === runId ? { ...r, screenshotBase64: b64, screenshotMimeType: mime || 'image/jpeg' } : r)),
          );
        },
        ac.signal,
      ).then((res) => {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  running: false,
                  ok: res.ok,
                  taskId: res.taskId || r.taskId,
                  humanTakeover: res.humanTakeover,
                  confirmRequired: res.confirmRequired,
                  summary: res.summary,
                }
              : r,
          ),
        );
      });
    },
    [isEn],
  );

  const executeGoal = useCallback(
    (rawGoal: string) => {
      const trimmed = rawGoal.trim();
      if (!trimmed) return;
      activeAbortRef.current?.abort();
      const ac = new AbortController();
      activeAbortRef.current = ac;

      const runId = `run_${Date.now().toString(36)}`;
      setGoalInput('');
      setRuns((prev) => [
        {
          id: runId,
          goal: trimmed,
          running: true,
          steps: [isEn ? 'Dispatching to Mac engine…' : '正在下发至 Mac 原生引擎…'],
          summary: '',
          startedAt: Date.now(),
        },
        ...prev.slice(0, 14),
      ]);

      void runAutonomousDesktopTask(
        trimmed,
        (progressText) => {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? {
                    ...r,
                    steps:
                      r.steps[r.steps.length - 1] === progressText
                        ? r.steps
                        : [...r.steps, progressText].slice(-10),
                  }
                : r,
            ),
          );
        },
        (b64Jpeg, mime) => {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === runId ? { ...r, screenshotBase64: b64Jpeg, screenshotMimeType: mime || 'image/jpeg' } : r,
            ),
          );
        },
        ac.signal,
      ).then((res) => {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  running: false,
                  ok: res.ok,
                  taskId: res.taskId || r.taskId,
                  confirmRequired: res.confirmRequired,
                  summary: res.summary,
                }
              : r,
          ),
        );
        if (res.desktopOffline) {
          setStatus({ connected: false });
        }
        if (res.importedBookId && onOpenBook) {
          onOpenBook(res.importedBookId);
        }
      });
    },
    [isEn, onOpenBook, speedMode],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeGoal(goalInput);
  };

  const remainingMs = pairSession ? Math.max(0, pairSession.expiresAt - nowTs) : 0;
  const isExpired = Boolean(pairSession && remainingMs <= 0);
  const anyRunning = runs.some((r) => r.running);
  const quickList = isEn ? QUICK_COMMANDS_EN : QUICK_COMMANDS_ZH;
  const supportsComputerUse = Boolean(status.capabilities?.includes('computer_use'));

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col px-4 sm:px-8 pt-6 sm:pt-10 pb-24">
      {/* Header & Connection Status */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--hairline)] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="atelier-serif-zh text-[22px] sm:text-[26px] font-normal tracking-[0.03em] text-[var(--ink-primary)]">
              {isEn ? 'Mac Console' : '控机台'}
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] tracking-[0.02em] ${
                status.connected
                  ? 'border-emerald-600/30 bg-emerald-50/70 text-emerald-800'
                  : 'border-[var(--hairline-strong)] bg-[#FAF9F5] text-[var(--ink-stone)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status.connected ? 'bg-emerald-600' : 'bg-[var(--ink-archive)]'
                }`}
              />
              {checkingStatus || autoConnecting
                ? isEn
                  ? 'Connecting…'
                  : '自动连接中…'
                : status.connected
                  ? isEn
                    ? `Mac Online · v${status.version || 'unknown'}${status.ocuReady ? ' · OCU detected' : ''}`
                    : `Mac 已连接 · v${status.version || '未知'}${status.ocuReady ? ' · OCU 程序已检测' : ''}`
                  : isEn
                    ? 'Not Connected'
                    : '未连接'}
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-[var(--ink-stone)]">
            {autoConnectNotice ||
              (isEn
                ? 'One click to auto-connect · Jarvis directs Open Computer Use visible cursor across your Mac.'
                : '点一下自动秒连 · 贾维斯下指令，Open Computer Use 可见鼠标与键盘全程接管执行')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshStatus()}
            title={isEn ? 'Refresh status' : '刷新连接状态'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--hairline-strong)] bg-[#FAF9F5] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={autoConnecting}
            onClick={() => void handleSmartConnect()}
            className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3.5 text-[12.5px] tracking-[0.03em] transition-all cursor-pointer disabled:opacity-60 ${
              status.connected
                ? 'border border-emerald-600/35 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-50'
                : 'bg-[var(--ink-primary)] text-[var(--bg-paper)] hover:bg-[#2A2926]'
            }`}
          >
            {autoConnecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : status.connected ? (
              <Check className="h-3.5 w-3.5 text-emerald-700" />
            ) : (
              <Monitor className="h-3.5 w-3.5 stroke-[1.6]" />
            )}
            <span>
              {autoConnecting
                ? isEn
                  ? 'Connecting Mac…'
                  : '正在自动连接…'
                : status.connected
                  ? isEn
                    ? 'Mac Auto-Connected'
                    : '已自动连接 Mac'
                  : isEn
                    ? 'Connect My Mac'
                    : '连接我的 Mac'}
            </span>
          </button>
          {status.connected && (
            <button
              type="button"
              onClick={() => void handleOpenPairFlow()}
              title={isEn ? 'Update this Mac desktop engine' : '升级本机贾维斯引擎并重新配对'}
              className="inline-flex h-9 items-center rounded-[8px] border border-[var(--hairline-strong)] bg-[#FAF9F5] px-2.5 text-[11.5px] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              {isEn ? 'Update Mac' : '更新 Mac 引擎'}
            </button>
          )}
        </div>
      </header>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {status.connected && !supportsComputerUse && (
          <span className="text-[11px] text-[var(--ink-archive)]">
            {isEn ? 'Mac daemon update required for OCU diagnostics.' : 'Mac 后台版本尚未包含 OCU 适配，更新后才能验收。'}
          </span>
        )}
        <button
          type="button"
          disabled={!status.connected || !supportsComputerUse || diagnosticRunning}
          onClick={() => void handleRunComputerUseDiagnostics()}
          className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--hairline-strong)] bg-[#FAF9F5] px-3.5 text-[12.5px] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {diagnosticRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          <span>{diagnosticRunning ? (isEn ? 'Testing real control path…' : '正在验证真实控制链路…') : (isEn ? 'Test real control path' : '验证真实控制链路')}</span>
        </button>
        <a
          href="/api/jarvis-desktop/download-macos-app"
          download="EARTH_ONE_v91.0.0_Ultimate_Freefall_NOCA_macOS.zip"
          className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--ink-primary)] px-3.5 text-[12.5px] text-[var(--bg-paper)] hover:bg-[#2A2926] transition-colors"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{isEn ? 'Download EARTH ONE macOS App (v91.0.0)' : '下载 EARTH ONE 原生版 (macOS v91.0.0)'}</span>
        </a>
      </div>

      {diagnosticResult && (
        <section className="mt-3 rounded-[10px] border border-[var(--hairline-strong)] bg-[#FAF9F5] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13.5px] font-medium text-[var(--ink-primary)]">
              {isEn ? 'Open Computer Use · Relay Diagnostic' : 'Open Computer Use · 真实链路验收'}
            </h2>
            <span className={`rounded-full px-2.5 py-1 text-[11px] ${diagnosticResult.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
              {diagnosticResult.ok ? (isEn ? 'Passed' : '通过') : (isEn ? 'Not passed' : '未通过')}
            </span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-[var(--ink-stone)]">{diagnosticResult.summary}</p>
          {diagnosticResult.appsSummary && (
            <details className="rounded-[7px] border border-[var(--hairline)] px-3 py-2">
              <summary className="cursor-pointer text-[12px] text-[var(--ink-primary)]">{isEn ? 'Mac app-list receipt' : 'Mac 应用列表回执'}</summary>
              <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words text-[10.5px] text-[var(--ink-stone)]">{diagnosticResult.appsSummary}</pre>
            </details>
          )}
          {diagnosticResult.accessibilityText && (
            <details className="rounded-[7px] border border-[var(--hairline)] px-3 py-2">
              <summary className="cursor-pointer text-[12px] text-[var(--ink-primary)]">{isEn ? 'Finder Accessibility receipt' : 'Finder 无障碍树回执'}</summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10.5px] text-[var(--ink-stone)]">{diagnosticResult.accessibilityText.slice(0, 6000)}</pre>
            </details>
          )}
          {diagnosticResult.screenshotBase64 && (
            <div className="overflow-hidden rounded-[8px] border border-[var(--hairline)] bg-black/5">
              <img
                src={`data:${diagnosticResult.screenshotMimeType || 'image/png'};base64,${diagnosticResult.screenshotBase64}`}
                alt={isEn ? 'Verified Mac Finder screenshot' : '已验证的 Mac Finder 屏幕截图'}
                className="max-h-[320px] w-full object-contain"
              />
            </div>
          )}
          <p className="text-[10.5px] text-[var(--ink-archive)]">
            {isEn ? 'Read-only test: no clicks, typing, file changes or app launches.' : '只读验收：未执行点击、输入、文件修改或应用启动。'}
          </p>
        </section>
      )}

      {/* Short-Lived Encrypted Mac Pairing Drawer */}
      {pairOpen && (
        <section className="mt-5 rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5] p-4 sm:p-5 shadow-[0_6px_24px_rgba(20,20,19,0.05)]">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--ink-primary)]" />
              <h2 className="text-[14px] font-medium text-[var(--ink-primary)]">
                {isEn ? 'Short-Lived Encrypted Mac Pairing' : '专属加密配置指令（短期有效）'}
              </h2>
              {pairSession && (
                <span
                  className={`atelier-mono rounded-[5px] px-2 py-0.5 text-[11px] tabular-nums ${
                    isExpired
                      ? 'bg-red-50 text-[var(--accent-vermilion)]'
                      : 'bg-[#141413]/[0.06] text-[var(--ink-primary)]'
                  }`}
                >
                  {isExpired ? (isEn ? 'Expired' : '已过期') : `${formatCountdown(remainingMs)}`}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPairOpen(false)}
              aria-label={isEn ? 'Close' : '关闭'}
              className="rounded-[6px] p-1 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {pairLoading ? (
            <div className="flex items-center gap-2 py-6 text-[13px] text-[var(--ink-stone)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isEn ? 'Minting AES-256-GCM short-lived pairing ticket…' : '正在签发 AES-256-GCM 短期专属加密指令…'}</span>
            </div>
          ) : pairError ? (
            <div role="alert" aria-live="polite" className="mt-3.5 rounded-[9px] border border-red-500/25 bg-red-50/70 px-3.5 py-3 text-[12.5px] leading-relaxed text-red-900">
              <p>{pairError}</p>
              <button
                type="button"
                onClick={() => void handleOpenPairFlow()}
                className="mt-2 inline-flex h-8 items-center rounded-[7px] border border-red-700/25 bg-white/80 px-3 text-[12px] font-medium text-red-900 hover:bg-white cursor-pointer"
              >
                {isEn ? 'Try again' : '重新尝试'}
              </button>
            </div>
          ) : pairSession ? (
            <div className="mt-3.5 space-y-3.5">
              {/* Encrypted One-Line Terminal Command */}
              <div className="rounded-[9px] border border-[var(--hairline-strong)] bg-[#141413] px-3.5 py-3 text-[#F4F3EE]">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 text-[11px] text-[#F4F3EE]/65">
                  <span className="inline-flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5" />
                    <span>{isEn ? 'macOS Terminal · 10-min encrypted ticket' : 'macOS 终端 · 10 分钟短期加密指令'}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenPairFlow()}
                      className="text-[11px] text-[#F4F3EE]/75 hover:text-white cursor-pointer"
                    >
                      {isEn ? 'Refresh' : '重新生成'}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCommand}
                      className="inline-flex items-center gap-1 rounded-[5px] bg-white/15 px-2 py-0.5 text-[11px] text-white hover:bg-white/25 transition cursor-pointer"
                    >
                      {pairCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{pairCopied ? (isEn ? 'Copied' : '已自动复制') : isEn ? 'Copy' : '复制指令'}</span>
                    </button>
                  </div>
                </div>
                <code className="atelier-mono mt-2 block break-all text-[11.5px] leading-relaxed text-[#F4F3EE]/95 select-all">
                  {pairSession.terminalCommand}
                </code>
              </div>

              {/* Action Row: Option 1 (Zero-typing .command file) + Option 2 (Paste in Terminal) */}
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={pairSession.commandFileUrl}
                  download="连接我的Mac.command"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--ink-primary)] px-3.5 text-[12.5px] text-[var(--bg-paper)] hover:bg-[#2A2926] transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isEn ? 'Download Auto-Terminal File (.command)' : '免粘贴 · 下载自动终端脚本 (.command)'}</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--hairline-strong)] bg-white/70 px-3.5 text-[12.5px] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors cursor-pointer"
                >
                  {pairCopied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{pairCopied ? (isEn ? 'Command Ready in Clipboard' : '加密指令已复制 · 去终端 ⌘V 回车') : isEn ? 'Copy Command' : '复制终端指令'}</span>
                </button>
                <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-stone)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>{isEn ? 'Waiting for Mac handshake…' : '正在自动监听 Mac 接入（执行完 2 秒自动亮绿灯）'}</span>
                </span>
              </div>

              <p className="text-[11.5px] leading-relaxed text-[var(--ink-archive)]">
                {isEn
                  ? 'macOS protects your computer so no webpage can open Terminal silently without your click. Double-click the downloaded .command file (or paste in Terminal once) — it installs the current Jarvis desktop daemon as a LaunchAgent and keeps the Mac paired.'
                  : '说明：受 macOS 系统安全保护，任何网页都无法未经点击静默拉起终端。您只需双击刚下载的「连接我的Mac.command」或在终端粘贴回车一次，后台即自动写入加密密钥并配置开机自启，以后打开网站秒连，无需再次操作。'}
              </p>
            </div>
          ) : null}
        </section>
      )}

      {/* One-Sentence Sovereign Computer-Use Input */}
      <section className="mt-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-stone)]">
          <span>
            {isEn
              ? 'Move your mouse anytime to take back control instantly.'
              : '提示：执行期间随时移动鼠标即可毫秒级接管控制权并保存断点。'}
          </span>
          <div className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--hairline)] bg-[#FAF9F5] p-0.5">
            {([
              { id: 'fast', zh: '极速', en: 'Fastest' },
              { id: 'default', zh: '标准', en: 'Default' },
              { id: 'careful', zh: '稳健', en: 'Careful' },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSpeedMode(m.id)}
                className={`rounded-[5px] px-2.5 py-0.5 text-[11px] transition cursor-pointer ${
                  speedMode === m.id
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-paper)]'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {isEn ? m.en : m.zh}
              </button>
            ))}
          </div>
        </div>
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 rounded-[10px] border border-[var(--hairline-strong)] bg-[#FAF9F5] pl-4 pr-1.5 py-1.5 shadow-[0_1px_2px_rgba(20,20,19,0.03)] focus-within:border-[var(--ink-primary)] focus-within:bg-[#FCFBF8] transition-all"
        >
          <Terminal className="h-4 w-4 shrink-0 stroke-[1.5] text-[var(--ink-archive)]" />
          <input
            ref={inputRef}
            type="text"
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            placeholder={
              isEn
                ? 'Type one sentence to control your Mac (e.g. Open WeChat and message my wife…)'
                : '输入一句话操控整台电脑（如：打开微信给老婆发消息说8点回家 / 在谷歌搜索AI新闻）'
            }
            className="min-w-0 flex-1 bg-transparent py-2 text-[14.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
          />
          {anyRunning ? (
            <button
              type="button"
              onClick={() => activeAbortRef.current?.abort()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-[var(--accent-vermilion)]/40 bg-red-50/70 px-3.5 text-[12.5px] text-[var(--accent-vermilion)] hover:bg-red-50 transition cursor-pointer shrink-0"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>{isEn ? 'Stop' : '停止'}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!goalInput.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[7px] bg-[var(--ink-primary)] px-4 text-[13px] text-[var(--bg-paper)] hover:bg-[#2A2926] disabled:opacity-40 transition cursor-pointer shrink-0"
            >
              <span>{isEn ? 'Run' : '执行'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </form>

        {/* Minimal Quick Action Chips */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {quickList.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={anyRunning}
              onClick={() => executeGoal(item.cmd)}
              className="rounded-[7px] border border-[var(--hairline)] bg-[#FAF9F5]/80 px-2.5 py-1 text-[12px] text-[var(--ink-stone)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)] disabled:opacity-45 transition cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      {/* Live Execution Timeline */}
      <section className="mt-7 space-y-3">
        {runs.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[var(--hairline-strong)] px-5 py-10 text-center">
            <p className="text-[13.5px] text-[var(--ink-stone)]">
              {status.connected
                ? isEn
                  ? `Your Mac desktop engine ${status.version ? `v${status.version}` : 'version unverified'} is connected. Type a command above to request an action; verify OCU through the diagnostic first.`
                  : '您的 Mac 原生引擎已就绪。在上方输入一句话，即刻全自动操作整台电脑。'
                : isEn
                  ? 'Click "Connect My Mac" above to generate a 10-minute encrypted pairing command.'
                  : '点击右上角「连接我的 Mac」生成 10 分钟短期专属加密指令，连接后即可一句话掌控整台电脑。'}
            </p>
          </div>
        ) : (
          runs.map((run) => (
            <article
              key={run.id}
              className="rounded-[10px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/90 p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  {run.running ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--ink-primary)]" />
                  ) : (
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        run.ok ? 'bg-emerald-600' : 'bg-[var(--accent-vermilion)]'
                      }`}
                    />
                  )}
                  <h3 className="truncate text-[13.5px] font-medium text-[var(--ink-primary)]">{run.goal}</h3>
                </div>
                <span className="atelier-mono shrink-0 text-[11px] text-[var(--ink-archive)]">
                  {run.running ? (isEn ? 'Running' : '执行中') : run.ok ? (isEn ? 'Verified' : '已完成') : isEn ? 'Attention' : '未完成'}
                </span>
              </div>

              {run.steps.length > 0 && (
                <ul className="space-y-1 pl-4 text-[12px] text-[var(--ink-stone)]">
                  {run.steps.map((s, idx) => (
                    <li key={idx} className="list-disc">
                      {s}
                    </li>
                  ))}
                </ul>
              )}

              {run.running && run.taskId && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSteerTask(run.id, run.taskId!);
                  }}
                  className="flex items-center gap-2 rounded-[8px] border border-[var(--hairline-strong)] bg-white/80 px-2.5 py-1.5"
                >
                  <input
                    type="text"
                    value={steerInputs[run.id] || ''}
                    onChange={(e) => setSteerInputs((prev) => ({ ...prev, [run.id]: e.target.value }))}
                    placeholder={isEn ? 'Steer mid-flight (e.g. send to Lisa instead)…' : '执行中途改口/补充指示（如：改成发给李四 / 先停在预览页）…'}
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-[6px] bg-[var(--ink-primary)] px-2.5 py-1 text-[11px] text-[var(--bg-paper)] hover:bg-[#2A2926] cursor-pointer shrink-0"
                  >
                    {isEn ? 'Steer' : '中途改口'}
                  </button>
                </form>
              )}

              {run.humanTakeover && run.taskId && !run.running && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-sky-500/35 bg-sky-50/75 px-3 py-2.5">
                  <p className="text-[12px] text-sky-950">
                    {isEn ? 'You took over control. Checkpoint saved.' : '您已接管电脑控制权，当前断点已自动保存。'}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleResumeTask(run.id, run.taskId!)}
                    className="rounded-[6px] bg-[var(--ink-primary)] px-3 py-1 text-[11.5px] text-[var(--bg-paper)] hover:bg-[#2A2926] cursor-pointer"
                  >
                    {isEn ? 'Resume from Checkpoint' : '从断点继续执行'}
                  </button>
                </div>
              )}

              {run.confirmRequired && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-amber-500/35 bg-amber-50/75 px-3 py-2.5">
                  <p className="text-[12px] text-amber-950">{run.confirmRequired.reason}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleConfirmStep(run.id, run.confirmRequired!.taskId, true)}
                      className="rounded-[6px] bg-[var(--ink-primary)] px-3 py-1 text-[11.5px] text-[var(--bg-paper)] hover:bg-[#2A2926] cursor-pointer"
                    >
                      {isEn ? 'Approve & Continue' : '确认并继续执行'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleConfirmStep(run.id, run.confirmRequired!.taskId, false)}
                      className="rounded-[6px] border border-[var(--hairline-strong)] bg-white px-2.5 py-1 text-[11.5px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] cursor-pointer"
                    >
                      {isEn ? 'Cancel' : '取消'}
                    </button>
                  </div>
                </div>
              )}

              {run.summary && (
                <p
                  className={`rounded-[7px] px-3 py-2 text-[12.5px] leading-relaxed ${
                    run.ok
                      ? 'bg-emerald-50/70 text-emerald-900'
                      : 'bg-red-50/70 text-[#8B251B]'
                  }`}
                >
                  {run.summary}
                </p>
              )}

              {run.screenshotBase64 && (
                <div className="overflow-hidden rounded-[8px] border border-[var(--hairline)] bg-black/5">
                  <img
                    src={`data:${run.screenshotMimeType || 'image/jpeg'};base64,${run.screenshotBase64}`}
                    alt={isEn ? 'Mac live screen frame' : 'Mac 实时画面'}
                    className="max-h-[260px] w-full object-contain"
                  />
                </div>
              )}
            </article>
          ))
        )}
      </section>

      {/* NEXUS · Sovereign Terminal, One-Button Kill Switch, Autonomy Dial & 6-Stage Refinery Traces */}
      <NexusControlPanel lang={lang} />
    </div>
  );
};

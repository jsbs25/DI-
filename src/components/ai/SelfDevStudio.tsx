import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  ExternalLink,
  FileCode2,
  FolderSearch,
  GitBranch,
  History,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';

interface SelfDevStudioProps {
  isZh: boolean;
  initialGoal?: string;
  onOpenAdminConsole?: () => void;
}

type StudioSubTab = 'evolve' | 'audit' | 'explorer' | 'snapshots';

interface SelfDevStep {
  id: string;
  phase: string;
  label: string;
  status: 'running' | 'completed' | 'failed';
  detail?: string;
  timestamp: string;
}

interface SelfDevOperation {
  path: string;
  action: 'replace' | 'create' | 'overwrite';
  rationale?: string;
  diffPreview?: string;
  additions?: number;
  deletions?: number;
}

interface VerificationCheck {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  diagnostics?: Array<{ file: string; line: number; col: number; code: string; message: string }>;
}

interface SelfDevRun {
  runId: string;
  goal: string;
  mode: 'plan' | 'autonomous';
  status: 'running' | 'proposed' | 'applied_verified' | 'verification_failed' | 'rolled_back' | 'failed';
  providerUsed: string;
  diagnosis: string;
  plan: string[];
  inspectedFiles: string[];
  operations: SelfDevOperation[];
  steps: SelfDevStep[];
  verification: { passed: boolean; checks: VerificationCheck[]; ranAt: string } | null;
  repairAttempts: number;
  snapshotId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

interface BacklogItem {
  proposalId: string;
  title: string;
  category: string;
  severity: 'high' | 'medium' | 'low';
  evidence: string;
  targetFiles: string[];
  suggestedGoal: string;
  status: 'open' | 'in_progress' | 'completed' | 'dismissed';
}

interface SnapshotRecord {
  snapshotId: string;
  runId: string | null;
  summary: string;
  files: Array<{
    path: string;
    existedBefore: boolean;
    beforeSha256: string | null;
    afterSha256: string | null;
  }>;
  status: 'active' | 'restored';
  createdAt: string;
  restoredAt: string | null;
}

export const SelfDevStudio: React.FC<SelfDevStudioProps> = ({
  isZh,
  initialGoal,
  onOpenAdminConsole,
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>('evolve');
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [codingModelReady, setCodingModelReady] = useState(false);
  const [repoSummary, setRepoSummary] = useState<any>(null);
  const [runs, setRuns] = useState<SelfDevRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [backlog, setBacklog] = useState<BacklogItem[]>([]);
  const [repoLinks, setRepoLinks] = useState<any>(null);

  // Composer state
  const [goal, setGoal] = useState(initialGoal || '');
  const [targetFilesInput, setTargetFilesInput] = useState('');
  const [runMode, setRunMode] = useState<'plan' | 'autonomous'>('autonomous');
  const [runBuildCheck, setRunBuildCheck] = useState(false);
  const [autoRepair, setAutoRepair] = useState(true);
  const [autoRollback, setAutoRollback] = useState(true);
  const [startingRun, setStartingRun] = useState(false);
  const [applyingRunId, setApplyingRunId] = useState<string | null>(null);

  // Audit & Verification state
  const [auditing, setAuditing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyReport, setVerifyReport] = useState<{ passed: boolean; checks: VerificationCheck[]; ranAt: string } | null>(null);
  const [selectedTestScript, setSelectedTestScript] = useState<string>('');

  // Explorer state
  const [treeFiles, setTreeFiles] = useState<Array<{ path: string; area: string; lines: number; sizeBytes: number }>>([]);
  const [apiRoutes, setApiRoutes] = useState<Array<{ method: string; path: string; file: string; line: number }>>([]);
  const [explorerMode, setExplorerMode] = useState<'files' | 'routes'>('files');
  const [fileFilter, setFileFilter] = useState('');
  const [codeSearchQuery, setCodeSearchQuery] = useState('');
  const [codeSearchHits, setCodeSearchHits] = useState<Array<{ file: string; line: number; text: string }>>([]);
  const [searchingCode, setSearchingCode] = useState(false);
  const [openedFile, setOpenedFile] = useState<{
    path: string;
    totalLines: number;
    startLine: number;
    endLine: number;
    numberedContent: string;
    sha256?: string;
  } | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);

  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  useEffect(() => {
    if (initialGoal && initialGoal.trim()) {
      setGoal(initialGoal.trim());
    }
  }, [initialGoal]);

  const showNotice = (msg: string) => {
    setBanner(msg);
    setTimeout(() => setBanner(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/ai/self-dev/overview');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setAuthError(data?.error || (isZh ? '需要管理员权限访问自我开发引擎。' : 'Administrator authentication required.'));
        return;
      }
      setCodingModelReady(Boolean(data.codingModelReady));
      setRepoSummary(data.repoSummary || null);
      const nextRuns: SelfDevRun[] = Array.isArray(data.runs) ? data.runs : [];
      setRuns(nextRuns);
      setSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
      setBacklog(Array.isArray(data.backlog) ? data.backlog : []);
      setRepoLinks(data.repoLinks || null);
      setSelectedRunId((prev) => prev || (nextRuns[0]?.runId ?? null));
    } catch (err: any) {
      setAuthError(err?.message || (isZh ? '无法连接自我开发引擎。' : 'Failed to connect to self-dev engine.'));
    } finally {
      setLoading(false);
    }
  }, [isZh]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const selectedRun = useMemo(
    () => runs.find((r) => r.runId === selectedRunId) || runs[0] || null,
    [runs, selectedRunId]
  );

  // Poll live steps while any selected or recent run is actively executing
  useEffect(() => {
    const activeRun = runs.find((r) => r.status === 'running');
    if (!activeRun) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/admin/ai/self-dev/runs/${encodeURIComponent(activeRun.runId)}`);
        const data = await res.json().catch(() => null);
        if (data?.success && data.run) {
          setRuns((prev) => prev.map((r) => (r.runId === data.run.runId ? data.run : r)));
          if (data.run.status !== 'running') {
            void loadOverview();
          }
        }
      } catch {}
    }, 1500);
    return () => clearInterval(timer);
  }, [runs, loadOverview]);

  const loadExplorerTree = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/ai/self-dev/files/tree');
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setTreeFiles(Array.isArray(data.files) ? data.files : []);
        setApiRoutes(Array.isArray(data.apiRoutes) ? data.apiRoutes : []);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (subTab === 'explorer' && treeFiles.length === 0 && !authError) {
      void loadExplorerTree();
    }
  }, [subTab, treeFiles.length, authError, loadExplorerTree]);

  const handleOpenFile = async (relPath: string, startLine = 1) => {
    setLoadingFile(true);
    try {
      const endLine = startLine + 239;
      const res = await fetch(
        `/api/admin/ai/self-dev/files/read?path=${encodeURIComponent(relPath)}&startLine=${startLine}&endLine=${endLine}`
      );
      const data = await res.json().catch(() => null);
      if (data?.ok && data.path) {
        setOpenedFile({
          path: data.path,
          totalLines: data.totalLines || 0,
          startLine: data.startLine || 1,
          endLine: data.endLine || 1,
          numberedContent: data.numberedContent || '',
          sha256: data.sha256,
        });
      }
    } finally {
      setLoadingFile(false);
    }
  };

  const handleCodeSearch = async () => {
    const q = codeSearchQuery.trim();
    if (!q) return;
    setSearchingCode(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/files/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, maxMatches: 40 }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success) {
        setCodeSearchHits(Array.isArray(data.matches) ? data.matches : []);
      }
    } finally {
      setSearchingCode(false);
    }
  };

  const handleStartRun = async (overrideGoal?: string, overrideTargets?: string[], proposalId?: string) => {
    const cleanGoal = (overrideGoal ?? goal).trim();
    if (cleanGoal.length < 4) return;
    setStartingRun(true);
    try {
      const targetFiles = overrideTargets
        ? overrideTargets
        : targetFilesInput
            .split(/[,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean);
      const res = await fetch('/api/admin/ai/self-dev/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: cleanGoal,
          mode: runMode,
          targetFiles,
          runTsc: true,
          runBuild: runBuildCheck,
          testScripts: selectedTestScript ? [selectedTestScript] : [],
          autoRepair,
          autoRollbackOnFail: autoRollback,
          proposalId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.run) {
        showNotice(data?.error || (isZh ? '启动自主开发任务失败' : 'Failed to start run'));
        return;
      }
      setRuns((prev) => [data.run, ...prev.filter((r) => r.runId !== data.run.runId)]);
      setSelectedRunId(data.run.runId);
      setSubTab('evolve');
      showNotice(isZh ? '自主开发任务已启动，正在实时读取代码并推理方案' : 'Self-development task started');
    } finally {
      setStartingRun(false);
    }
  };

  const handleApplyProposal = async (runId: string) => {
    setApplyingRunId(runId);
    try {
      const res = await fetch(`/api/admin/ai/self-dev/runs/${encodeURIComponent(runId)}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runTsc: true,
          runBuild: runBuildCheck,
          testScripts: selectedTestScript ? [selectedTestScript] : [],
          autoRepair,
          autoRollbackOnFail: autoRollback,
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.run) {
        setRuns((prev) => prev.map((r) => (r.runId === data.run.runId ? data.run : r)));
        await loadOverview();
        showNotice(
          data.run.status === 'applied_verified'
            ? isZh ? '补丁已应用且编译验证通过' : 'Patch applied and verified'
            : data.run.errorMessage || (isZh ? '应用或验证未通过' : 'Verification failed')
        );
      }
    } finally {
      setApplyingRunId(null);
    }
  };

  const handleRunAudit = async () => {
    setAuditing(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/audit', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setRepoSummary(data.repoSummary || repoSummary);
        setVerifyReport(data.verification || null);
        setBacklog(Array.isArray(data.proposals) ? data.proposals : []);
        showNotice(
          isZh
            ? `全库体检完成：共扫描 ${data.repoSummary?.totalFiles || 0} 个文件，发现 ${data.proposals?.length || 0} 项可演进优化`
            : `Audit completed (${data.proposals?.length || 0} proposals)`
        );
      } else {
        showNotice(data?.error || 'Audit failed');
      }
    } finally {
      setAuditing(false);
    }
  };

  const handleRunVerify = async (withBuild: boolean) => {
    setVerifying(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runTsc: true,
          runBuild: withBuild,
          testScripts: selectedTestScript ? [selectedTestScript] : [],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data.verification) {
        setVerifyReport(data.verification);
        showNotice(
          data.verification.passed
            ? isZh ? '全项验证通过' : 'All checks passed'
            : isZh ? '验证发现问题，请查看输出' : 'Verification failed'
        );
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleRollback = async (snapshotId: string) => {
    setRollingBackId(snapshotId);
    try {
      const res = await fetch(`/api/admin/ai/self-dev/snapshots/${encodeURIComponent(snapshotId)}/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verifyAfter: true }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        await loadOverview();
        showNotice(
          isZh
            ? `已恢复快照 ${snapshotId}（涉及 ${(data.restoredFiles || []).length} 个文件）`
            : `Restored snapshot ${snapshotId}`
        );
      } else {
        showNotice(data?.error || 'Rollback failed');
      }
    } finally {
      setRollingBackId(null);
    }
  };

  const filteredTreeFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return treeFiles;
    return treeFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [treeFiles, fileFilter]);

  const statusText = (status: SelfDevRun['status']) => {
    switch (status) {
      case 'running':
        return { label: isZh ? '正在执行' : 'Running', cls: 'text-sky-500 dark:text-cyan-300', Icon: Loader2 };
      case 'proposed':
        return { label: isZh ? '方案已就绪待应用' : 'Proposal Ready', cls: 'text-amber-500', Icon: FileCode2 };
      case 'applied_verified':
        return { label: isZh ? '已应用并验证通过' : 'Applied & Verified', cls: 'text-emerald-500', Icon: CheckCircle2 };
      case 'verification_failed':
        return { label: isZh ? '验证未通过' : 'Verification Failed', cls: 'text-rose-500', Icon: XCircle };
      case 'rolled_back':
        return { label: isZh ? '已安全回滚' : 'Rolled Back', cls: 'text-amber-500', Icon: RotateCcw };
      default:
        return { label: isZh ? '执行失败' : 'Failed', cls: 'text-rose-500', Icon: AlertTriangle };
    }
  };

  if (loading && !repoSummary && !authError) {
    return (
      <div className="flex flex-1 items-center justify-center p-10 text-sm text-[var(--color-one-text-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--color-one-accent)]" />
        <span>{isZh ? '正在加载自主自我开发引擎…' : 'Loading Self-Development Engine…'}</span>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="mx-auto my-8 max-w-xl rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 text-center">
        <ShieldCheck className="mx-auto h-7 w-7 text-[var(--color-one-accent)]" />
        <h3 className="mt-3 text-base font-semibold text-[var(--color-one-text)]">
          {isZh ? '自我开发引擎受管理员权限保护' : 'Administrator Access Required'}
        </h3>
        <p className="mt-2 text-xs leading-relaxed text-[var(--color-one-text-muted)]">
          {authError}
        </p>
      </div>
    );
  }

  const presetGoals = [
    {
      label: isZh ? '全库安全与类型巡检' : 'Type & Security Audit',
      text: isZh
        ? '检查 src/ 和 server/ 中潜在的空指针、异步未捕获错误或类型问题，给出精确修复补丁并验证 tsc --noEmit 通过。'
        : 'Audit src/ and server/ for unhandled async errors or strict typing issues and propose verified patches.',
    },
    {
      label: isZh ? '补充 AI 模块单元测试' : 'Add AI Unit Tests',
      text: isZh
        ? '在 scripts/ 下新增隔离自动化测试脚本，验证 AI 路由与记忆提取的边界情况，并保证运行通过。'
        : 'Add an isolated test script in scripts/ covering AI routing and memory boundaries.',
    },
    {
      label: isZh ? '优化长文本渲染与性能' : 'Optimize Long Render Perf',
      text: isZh
        ? '分析 AIHub.tsx 消息列表与代码块渲染是否存在不必要重渲染，提出向后兼容的增量优化并验证构建。'
        : 'Inspect AIHub.tsx rendering performance and apply backward-compatible memoization.',
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--color-one-bg)] text-[var(--color-one-text)]">
      {/* Compact Workspace Sub-Navigation */}
      <div className="mx-auto flex w-full max-w-[1160px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] px-3 py-2.5 sm:px-6">
        <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {[
            { id: 'evolve', label: isZh ? '自主演进台' : 'Autonomous Studio', icon: Wrench },
            { id: 'audit', label: isZh ? '代码体检与清单' : 'Self-Audit & Backlog', icon: Terminal },
            { id: 'explorer', label: isZh ? '仓库源码检索' : 'Repo Explorer', icon: FolderSearch },
            { id: 'snapshots', label: isZh ? '快照回滚与仓库地址' : 'Snapshots & Repo Links', icon: History },
          ].map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id as StudioSubTab)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                    : 'text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs text-[var(--color-one-text-muted)]">
          {repoSummary && (
            <span className="hidden font-mono tabular-nums sm:inline">
              {repoSummary.totalFiles} {isZh ? '文件' : 'files'} · {repoSummary.totalLines.toLocaleString()} {isZh ? '行' : 'lines'}
            </span>
          )}
          <span className={codingModelReady ? 'text-emerald-500 font-medium' : 'text-amber-500 font-medium'}>
            {codingModelReady
              ? isZh ? '推理引擎就绪' : 'LLM Ready'
              : isZh ? '需配置推理密钥' : 'Model Key Needed'}
          </span>
          {!codingModelReady && onOpenAdminConsole && (
            <button
              type="button"
              onClick={onOpenAdminConsole}
              className="whitespace-nowrap rounded-lg border border-[var(--color-one-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-one-accent)] hover:bg-[var(--color-one-accent-soft)] cursor-pointer"
            >
              {isZh ? '配置或激活模型' : 'Configure Model'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--color-one-border)] hover:text-[var(--color-one-text)] cursor-pointer"
            title={isZh ? '刷新状态' : 'Refresh'}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {banner && (
        <div className="mx-auto mt-2.5 w-full max-w-[1160px] px-3 sm:px-6">
          <div className="rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-accent-soft)] px-3.5 py-2 text-xs text-[var(--color-one-text)]">
            {banner}
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
        <div className="mx-auto w-full max-w-[1160px] space-y-6">
          {subTab === 'evolve' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left Column: Composer & Run History */}
              <div className="space-y-4 lg:col-span-5">
                <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[var(--color-one-text)]">
                      {isZh ? '下达自主开发指令' : 'Autonomous Engineering Goal'}
                    </h2>
                    <span className="text-[11px] text-[var(--color-one-text-muted)]">
                      {isZh ? '沙盒读码 · 补丁生成 · 编译自愈' : 'Sandboxed R/W · Verify · Auto-Repair'}
                    </span>
                  </div>

                  <textarea
                    rows={4}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder={
                      isZh
                        ? '描述要新增的功能、重构的模块或修复的问题。AI 会自动检索真实源码、读取上下文、生成 Diff 补丁并执行 tsc/build 验证与自愈修复…'
                        : 'Describe a feature, refactor, or bugfix. AI inspects real files, synthesizes patches, verifies with tsc/build, and self-repairs errors…'
                    }
                    className="w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-3 text-sm text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none focus:border-[var(--color-one-accent)]"
                  />

                  <input
                    type="text"
                    value={targetFilesInput}
                    onChange={(e) => setTargetFilesInput(e.target.value)}
                    placeholder={isZh ? '可选优先焦点文件，如 src/components/ai/AIHub.tsx' : 'Optional focus files, e.g. src/App.tsx'}
                    className="h-9 w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-3 font-mono text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none focus:border-[var(--color-one-accent)]"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    {presetGoals.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setGoal(preset.text)}
                        className="rounded-lg border border-[var(--color-one-border)] px-2.5 py-1 text-[11px] text-[var(--color-one-text-muted)] hover:border-[var(--color-one-accent)] hover:text-[var(--color-one-text)] cursor-pointer whitespace-nowrap"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {/* Mode Switch */}
                  <div className="flex items-center gap-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setRunMode('autonomous')}
                      className={`flex-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        runMode === 'autonomous'
                          ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-accent)]'
                          : 'text-[var(--color-one-text-muted)]'
                      }`}
                    >
                      {isZh ? '全自动闭环（改码 + 验证 + 自愈）' : 'Autonomous Apply & Verify'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRunMode('plan')}
                      className={`flex-1 rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        runMode === 'plan'
                          ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-accent)]'
                          : 'text-[var(--color-one-text-muted)]'
                      }`}
                    >
                      {isZh ? '仅生成方案与 Diff 审核' : 'Plan & Diff Only'}
                    </button>
                  </div>

                  {/* Safety & Verification Options */}
                  <div className="grid grid-cols-2 gap-2 text-xs text-[var(--color-one-text-muted)]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={runBuildCheck} onChange={(e) => setRunBuildCheck(e.target.checked)} />
                      <span>{isZh ? '追加 Vite 构建验证' : 'Run Vite build gate'}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={autoRepair} onChange={(e) => setAutoRepair(e.target.checked)} />
                      <span>{isZh ? '编译报错自动修复' : 'Auto compiler repair'}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={autoRollback} onChange={(e) => setAutoRollback(e.target.checked)} />
                      <span>{isZh ? '验证失败自动回滚' : 'Auto rollback on fail'}</span>
                    </label>
                    {repoSummary?.testScripts?.length > 0 && (
                      <select
                        value={selectedTestScript}
                        onChange={(e) => setSelectedTestScript(e.target.value)}
                        className="h-7 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2 text-[11px] outline-none"
                      >
                        <option value="">{isZh ? '不附加测试脚本' : 'No extra test script'}</option>
                        {repoSummary.testScripts.map((s: string) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={startingRun || goal.trim().length < 4}
                    onClick={() => void handleStartRun()}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#1E1D1B] px-4 text-xs font-semibold text-[#FAF8F4] dark:bg-[#EAE6DF] dark:text-[#181715] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {startingRun ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    <span>
                      {startingRun
                        ? isZh ? '正在启动工程引擎…' : 'Starting…'
                        : runMode === 'autonomous'
                          ? isZh ? '启动自主开发闭环' : 'Run Autonomous Evolution'
                          : isZh ? '生成代码变更方案' : 'Generate Plan & Diff'}
                    </span>
                  </button>
                </div>

                {/* Recent Runs List */}
                <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[var(--color-one-text)]">
                      {isZh ? '自主开发任务记录' : 'Recent Engineering Runs'}
                    </h3>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--color-one-text-dim)]">
                      {runs.length}
                    </span>
                  </div>
                  {runs.length === 0 ? (
                    <p className="py-4 text-xs text-[var(--color-one-text-muted)]">
                      {isZh ? '尚无自主开发任务记录。输入目标即可让 AI 自主查码并提交可验证变更。' : 'No self-development runs yet.'}
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                      {runs.map((r) => {
                        const st = statusText(r.status);
                        const StIcon = st.Icon;
                        const active = selectedRun?.runId === r.runId;
                        return (
                          <button
                            key={r.runId}
                            type="button"
                            onClick={() => setSelectedRunId(r.runId)}
                            className={`w-full rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--color-one-accent)] bg-[var(--color-one-accent-soft)]'
                                : 'border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 hover:border-[var(--color-one-border-strong)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className={`inline-flex items-center gap-1 font-medium ${st.cls}`}>
                                <StIcon className={`h-3 w-3 ${r.status === 'running' ? 'animate-spin' : ''}`} />
                                <span>{st.label}</span>
                              </span>
                              <span className="font-mono tabular-nums text-[var(--color-one-text-dim)]">
                                {new Date(r.updatedAt).toLocaleTimeString()}
                              </span>
                            </div>
                            <div className="mt-1 line-clamp-2 text-xs font-medium text-[var(--color-one-text)]">
                              {r.goal}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--color-one-text-dim)] font-mono tabular-nums">
                              <span>{r.operations.length} files</span>
                              <span aria-hidden="true">·</span>
                              <span>{r.providerUsed}</span>
                              {r.repairAttempts > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{r.repairAttempts} repairs</span>
                                </>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Live Execution Trace, Diff & Verification */}
              <div className="space-y-4 lg:col-span-7">
                {!selectedRun ? (
                  <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-8 text-center">
                    <Code2 className="h-8 w-8 text-[var(--color-one-accent)]" />
                    <h3 className="mt-3 text-base font-semibold text-[var(--color-one-text)]">
                      {isZh ? '准备就绪的自我演进工程工作台' : 'Self-Development Workbench Ready'}
                    </h3>
                    <p className="mt-2 max-w-md text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                      {isZh
                        ? '左侧输入改造目标，或切换到「代码体检与清单」让 AI 扫描整个仓库并自动生成可执行的重构、测试或修复任务。'
                        : 'Enter an engineering goal on the left, or run a repository self-audit to generate verified improvement tasks.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5">
                    {/* Run Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-one-border)] pb-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-one-text-muted)]">
                          {(() => {
                            const st = statusText(selectedRun.status);
                            const StIcon = st.Icon;
                            return (
                              <span className={`inline-flex items-center gap-1 font-semibold ${st.cls}`}>
                                <StIcon className={`h-3.5 w-3.5 ${selectedRun.status === 'running' ? 'animate-spin' : ''}`} />
                                <span>{st.label}</span>
                              </span>
                            );
                          })()}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{selectedRun.runId}</span>
                          <span aria-hidden="true">·</span>
                          <span>{selectedRun.providerUsed}</span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-semibold text-[var(--color-one-text)]">
                          {selectedRun.goal}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {(selectedRun.status === 'proposed' || selectedRun.status === 'verification_failed') &&
                          selectedRun.operations.length > 0 && (
                            <button
                              type="button"
                              disabled={applyingRunId === selectedRun.runId}
                              onClick={() => void handleApplyProposal(selectedRun.runId)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {applyingRunId === selectedRun.runId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              <span>{isZh ? '应用补丁并验证' : 'Apply & Verify'}</span>
                            </button>
                          )}
                        {selectedRun.snapshotId &&
                          snapshots.find((s) => s.snapshotId === selectedRun.snapshotId)?.status === 'active' && (
                            <button
                              type="button"
                              disabled={rollingBackId === selectedRun.snapshotId}
                              onClick={() => void handleRollback(selectedRun.snapshotId!)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>{isZh ? '一键回滚' : 'Rollback'}</span>
                            </button>
                          )}
                      </div>
                    </div>

                    {selectedRun.errorMessage && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                        {selectedRun.errorMessage}
                      </div>
                    )}

                    {/* Live Steps Timeline */}
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-[var(--color-one-text)]">
                        {isZh ? '执行轨迹' : 'Execution Trace'}
                      </div>
                      <div className="space-y-1">
                        {selectedRun.steps.map((step) => (
                          <div
                            key={step.id}
                            className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/45 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                {step.status === 'running' ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-500" />
                                ) : step.status === 'failed' ? (
                                  <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                )}
                                <span className="font-medium text-[var(--color-one-text)]">{step.label}</span>
                              </div>
                              {step.detail && (
                                <div className="mt-0.5 pl-5 font-mono text-[11px] text-[var(--color-one-text-muted)] break-all">
                                  {step.detail}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--color-one-text-dim)]">
                              {new Date(step.timestamp).toLocaleTimeString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Diagnosis & Plan */}
                    {(selectedRun.diagnosis || selectedRun.plan.length > 0) && (
                      <div className="space-y-2 border-t border-[var(--color-one-border)] pt-3.5">
                        <div className="text-xs font-semibold text-[var(--color-one-text)]">
                          {isZh ? '架构诊断与修改计划' : 'Diagnosis & Plan'}
                        </div>
                        {selectedRun.diagnosis && (
                          <p className="text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                            {selectedRun.diagnosis}
                          </p>
                        )}
                        {selectedRun.plan.length > 0 && (
                          <ol className="list-decimal space-y-1 pl-5 text-xs text-[var(--color-one-text)]">
                            {selectedRun.plan.map((p, idx) => (
                              <li key={idx}>{p}</li>
                            ))}
                          </ol>
                        )}
                      </div>
                    )}

                    {/* Operations & Unified Diffs */}
                    {selectedRun.operations.length > 0 && (
                      <div className="space-y-3 border-t border-[var(--color-one-border)] pt-3.5">
                        <div className="text-xs font-semibold text-[var(--color-one-text)]">
                          {isZh ? '代码变更 Diff 明细' : 'Code Diffs'}
                        </div>
                        {selectedRun.operations.map((op, idx) => (
                          <div
                            key={`${op.path}_${idx}`}
                            className="overflow-hidden rounded-xl border border-[var(--color-one-border)] bg-[#0b1320]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-xs text-slate-200">
                              <div className="flex items-center gap-2 font-mono">
                                <span>{op.path}</span>
                                <span className="text-slate-400">({op.action})</span>
                                {typeof op.additions === 'number' && (
                                  <span className="tabular-nums text-emerald-400">+{op.additions}</span>
                                )}
                                {typeof op.deletions === 'number' && (
                                  <span className="tabular-nums text-rose-400">-{op.deletions}</span>
                                )}
                              </div>
                              <a
                                href={`https://github.com/jsbs25/DI-/blob/main/${op.path}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                              >
                                <span>GitHub Blob</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                            {op.rationale && (
                              <div className="border-b border-white/10 px-3 py-1.5 text-[11px] text-slate-400">
                                {op.rationale}
                              </div>
                            )}
                            <pre className="max-h-72 overflow-auto p-3 font-mono text-[11px] leading-5 text-slate-300">
                              {(op.diffPreview || '').split('\n').map((line, lIdx) => (
                                <div
                                  key={lIdx}
                                  className={
                                    line.startsWith('+ ')
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : line.startsWith('- ')
                                        ? 'bg-rose-500/15 text-rose-300'
                                        : line.startsWith('@@')
                                          ? 'text-sky-400'
                                          : ''
                                  }
                                >
                                  {line}
                                </div>
                              ))}
                            </pre>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Verification Output */}
                    {selectedRun.verification && (
                      <div className="space-y-2 border-t border-[var(--color-one-border)] pt-3.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[var(--color-one-text)]">
                            {isZh ? '真实编译与测试验证门禁' : 'Verification Gate Output'}
                          </span>
                          <span className={selectedRun.verification.passed ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                            {selectedRun.verification.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </div>
                        {selectedRun.verification.checks.map((chk, cIdx) => (
                          <div
                            key={cIdx}
                            className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--color-one-text)]">{chk.name}</span>
                              <span className="font-mono tabular-nums text-[var(--color-one-text-muted)]">
                                {chk.ok ? 'PASS' : `EXIT ${chk.exitCode}`} · {chk.durationMs} ms
                              </span>
                            </div>
                            {chk.output && (
                              <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-[#0b1320] p-2.5 font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
                                {chk.output}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {subTab === 'audit' && (
            <div className="space-y-5">
              {/* Top Control Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--color-one-text)]">
                    {isZh ? '全库真实体检与自主演进待办' : 'Repository Self-Audit & Evolution Backlog'}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--color-one-text-muted)]">
                    {isZh
                      ? '基于真实磁盘文件扫描与 TypeScript 编译器检查生成优化提案，可一键派发给 AI 自主完成改造。'
                      : 'Scans real source files and runs tsc --noEmit to surface verified improvement proposals.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => void handleRunVerify(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 py-2 text-xs font-medium hover:border-[var(--color-one-accent)] cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Terminal className="h-3.5 w-3.5" />}
                    <span>{isZh ? '运行 tsc --noEmit' : 'Run tsc'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => void handleRunVerify(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 py-2 text-xs font-medium hover:border-[var(--color-one-accent)] cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>{isZh ? '运行 tsc + Vite 构建' : 'Run tsc + Vite Build'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={auditing}
                    onClick={() => void handleRunAudit()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1D1B] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] dark:bg-[#EAE6DF] dark:text-[#181715] hover:opacity-90 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {auditing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    <span>{auditing ? (isZh ? '正在体检…' : 'Auditing…') : (isZh ? '执行全库深度体检' : 'Run Full Self-Audit')}</span>
                  </button>
                </div>
              </div>

              {/* 4-Col Real Codebase KPI Strip */}
              {repoSummary && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: isZh ? '源码文件总数' : 'Source Files', val: repoSummary.totalFiles },
                    { label: isZh ? '有效代码总行数' : 'Total Lines', val: repoSummary.totalLines.toLocaleString() },
                    { label: isZh ? '后端 API 路由数' : 'API Routes', val: repoSummary.apiRoutesCount },
                    { label: isZh ? '自动化测试脚本' : 'Test Scripts', val: repoSummary.testScripts?.length || 0 },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4"
                    >
                      <div className="text-xs text-[var(--color-one-text-muted)]">{kpi.label}</div>
                      <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--color-one-text)]">
                        {kpi.val}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {verifyReport && (
                <div className="space-y-2 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">{isZh ? '最新验证结果' : 'Latest Verification Run'}</span>
                    <span className={verifyReport.passed ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                      {verifyReport.passed ? 'ALL PASSED' : 'ISSUES FOUND'} · {new Date(verifyReport.ranAt).toLocaleTimeString()}
                    </span>
                  </div>
                  {verifyReport.checks.map((c, idx) => (
                    <div key={idx} className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{c.name}</span>
                        <span className="font-mono tabular-nums text-[var(--color-one-text-muted)]">
                          {c.ok ? 'PASS' : `EXIT ${c.exitCode}`} · {c.durationMs} ms
                        </span>
                      </div>
                      {c.output && (
                        <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-[#0b1320] p-2.5 font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
                          {c.output}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Evolution Backlog */}
              <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[var(--color-one-text)]">
                    {isZh ? '待演进优化提案' : 'Self-Audit Proposals'}
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-[var(--color-one-text-dim)]">
                    {backlog.length}
                  </span>
                </div>
                {backlog.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--color-one-text-muted)]">
                    {isZh ? '点击右上角“执行全库深度体检”扫描项目现状并生成待优化列表。' : 'Click "Run Full Self-Audit" to scan the repository.'}
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--color-one-border)]">
                    {backlog.map((item) => (
                      <div key={item.proposalId} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                item.severity === 'high'
                                  ? 'text-rose-500'
                                  : item.severity === 'medium'
                                    ? 'text-amber-500'
                                    : 'text-sky-500'
                              }`}
                            >
                              {item.severity.toUpperCase()}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-[var(--color-one-text-muted)]">{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[var(--color-one-text)]">{item.title}</span>
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--color-one-text-muted)]">{item.evidence}</p>
                          <div className="font-mono text-[11px] text-[var(--color-one-text-dim)]">
                            {item.targetFiles.join(', ')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setGoal(item.suggestedGoal);
                            setTargetFilesInput(item.targetFiles.join(', '));
                            void handleStartRun(item.suggestedGoal, item.targetFiles, item.proposalId);
                          }}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--color-one-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--color-one-accent)] hover:bg-[var(--color-one-accent-soft)] cursor-pointer whitespace-nowrap"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>{isZh ? '交给 AI 自主处理' : 'Delegate to AI'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {subTab === 'explorer' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 lg:col-span-5">
                <div className="flex items-center gap-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setExplorerMode('files')}
                    className={`flex-1 rounded-lg px-2.5 py-1.5 font-medium cursor-pointer ${
                      explorerMode === 'files' ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-accent)]' : 'text-[var(--color-one-text-muted)]'
                    }`}
                  >
                    {isZh ? `源码文件 (${treeFiles.length})` : `Files (${treeFiles.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExplorerMode('routes')}
                    className={`flex-1 rounded-lg px-2.5 py-1.5 font-medium cursor-pointer ${
                      explorerMode === 'routes' ? 'bg-[var(--color-one-surface-elevated)] text-[var(--color-one-accent)]' : 'text-[var(--color-one-text-muted)]'
                    }`}
                  >
                    {isZh ? `API 接口 (${apiRoutes.length})` : `API Routes (${apiRoutes.length})`}
                  </button>
                </div>

                {/* Live Code Grep */}
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={codeSearchQuery}
                    onChange={(e) => setCodeSearchQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void handleCodeSearch(); }}
                    placeholder={isZh ? '全文检索符号或关键词 (grep)…' : 'Search symbol across repo…'}
                    className="h-9 flex-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-3 text-xs outline-none focus:border-[var(--color-one-accent)]"
                  />
                  <button
                    type="button"
                    disabled={searchingCode}
                    onClick={() => void handleCodeSearch()}
                    className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--color-one-border)] px-3 text-xs font-medium hover:border-[var(--color-one-accent)] cursor-pointer"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>{isZh ? '检索' : 'Grep'}</span>
                  </button>
                </div>

                {codeSearchHits.length > 0 && (
                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-2 text-xs">
                    <div className="flex items-center justify-between px-1 text-[11px] text-[var(--color-one-text-muted)]">
                      <span>{isZh ? `命中 ${codeSearchHits.length} 处` : `${codeSearchHits.length} hits`}</span>
                      <button type="button" onClick={() => setCodeSearchHits([])} className="hover:text-[var(--color-one-text)] cursor-pointer">
                        {isZh ? '清除' : 'Clear'}
                      </button>
                    </div>
                    {codeSearchHits.map((hit, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void handleOpenFile(hit.file, Math.max(1, hit.line - 20))}
                        className="w-full rounded-lg px-2 py-1 text-left font-mono text-[11px] hover:bg-[var(--color-one-accent-soft)] cursor-pointer"
                      >
                        <div className="text-[var(--color-one-accent)]">
                          {hit.file}:{hit.line}
                        </div>
                        <div className="truncate text-[var(--color-one-text-muted)]">{hit.text}</div>
                      </button>
                    ))}
                  </div>
                )}

                {explorerMode === 'files' ? (
                  <>
                    <input
                      type="text"
                      value={fileFilter}
                      onChange={(e) => setFileFilter(e.target.value)}
                      placeholder={isZh ? '按路径过滤文件…' : 'Filter file path…'}
                      className="h-8 w-full rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] px-2.5 text-xs outline-none"
                    />
                    <div className="max-h-[420px] space-y-1 overflow-y-auto pr-1 font-mono text-xs">
                      {filteredTreeFiles.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => void handleOpenFile(f.path, 1)}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            openedFile?.path === f.path
                              ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                              : 'hover:bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)]'
                          }`}
                        >
                          <span className="truncate">{f.path}</span>
                          <span className="ml-2 shrink-0 tabular-nums text-[11px] text-[var(--color-one-text-dim)]">
                            {f.lines}L
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="max-h-[460px] space-y-1 overflow-y-auto pr-1 font-mono text-xs">
                    {apiRoutes.map((rt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void handleOpenFile(rt.file, Math.max(1, rt.line - 10))}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                      >
                        <span className="truncate">
                          <span className="mr-1.5 text-[var(--color-one-accent)]">{rt.method}</span>
                          {rt.path}
                        </span>
                        <span className="shrink-0 tabular-nums text-[11px] text-[var(--color-one-text-dim)]">
                          {rt.file}:{rt.line}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Right Column: File Reader */}
              <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 lg:col-span-7">
                {loadingFile ? (
                  <div className="flex h-64 items-center justify-center text-xs text-[var(--color-one-text-muted)]">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    <span>{isZh ? '读取源码中…' : 'Reading file…'}</span>
                  </div>
                ) : !openedFile ? (
                  <div className="flex h-64 flex-col items-center justify-center text-center text-xs text-[var(--color-one-text-muted)]">
                    <FileCode2 className="mb-2 h-7 w-7 text-[var(--color-one-accent)]" />
                    <span>{isZh ? '从左侧选择任意文件或 API 路由查看沙盒内源码。' : 'Select any file or route on the left to inspect source code.'}</span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-one-border)] pb-2.5 text-xs">
                      <div>
                        <div className="font-mono font-semibold text-[var(--color-one-text)]">{openedFile.path}</div>
                        <div className="font-mono tabular-nums text-[11px] text-[var(--color-one-text-dim)]">
                          Lines {openedFile.startLine}-{openedFile.endLine} / {openedFile.totalLines}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {openedFile.startLine > 1 && (
                          <button
                            type="button"
                            onClick={() => void handleOpenFile(openedFile.path, Math.max(1, openedFile.startLine - 200))}
                            className="rounded-lg border border-[var(--color-one-border)] px-2.5 py-1 text-xs hover:border-[var(--color-one-accent)] cursor-pointer"
                          >
                            {isZh ? '上一页' : 'Prev'}
                          </button>
                        )}
                        {openedFile.endLine < openedFile.totalLines && (
                          <button
                            type="button"
                            onClick={() => void handleOpenFile(openedFile.path, openedFile.endLine + 1)}
                            className="rounded-lg border border-[var(--color-one-border)] px-2.5 py-1 text-xs hover:border-[var(--color-one-accent)] cursor-pointer"
                          >
                            {isZh ? '下一页' : 'Next'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setTargetFilesInput(openedFile.path);
                            setGoal(isZh ? `优化并增强 ${openedFile.path} 的结构、类型安全与异常处理` : `Enhance ${openedFile.path}`);
                            setSubTab('evolve');
                          }}
                          className="rounded-lg bg-[var(--color-one-accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--color-one-accent)] cursor-pointer"
                        >
                          {isZh ? '交给 AI 改造此文件' : 'Evolve This File'}
                        </button>
                      </div>
                    </div>
                    <pre className="max-h-[520px] overflow-auto rounded-xl bg-[#0b1320] p-3 font-mono text-[11px] leading-5 text-slate-200">
                      {openedFile.numberedContent}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}

          {subTab === 'snapshots' && (
            <div className="space-y-5">
              {/* GitHub & Live URLs Card */}
              {repoLinks && (
                <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-one-text)]">
                    <GitBranch className="h-4 w-4 text-[var(--color-one-accent)]" />
                    <span>{isZh ? '代码仓库与实时更新地址' : 'Repository & Deployment Addresses'}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3">
                      <div className="text-[var(--color-one-text-muted)]">{isZh ? 'GitHub 仓库主页' : 'GitHub Repository'}</div>
                      <a href={repoLinks.repoHome} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-mono text-[var(--color-one-accent)] hover:underline break-all">
                        {repoLinks.repoHome} <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </div>
                    <div className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3">
                      <div className="text-[var(--color-one-text-muted)]">{isZh ? 'Git 克隆与主分支' : 'Clone & Main Branch'}</div>
                      <div className="mt-1 font-mono text-[var(--color-one-text)] break-all">{repoLinks.cloneHttps}</div>
                      <a href={repoLinks.mainBranch} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 font-mono text-[var(--color-one-accent)] hover:underline break-all">
                        {repoLinks.mainBranch} <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </div>
                    <div className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3">
                      <div className="text-[var(--color-one-text-muted)]">{isZh ? '当前应用运行地址' : 'Live Application URL'}</div>
                      <div className="mt-1 font-mono text-[var(--color-one-text)] break-all">{repoLinks.currentAppUrl}</div>
                    </div>
                    <div className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3">
                      <div className="text-[var(--color-one-text-muted)]">{isZh ? '仓库同步脚本' : 'GitHub Sync Script'}</div>
                      <div className="mt-1 font-mono text-[var(--color-one-text)]">bash {repoLinks.syncScript}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Snapshots Table */}
              <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4 space-y-3">
                <h3 className="text-sm font-semibold text-[var(--color-one-text)]">
                  {isZh ? '原子变更快照与回滚记录' : 'Atomic File Snapshots & Rollback'}
                </h3>
                {snapshots.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--color-one-text-muted)]">
                    {isZh ? '尚未产生代码改动快照。每次自主应用补丁前都会在此生成可完整还原的备份快照。' : 'No snapshots created yet.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[var(--color-one-border)] text-[var(--color-one-text-muted)]">
                        <tr>
                          <th className="py-2 pr-3">{isZh ? '快照 ID' : 'Snapshot'}</th>
                          <th className="py-2 pr-3">{isZh ? '变更摘要' : 'Summary'}</th>
                          <th className="py-2 pr-3">{isZh ? '涉及文件' : 'Files'}</th>
                          <th className="py-2 pr-3">{isZh ? '状态' : 'Status'}</th>
                          <th className="py-2 text-right">{isZh ? '操作' : 'Action'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-one-border)]">
                        {snapshots.map((snap) => (
                          <tr key={snap.snapshotId}>
                            <td className="py-2.5 pr-3 font-mono text-[11px]">{snap.snapshotId}</td>
                            <td className="py-2.5 pr-3">{snap.summary}</td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--color-one-text-muted)]">
                              {snap.files.map((f) => f.path).join(', ')}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={snap.status === 'active' ? 'text-emerald-500 font-medium' : 'text-amber-500 font-medium'}>
                                {snap.status === 'active' ? (isZh ? '生效中' : 'Active') : (isZh ? '已回滚' : 'Restored')}
                              </span>
                            </td>
                            <td className="py-2.5 text-right">
                              {snap.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={rollingBackId === snap.snapshotId}
                                  onClick={() => void handleRollback(snap.snapshotId)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 px-2.5 py-1 text-xs font-medium text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  <span>{isZh ? '回滚' : 'Rollback'}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

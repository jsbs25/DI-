import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  Cpu,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  dedupAgentMemories,
  deleteAgentMemory,
  deleteWorkspaceFile,
  exportAgentMemories,
  getAgentMemoryStatus,
  getBrowserCapabilities,
  getSecurityAudit,
  getSecurityMatrix,
  getSecurityStatus,
  getToolsHealth,
  getWorkspaceUsage,
  listAgentMemories,
  listWorkspaceFiles,
  listWorkspaceJobs,
  pickArray,
  readWorkspaceFile,
  setEmergencyStop,
  writeWorkspaceFile,
} from './agentWorkspaceApi.ts';

interface FallbackMemoryItem {
  id: string;
  category: string;
  summary: string;
}

interface MuseCloudVmSurfaceProps {
  isZh: boolean;
  isBoss: boolean;
  fallbackMemories: FallbackMemoryItem[];
  onOpenLiveBrowser: () => void;
  onOpenStudio: (tab?: 'tools' | 'traces' | 'health') => void;
  onOpenMiniComputer: () => void;
  onDeleteFallbackMemory?: (id: string) => void;
}

type VmTab = 'vm' | 'sentinel' | 'memory';

function formatBytes(v: any): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(v: any): string {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const MuseCloudVmSurface: React.FC<MuseCloudVmSurfaceProps> = ({
  isZh,
  isBoss,
  fallbackMemories,
  onOpenLiveBrowser,
  onOpenStudio,
  onOpenMiniComputer,
  onDeleteFallbackMemory,
}) => {
  const [tab, setTab] = useState<VmTab>('vm');
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);

  // Secure VM Workspace & Browser
  const [files, setFiles] = useState<any[]>([]);
  const [usageInfo, setUsageInfo] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [browserCaps, setBrowserCaps] = useState<any>(null);
  const [selectedFile, setSelectedFile] = useState<{ path: string; content: string } | null>(null);
  const [newFilePath, setNewFilePath] = useState('');
  const [newFileBody, setNewFileBody] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  // Sentinel Gatekeeper
  const [secStatus, setSecStatus] = useState<any>(null);
  const [secMatrix, setSecMatrix] = useState<any>(null);
  const [auditItems, setAuditItems] = useState<any[]>([]);
  const [toolsHealth, setToolsHealth] = useState<any>(null);
  const [togglingStop, setTogglingStop] = useState(false);

  // Active Memory
  const [memStatus, setMemStatus] = useState<any>(null);
  const [memItems, setMemItems] = useState<any[]>([]);
  const [memQuery, setMemQuery] = useState('');
  const [memNote, setMemNote] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        filesRes,
        usageRes,
        jobsRes,
        browserRes,
        secStatusRes,
        secMatrixRes,
        auditRes,
        toolsRes,
        memStatusRes,
        memListRes,
      ] = await Promise.all([
        listWorkspaceFiles('', true),
        getWorkspaceUsage(),
        listWorkspaceJobs(),
        getBrowserCapabilities(),
        getSecurityStatus(),
        getSecurityMatrix(),
        getSecurityAudit(30),
        getToolsHealth(),
        getAgentMemoryStatus(),
        listAgentMemories({ q: memQuery.trim() || undefined }),
      ]);

      const unauth = [filesRes, secStatusRes].every((r) => r.status === 401);
      setAuthNeeded(unauth);

      if (filesRes.ok) setFiles(pickArray(filesRes.data, ['files']));
      if (usageRes.ok) setUsageInfo(usageRes.data?.usage || usageRes.data);
      if (jobsRes.ok) setJobs(pickArray(jobsRes.data, ['jobs']));
      if (browserRes.ok) setBrowserCaps(browserRes.data);
      if (secStatusRes.ok) setSecStatus(secStatusRes.data);
      if (secMatrixRes.ok) setSecMatrix(secMatrixRes.data);
      if (auditRes.ok) setAuditItems(pickArray(auditRes.data, ['items', 'logs', 'audit']));
      if (toolsRes.ok) setToolsHealth(toolsRes.data);
      if (memStatusRes.ok) setMemStatus(memStatusRes.data);
      if (memListRes.ok) {
        setMemItems(pickArray(memListRes.data, ['items', 'memories']));
      }
    } finally {
      setLoading(false);
    }
  }, [memQuery]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenFile = async (relPath: string) => {
    const res = await readWorkspaceFile(relPath);
    if (res.ok && res.data) {
      setSelectedFile({
        path: relPath,
        content: typeof res.data.content === 'string' ? res.data.content : JSON.stringify(res.data, null, 2),
      });
    }
  };

  const handleSaveFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const path = newFilePath.trim();
    if (!path || savingFile) return;
    setSavingFile(true);
    try {
      const res = await writeWorkspaceFile(path, newFileBody);
      if (res.ok) {
        setNewFilePath('');
        setNewFileBody('');
        await loadAll();
      }
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeleteFile = async (relPath: string) => {
    await deleteWorkspaceFile(relPath);
    if (selectedFile?.path === relPath) setSelectedFile(null);
    await loadAll();
  };

  const handleToggleEmergencyStop = async () => {
    if (!isBoss || togglingStop) return;
    setTogglingStop(true);
    try {
      const next = !Boolean(secStatus?.emergencyStopped);
      const res = await setEmergencyStop(next);
      if (res.ok) {
        setSecStatus((prev: any) => ({ ...(prev || {}), emergencyStopped: next }));
      }
    } finally {
      setTogglingStop(false);
    }
  };

  const handleDeleteMemory = async (id: string, isFallback: boolean) => {
    if (isFallback) {
      onDeleteFallbackMemory?.(id);
      return;
    }
    const res = await deleteAgentMemory(id);
    if (res.ok) {
      setMemItems((prev) => prev.filter((m) => m.id !== id));
    }
  };

  const handleDedupMemories = async () => {
    const res = await dedupAgentMemories(false);
    if (res.ok) {
      setMemNote(isZh ? '已完成语义去重与记忆清理。' : 'Memory deduplication completed.');
      await loadAll();
    }
  };

  const handleExportMemories = async () => {
    const res = await exportAgentMemories();
    if (!res.ok || !res.data) return;
    try {
      const blob = new Blob([JSON.stringify(res.data.export || res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `one-ai-memory-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {}
  };

  const effectiveMemories = memItems.length > 0 ? memItems : fallbackMemories;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[920px] space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--i2-border)] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--i2-text-tertiary)]">
              <Shield className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '隔离执行层 · Secure VM & Sentinel' : 'Isolated Execution · Secure VM & Sentinel'}</span>
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? '云端电脑、哨兵安全与主动记忆' : 'Cloud VM, Sentinel & Active Memory'}
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">
              {isZh
                ? '透明查看 ONE AI 的隔离云端工作区、云浏览器能力、Sentinel 权限与审计日志，以及它记住了你的哪些偏好。'
                : 'Inspect your isolated cloud workspace, Sentinel permission boundaries & audit logs, and transparent active memory.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenLiveBrowser}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[12.5px] font-medium text-[var(--i2-text)] hover:border-[var(--i2-border-strong)] cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '打开云浏览器' : 'Live Browser'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenStudio('tools')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12.5px] font-medium text-white hover:opacity-90 cursor-pointer"
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{isZh ? '工具与追踪 ⌘.' : 'Studio ⌘.'}</span>
            </button>
          </div>
        </header>

        {/* Sub-Nav Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--i2-border)] pb-3">
          {(
            [
              { id: 'vm', label: isZh ? '云端电脑与文件' : 'Cloud VM & Files', icon: HardDrive },
              { id: 'sentinel', label: isZh ? 'Sentinel 安全哨兵' : 'Sentinel & Audit', icon: ShieldCheck },
              { id: 'memory', label: isZh ? `主动记忆 (${effectiveMemories.length})` : `Active Memory (${effectiveMemories.length})`, icon: Brain },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--i2-gray-900)] text-white'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => void loadAll()}
            className="ml-auto inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-[12px] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '刷新' : 'Refresh'}</span>
          </button>
        </div>

        {/* TAB 1: Cloud Secure VM Workspace & Browser */}
        {tab === 'vm' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '隔离工作区文件' : 'Workspace Files'}</div>
                <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
                  {files.length}
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--i2-text-secondary)]">
                  {usageInfo ? `${isZh ? '已用 ' : 'Used '}${formatBytes(usageInfo.usedBytes ?? usageInfo.bytes)}` : isZh ? '按账号隔离存储' : 'Per-user isolated storage'}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '容器命令记录' : 'Container Jobs'}</div>
                <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
                  {jobs.length}
                </div>
                <button
                  type="button"
                  onClick={onOpenMiniComputer}
                  className="mt-1 text-[11.5px] font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
                >
                  {isZh ? '展开小电脑画布 →' : 'Open Mini Computer →'}
                </button>
              </div>
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '云端真浏览器' : 'Visual Cloud Browser'}</div>
                <div className="mt-1 text-[15px] font-semibold text-[var(--i2-text)]">
                  {browserCaps?.playwright ? (isZh ? 'Chromium 就绪' : 'Chromium Ready') : isZh ? '代理浏览器在线' : 'Proxy Browser Live'}
                </div>
                <button
                  type="button"
                  onClick={onOpenLiveBrowser}
                  className="mt-1 text-[11.5px] font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
                >
                  {isZh ? '切入双栏浏览 →' : 'Launch Split View →'}
                </button>
              </div>
            </div>

            {authNeeded ? (
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5 text-[13px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '登录后即可读写你的云端隔离工作区文件与查看命令执行日志。'
                  : 'Sign in to inspect and edit files in your isolated cloud workspace.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* File Tree + Quick Create */}
                <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--i2-text)]">
                      <FolderOpen className="h-4 w-4 text-[var(--i2-brand)]" />
                      <span>{isZh ? '云端工作区文件' : 'Cloud VM Files'}</span>
                    </span>
                  </div>

                  {files.length === 0 ? (
                    <div className="py-5 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                      {isZh ? '工作区还是空的，可在下方新建文件或让 ONE AI 自动写入。' : 'Workspace is empty.'}
                    </div>
                  ) : (
                    <div className="max-h-[240px] divide-y divide-[var(--i2-border)] overflow-y-auto">
                      {files.map((f) => {
                        const p = f.path || f.name;
                        const active = selectedFile?.path === p;
                        return (
                          <div
                            key={p}
                            className={`flex items-center justify-between gap-2 py-2 ${active ? 'text-[var(--i2-brand)]' : ''}`}
                          >
                            <button
                              type="button"
                              onClick={() => void handleOpenFile(p)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-[12.5px] hover:text-[var(--i2-text)] cursor-pointer"
                            >
                              <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              <span className="truncate font-mono">{p}</span>
                            </button>
                            <span className="shrink-0 font-mono text-[11px] text-[var(--i2-text-tertiary)] tabular-nums">
                              {formatBytes(f.size)}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteFile(p)}
                              aria-label={isZh ? '删除文件' : 'Delete file'}
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--i2-text-tertiary)] hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <form onSubmit={(e) => void handleSaveFile(e)} className="space-y-2 border-t border-[var(--i2-border)] pt-3">
                    <input
                      type="text"
                      value={newFilePath}
                      onChange={(e) => setNewFilePath(e.target.value)}
                      placeholder={isZh ? '新建文件路径，例如：notes/today.md' : 'New file path, e.g. notes/today.md'}
                      className="h-8 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 font-mono text-[12px] text-[var(--i2-text)] outline-none"
                    />
                    <textarea
                      rows={2}
                      value={newFileBody}
                      onChange={(e) => setNewFileBody(e.target.value)}
                      placeholder={isZh ? '文件内容…' : 'File content…'}
                      className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--i2-text)] outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!newFilePath.trim() || savingFile}
                      className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--i2-gray-900)] px-3 text-[12px] font-medium text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isZh ? '写入云端工作区' : 'Write File'}</span>
                    </button>
                  </form>
                </div>

                {/* File Preview & Recent Command Jobs */}
                <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--i2-text)]">
                      <Terminal className="h-4 w-4 text-[var(--i2-brand)]" />
                      <span>{selectedFile ? selectedFile.path : isZh ? '最近容器执行记录' : 'Recent Container Jobs'}</span>
                    </span>
                    {selectedFile && (
                      <button
                        type="button"
                        onClick={() => setSelectedFile(null)}
                        className="text-[11.5px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
                      >
                        {isZh ? '关闭预览' : 'Close'}
                      </button>
                    )}
                  </div>

                  {selectedFile ? (
                    <pre className="max-h-[340px] overflow-auto rounded-xl bg-[#17191C] p-3.5 font-mono text-[12px] leading-5 text-[#F1F2F3]">
                      <code>{selectedFile.content}</code>
                    </pre>
                  ) : jobs.length === 0 ? (
                    <div className="py-8 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                      {isZh ? '暂无容器命令运行记录。点击左侧任意文件可立即预览内容。' : 'No container runs yet. Select any file on the left to inspect.'}
                    </div>
                  ) : (
                    <div className="max-h-[320px] space-y-2 overflow-y-auto">
                      {jobs.slice(0, 10).map((j, idx) => (
                        <div key={j.id || idx} className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] p-2.5 text-[12px]">
                          <div className="flex items-center justify-between gap-2 font-mono">
                            <span className="truncate font-medium text-[var(--i2-text)]">
                              {j.cmd} {Array.isArray(j.args) ? j.args.join(' ') : ''}
                            </span>
                            <span className={j.exitCode === 0 ? 'text-emerald-600' : 'text-amber-600'}>
                              exit {j.exitCode ?? '—'}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[10.5px] text-[var(--i2-text-tertiary)]">
                            {formatTime(j.startedAt || j.createdAt)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Sentinel Security Supervisor & Action Audit Log */}
        {tab === 'sentinel' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5">
              <div className="flex items-start gap-3">
                <ShieldCheck
                  className={`mt-0.5 h-5 w-5 shrink-0 ${
                    secStatus?.emergencyStopped ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                />
                <div>
                  <div className="text-[14.5px] font-semibold text-[var(--i2-text)]">
                    {secStatus?.emergencyStopped
                      ? isZh ? 'Sentinel 紧急刹车已触发（所有工具暂停）' : 'Sentinel Emergency Stop Active'
                      : isZh ? 'Sentinel 安全哨兵正常运行中' : 'Sentinel Gatekeeper Active'}
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[var(--i2-text-secondary)]">
                    {toolsHealth
                      ? isZh
                        ? `已纳管 ${toolsHealth.total || 0} 个真实工具（健康 ${toolsHealth.healthy || 0}），敏感外发与写操作均受双重确认门保护。`
                        : `${toolsHealth.healthy || 0}/${toolsHealth.total || 0} real tools healthy under Sentinel approval gates.`
                      : isZh
                        ? '所有外部调用、写文件与敏感动作均受权限分级与人类确认门保护。'
                        : 'All external tool actions are governed by tiered permissions and human-in-the-loop approvals.'}
                  </p>
                </div>
              </div>
              {isBoss && (
                <button
                  type="button"
                  disabled={togglingStop}
                  onClick={() => void handleToggleEmergencyStop()}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-medium cursor-pointer ${
                    secStatus?.emergencyStopped
                      ? 'bg-emerald-600 text-white'
                      : 'border border-rose-500/40 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>
                    {secStatus?.emergencyStopped
                      ? isZh ? '解除紧急停止' : 'Resume Tools'
                      : isZh ? 'Boss 紧急停止' : 'Emergency Stop'}
                  </span>
                </button>
              )}
            </div>

            {secMatrix?.tiers && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(Array.isArray(secMatrix.tiers) ? secMatrix.tiers : Object.values(secMatrix.tiers)).slice(0, 3).map((tier: any, idx: number) => (
                  <div key={tier.id || idx} className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3.5">
                    <div className="text-[12.5px] font-semibold text-[var(--i2-text)]">
                      {tier.labelZh || tier.name || tier.id}
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--i2-text-secondary)]">
                      {tier.descZh || tier.description || ''}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                  {isZh ? '操作审计日志 · Sentinel Audit Log' : 'Sentinel Action Audit Log'}
                </h2>
                <button
                  type="button"
                  onClick={() => onOpenStudio('traces')}
                  className="text-[12px] font-medium text-[var(--i2-brand)] hover:underline cursor-pointer"
                >
                  {isZh ? '查看执行追踪瀑布 →' : 'Open Trace Waterfall →'}
                </button>
              </div>

              {auditItems.length === 0 ? (
                <div className="py-6 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                  {authNeeded
                    ? isZh ? '登录后可查看专属于你的 Sentinel 审计轨迹。' : 'Sign in to inspect your Sentinel audit log.'
                    : isZh ? '暂无安全审计记录。' : 'No audit entries yet.'}
                </div>
              ) : (
                <div className="divide-y divide-[var(--i2-border)]">
                  {auditItems.slice(0, 20).map((it, idx) => (
                    <div key={it.id || idx} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12.5px]">
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-medium text-[var(--i2-text)]">{it.action || it.tool}</span>
                        {it.target && (
                          <span className="ml-2 text-[var(--i2-text-secondary)]">{String(it.target).slice(0, 60)}</span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                        <span className={it.result === 'denied' ? 'text-rose-600' : 'text-emerald-600'}>
                          {it.result || 'ok'}
                        </span>
                        <span className="text-[var(--i2-text-tertiary)]">{formatTime(it.createdAt || it.created_at)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Active Memory Transparency & Hygiene */}
        {tab === 'memory' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
                <input
                  type="text"
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  placeholder={isZh ? '检索 ONE AI 记住的偏好、目标与背景…' : 'Search what ONE AI remembers about you…'}
                  className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] pl-9 pr-3 text-[13px] text-[var(--i2-text)] outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDedupMemories()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? '智能去重' : 'Dedup'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportMemories()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[12px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '导出 JSON' : 'Export'}</span>
                </button>
              </div>
            </div>

            {memNote && (
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3.5 py-2 text-[12.5px] text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                <span>{memNote}</span>
              </div>
            )}

            {memStatus && (
              <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">
                {isZh
                  ? `语义向量记忆：${memStatus.semanticMemoryEnabled ? '已开启' : '词面模式'} · 当前共 ${effectiveMemories.length} 条有效记忆`
                  : `Semantic vector memory: ${memStatus.semanticMemoryEnabled ? 'Active' : 'Lexical'} · ${effectiveMemories.length} active memories`}
              </div>
            )}

            {effectiveMemories.length === 0 ? (
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center text-[13px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '暂无长期记忆。在对话里说「记住我偏好…」或持续交流，ONE AI 会自动提炼并在这里透明展示。'
                  : 'No saved memories yet — say "Remember that I…" in chat and inspect them here anytime.'}
              </div>
            ) : (
              <div className="space-y-2">
                {effectiveMemories.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="mr-2 rounded-md bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--i2-text-secondary)]">
                        {m.category || 'fact'}
                      </span>
                      <span className="text-[13.5px] leading-relaxed text-[var(--i2-text)]">{m.summary}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(String(m.id), memItems.length === 0)}
                      aria-label={isZh ? '归档记忆' : 'Archive memory'}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

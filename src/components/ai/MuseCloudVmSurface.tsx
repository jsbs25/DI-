import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Camera,
  Check,
  Cpu,
  Download,
  Edit3,
  FileCode2,
  FolderOpen,
  Globe,
  HardDrive,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  captureBrowserScreenshot,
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
  listBrowserTasks,
  listWorkspaceFiles,
  listWorkspaceJobs,
  pickArray,
  readWorkspaceFile,
  runWorkspaceCommand,
  setEmergencyStop,
  updateAgentMemory,
  writeWorkspaceFile,
} from './agentWorkspaceApi.ts';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../utils/aiProfile.ts';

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
  onMemoriesChanged?: () => void;
  onDeleteFallbackMemory?: (id: string) => void;
}

type VmTab = 'vm' | 'browser' | 'sentinel' | 'memory';

interface TerminalEntry {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs?: number;
  backend?: string;
  error?: string;
}

const MEMORY_CATEGORIES: Array<{ id: string; zh: string; en: string }> = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'goal', zh: '目标', en: 'Goal' },
  { id: 'project', zh: '项目', en: 'Project' },
  { id: 'preference', zh: '偏好', en: 'Pref' },
  { id: 'habit', zh: '习惯', en: 'Habit' },
  { id: 'decision', zh: '决策', en: 'Decision' },
  { id: 'fact', zh: '背景', en: 'Fact' },
  { id: 'relationship', zh: '关系', en: 'Relation' },
];

const QUICK_VM_COMMANDS = [
  { label: 'ls -la', cmd: 'ls', args: ['-la'] },
  { label: 'pwd', cmd: 'pwd', args: [] },
  { label: 'date', cmd: 'date', args: [] },
  { label: 'python3 --version', cmd: 'python3', args: ['--version'] },
  { label: 'npm --version', cmd: 'npm', args: ['--version'] },
];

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

/** Parse a command string into argv tokens without invoking a shell. */
function tokenizeCommand(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

export const MuseCloudVmSurface: React.FC<MuseCloudVmSurfaceProps> = ({
  isZh,
  isBoss,
  fallbackMemories,
  onOpenLiveBrowser,
  onOpenStudio,
  onOpenMiniComputer,
  onMemoriesChanged,
  onDeleteFallbackMemory,
}) => {
  const [tab, setTab] = useState<VmTab>('vm');
  const [loading, setLoading] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);

  // Cloud VM Files + Live Editor + Interactive Terminal
  const [files, setFiles] = useState<any[]>([]);
  const [usageInfo, setUsageInfo] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [selectedFile, setSelectedFile] = useState<{ path: string; content: string; dirty: boolean } | null>(null);
  const [savingSelected, setSavingSelected] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [newFileBody, setNewFileBody] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [vmNotice, setVmNotice] = useState<string | null>(null);
  const [cmdInput, setCmdInput] = useState('');
  const [runningCmd, setRunningCmd] = useState(false);
  const [terminalLog, setTerminalLog] = useState<TerminalEntry[]>([]);

  // Cloud Headless Browser & Tasks
  const [browserCaps, setBrowserCaps] = useState<any>(null);
  const [browserTasks, setBrowserTasks] = useState<any[]>([]);
  const [shotUrl, setShotUrl] = useState('https://example.com');
  const [capturingShot, setCapturingShot] = useState(false);
  const [shotResult, setShotResult] = useState<{ url: string; imageBase64?: string; reason?: string } | null>(null);

  // Sentinel Gatekeeper
  const [secStatus, setSecStatus] = useState<any>(null);
  const [secMatrix, setSecMatrix] = useState<any>(null);
  const [auditItems, setAuditItems] = useState<any[]>([]);
  const [toolsHealth, setToolsHealth] = useState<any>(null);
  const [togglingStop, setTogglingStop] = useState(false);

  // Active Memory Full CRUD
  const [memStatus, setMemStatus] = useState<any>(null);
  const [memItems, setMemItems] = useState<any[]>([]);
  const [memQuery, setMemQuery] = useState('');
  const [memCategoryFilter, setMemCategoryFilter] = useState('all');
  const [newMemCategory, setNewMemCategory] = useState('preference');
  const [newMemSummary, setNewMemSummary] = useState('');
  const [addingMem, setAddingMem] = useState(false);
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemText, setEditingMemText] = useState('');
  const [memNote, setMemNote] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        filesRes,
        usageRes,
        jobsRes,
        browserRes,
        browserTasksRes,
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
        listBrowserTasks(),
        getSecurityStatus(),
        getSecurityMatrix(),
        getSecurityAudit(30),
        getToolsHealth(),
        getAgentMemoryStatus(),
        listAgentMemories({
          q: memQuery.trim() || undefined,
          category: memCategoryFilter !== 'all' ? memCategoryFilter : undefined,
        }),
      ]);

      const unauth = [filesRes, secStatusRes].every((r) => r.status === 401);
      setAuthNeeded(unauth);

      if (filesRes.ok) setFiles(pickArray(filesRes.data, ['files']));
      if (usageRes.ok) setUsageInfo(usageRes.data?.usage || usageRes.data);
      if (jobsRes.ok) setJobs(pickArray(jobsRes.data, ['jobs']));
      if (browserRes.ok) setBrowserCaps(browserRes.data);
      if (browserTasksRes.ok) setBrowserTasks(pickArray(browserTasksRes.data, ['tasks']));
      if (secStatusRes.ok) setSecStatus(secStatusRes.data);
      if (secMatrixRes.ok) setSecMatrix(secMatrixRes.data);
      if (auditRes.ok) setAuditItems(pickArray(auditRes.data, ['items', 'logs', 'audit']));
      if (toolsRes.ok) setToolsHealth(toolsRes.data);
      if (memStatusRes.ok) setMemStatus(memStatusRes.data);
      if (memListRes.ok) setMemItems(pickArray(memListRes.data, ['items', 'memories']));
    } finally {
      setLoading(false);
    }
  }, [memQuery, memCategoryFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenFile = async (relPath: string) => {
    const res = await readWorkspaceFile(relPath);
    if (res.ok && res.data) {
      setSelectedFile({
        path: relPath,
        content: typeof res.data.content === 'string' ? res.data.content : JSON.stringify(res.data, null, 2),
        dirty: false,
      });
    } else {
      setVmNotice(res.error || (isZh ? '读取文件失败' : 'Failed to read file'));
    }
  };

  const handleSaveSelectedFile = async () => {
    if (!selectedFile || savingSelected) return;
    setSavingSelected(true);
    setVmNotice(null);
    try {
      const res = await writeWorkspaceFile(selectedFile.path, selectedFile.content);
      if (res.ok) {
        setSelectedFile((prev) => (prev ? { ...prev, dirty: false } : prev));
        setVmNotice(isZh ? `已保存 ${selectedFile.path}` : `Saved ${selectedFile.path}`);
        await loadAll();
      } else {
        setVmNotice(res.error || (isZh ? '保存失败' : 'Save failed'));
      }
    } finally {
      setSavingSelected(false);
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const path = newFilePath.trim();
    if (!path || savingFile) return;
    setSavingFile(true);
    setVmNotice(null);
    try {
      const res = await writeWorkspaceFile(path, newFileBody);
      if (res.ok) {
        setNewFilePath('');
        setNewFileBody('');
        setSelectedFile({ path, content: newFileBody, dirty: false });
        setVmNotice(isZh ? `已写入 ${path}` : `Created ${path}`);
        await loadAll();
      } else {
        setVmNotice(res.error || (isZh ? '写入文件失败' : 'Failed to create file'));
      }
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeleteFile = async (relPath: string) => {
    const res = await deleteWorkspaceFile(relPath);
    if (res.ok) {
      if (selectedFile?.path === relPath) setSelectedFile(null);
      await loadAll();
    }
  };

  const executeVmCommand = async (cmd: string, args: string[]) => {
    if (!cmd || runningCmd) return;
    setRunningCmd(true);
    const label = [cmd, ...args].join(' ');
    try {
      const res = await runWorkspaceCommand(cmd, args, 30000);
      const entry: TerminalEntry = {
        id: `cmd_${Date.now().toString(36)}`,
        command: label,
        stdout: res.ok ? String(res.data?.stdout || '') : '',
        stderr: res.ok ? String(res.data?.stderr || '') : '',
        exitCode: res.ok ? (res.data?.exitCode ?? 0) : null,
        durationMs: res.data?.durationMs,
        backend: res.data?.backend,
        error: res.ok ? undefined : res.error || (isZh ? '命令执行被拒绝或失败' : 'Command failed'),
      };
      setTerminalLog((prev) => [entry, ...prev].slice(0, 12));
      if (res.ok) void loadAll();
    } finally {
      setRunningCmd(false);
    }
  };

  const handleSubmitTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    const tokens = tokenizeCommand(cmdInput.trim());
    if (tokens.length === 0) return;
    setCmdInput('');
    await executeVmCommand(tokens[0], tokens.slice(1));
  };

  const handleCaptureScreenshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = shotUrl.trim();
    if (!/^https?:\/\//i.test(clean) || capturingShot) return;
    setCapturingShot(true);
    setShotResult(null);
    try {
      const res = await captureBrowserScreenshot(clean);
      if (!res.ok) {
        setShotResult({ url: clean, reason: res.error || (isZh ? '截图请求失败' : 'Screenshot request failed') });
      } else if (res.data?.available && res.data?.imageBase64) {
        setShotResult({ url: res.data.url || clean, imageBase64: res.data.imageBase64 });
        void loadAll();
      } else {
        setShotResult({
          url: clean,
          reason: res.data?.reason || (isZh ? '当前环境未启用无头 Chromium，可直接点击右上角使用双栏实时浏览器。' : 'Headless Chromium unavailable on this host — use the Split Live Browser instead.'),
        });
      }
    } finally {
      setCapturingShot(false);
    }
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

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const summary = newMemSummary.trim();
    if (!summary || addingMem) return;
    setAddingMem(true);
    setMemNote(null);
    try {
      const res = await fetch('/api/ai/memories', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
        body: JSON.stringify({
          summary,
          category: newMemCategory,
          importance: 8,
          profileKey: getAiProfileKey(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setNewMemSummary('');
        setMemNote(isZh ? '已写入长期主动记忆。' : 'Saved to active memory.');
        onMemoriesChanged?.();
        await loadAll();
      } else {
        setMemNote(data?.error || (isZh ? '保存记忆失败' : 'Could not save memory'));
      }
    } finally {
      setAddingMem(false);
    }
  };

  const handleSaveEditMemory = async (id: string, isFallback: boolean) => {
    const clean = editingMemText.trim();
    if (!clean) return;
    let ok = false;
    if (!isFallback) {
      const res = await updateAgentMemory(id, { summary: clean });
      ok = res.ok;
    }
    if (!ok) {
      const res = await fetch(`/api/ai/memories/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...aiMemoryTokenHeaders() },
        body: JSON.stringify({ summary: clean, profileKey: getAiProfileKey() }),
      });
      ok = res.ok;
    }
    if (ok) {
      setEditingMemId(null);
      setMemNote(isZh ? '已更新记忆内容。' : 'Memory updated.');
      onMemoriesChanged?.();
      await loadAll();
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
      onMemoriesChanged?.();
    }
  };

  const handleDedupMemories = async () => {
    const res = await dedupAgentMemories(false);
    if (res.ok) {
      setMemNote(isZh ? '已完成语义去重与记忆清理。' : 'Memory deduplication completed.');
      onMemoriesChanged?.();
      await loadAll();
    }
  };

  const handleExportMemories = async () => {
    const res = await exportAgentMemories();
    const payload = res.ok && res.data ? res.data.export || res.data : effectiveMemories;
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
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

  const effectiveMemories = useMemo(() => {
    const base = memItems.length > 0 ? memItems : fallbackMemories;
    return base.filter((m) => {
      if (memCategoryFilter !== 'all' && m.category !== memCategoryFilter) return false;
      if (memQuery.trim() && !String(m.summary || '').toLowerCase().includes(memQuery.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [memItems, fallbackMemories, memCategoryFilter, memQuery]);

  const canRunSelectedAsNode = Boolean(selectedFile && /\.(js|mjs|cjs)$/i.test(selectedFile.path));

  return (
    <div className="one-ai-surface one-ai-cloud-surface min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[960px] space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--i2-border)] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--i2-text-tertiary)]">
              <Shield className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '隔离执行层 · Secure VM & Sentinel' : 'Isolated Execution · Secure VM & Sentinel'}</span>
            </div>
            <h1 className="mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--i2-text)]">
              {isZh ? '云端电脑、云浏览器、哨兵安全与主动记忆' : 'Cloud VM, Browser, Sentinel & Memory'}
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--i2-text-secondary)]">
              {isZh
                ? '直接在隔离云端工作区读写文件与运行脚本、调用无头云浏览器截图、审阅 Sentinel 审计轨迹，并透明管理全部长期记忆。'
                : 'Edit & execute scripts in your isolated Cloud VM, capture headless browser snapshots, inspect Sentinel audit logs, and manage active memory.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenLiveBrowser}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[12.5px] font-medium text-[var(--i2-text)] hover:border-[var(--i2-border-strong)] cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '打开双栏浏览器' : 'Live Browser'}</span>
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
              { id: 'vm', label: isZh ? '云端电脑与终端' : 'Cloud VM & Terminal', icon: HardDrive },
              { id: 'browser', label: isZh ? '云端浏览器' : 'Cloud Browser', icon: Globe },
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

        {/* TAB 1: Cloud Secure VM Workspace + Live Editor + Interactive Terminal */}
        {tab === 'vm' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '隔离工作区文件' : 'Workspace Files'}</div>
                <div className="mt-1 font-mono text-[20px] font-semibold tabular-nums text-[var(--i2-text)]">
                  {files.length}
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--i2-text-secondary)]">
                  {usageInfo ? `${isZh ? '已用 ' : 'Used '}${formatBytes(usageInfo.usedBytes ?? usageInfo.bytes)}` : isZh ? '按账号严格隔离' : 'Per-user isolated storage'}
                </div>
              </div>
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '沙盒命令记录' : 'Sandbox Runs'}</div>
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
                <div className="text-[11.5px] text-[var(--i2-text-tertiary)]">{isZh ? '受控命令白名单' : 'Sandboxed Exec'}</div>
                <div className="mt-1 text-[14.5px] font-semibold text-[var(--i2-text)]">
                  node · npm · git · ls
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--i2-text-secondary)]">
                  {isZh ? '无 shell 注入风险 · 零密钥环境变量' : 'No shell injection · zero secret env'}
                </div>
              </div>
            </div>

            {vmNotice && (
              <div className="rounded-xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface)] px-3.5 py-2 text-[12.5px] text-[var(--i2-text)]">
                {vmNotice}
              </div>
            )}

            {authNeeded ? (
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-5 text-[13px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '登录后即可读写你的云端隔离工作区文件，并在受控终端中直接运行 Node.js 脚本与检查命令。'
                  : 'Sign in to read/write isolated Cloud VM files and execute sandboxed commands.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* File Explorer + Create */}
                  <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--i2-text)]">
                        <FolderOpen className="h-4 w-4 text-[var(--i2-brand)]" />
                        <span>{isZh ? '工作区文件树' : 'Cloud VM Files'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                        {files.length} {isZh ? '项' : 'items'}
                      </span>
                    </div>

                    {files.length === 0 ? (
                      <div className="py-5 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                        {isZh ? '工作区还是空的，可在下方新建 .js / .md 文件或让 ONE AI 自动写入。' : 'Workspace is empty.'}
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

                    <form onSubmit={(e) => void handleCreateFile(e)} className="space-y-2 border-t border-[var(--i2-border)] pt-3">
                      <input
                        type="text"
                        value={newFilePath}
                        onChange={(e) => setNewFilePath(e.target.value)}
                        placeholder={isZh ? '新建文件，例如：hello.mjs 或 notes/today.md' : 'New file, e.g. hello.mjs'}
                        className="h-8 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 font-mono text-[12px] text-[var(--i2-text)] outline-none"
                      />
                      <textarea
                        rows={2}
                        value={newFileBody}
                        onChange={(e) => setNewFileBody(e.target.value)}
                        placeholder={isZh ? '输入代码或文本内容…' : 'File content…'}
                        className="w-full resize-none rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--i2-text)] outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newFilePath.trim() || savingFile}
                        className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--i2-gray-900)] px-3 text-[12px] font-medium text-white disabled:opacity-40 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isZh ? '写入工作区' : 'Create File'}</span>
                      </button>
                    </form>
                  </div>

                  {/* Live Editable File Editor + 1-Click Sandbox Run */}
                  <div className="flex flex-col space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-[var(--i2-text)]">
                        <FileCode2 className="h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
                        <span className="truncate font-mono">
                          {selectedFile ? selectedFile.path : isZh ? '在线文件编辑器' : 'Live File Editor'}
                        </span>
                      </span>
                      {selectedFile && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!selectedFile.dirty || savingSelected}
                            onClick={() => void handleSaveSelectedFile()}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--i2-gray-900)] px-2.5 text-[11.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                          >
                            <Save className="h-3 w-3" />
                            <span>{savingSelected ? (isZh ? '保存中…' : 'Saving…') : isZh ? '保存' : 'Save'}</span>
                          </button>
                          {canRunSelectedAsNode && (
                            <button
                              type="button"
                              disabled={runningCmd}
                              onClick={() => void executeVmCommand('node', [selectedFile.path])}
                              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--i2-brand)] px-2.5 text-[11.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                            >
                              <Play className="h-3 w-3" />
                              <span>{isZh ? '运行脚本' : 'Run Node'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {selectedFile ? (
                      <textarea
                        value={selectedFile.content}
                        onChange={(e) =>
                          setSelectedFile((prev) =>
                            prev ? { ...prev, content: e.target.value, dirty: true } : prev
                          )
                        }
                        rows={12}
                        spellCheck={false}
                        className="min-h-[260px] flex-1 resize-none rounded-xl bg-[#17191C] p-3.5 font-mono text-[12px] leading-5 text-[#F1F2F3] outline-none"
                      />
                    ) : (
                      <div className="flex min-h-[260px] flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--i2-border)] p-6 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                        {isZh
                          ? '点击左侧任意文件即可在线编辑保存；.js / .mjs 脚本可一键在隔离沙盒中运行。'
                          : 'Select any file on the left to edit & save; .js / .mjs files can run directly in the sandbox.'}
                      </div>
                    )}
                  </div>
                </div>

                {/* Real Interactive Sandboxed Terminal */}
                <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[#15171A] p-4 text-[#F1F2F3]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[12.5px] font-semibold">
                      <Terminal className="h-4 w-4 text-emerald-400" />
                      <span>{isZh ? '云端安全终端 · Sandboxed VM Console' : 'Sandboxed VM Console'}</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_VM_COMMANDS.map((q) => (
                        <button
                          key={q.label}
                          type="button"
                          disabled={runningCmd}
                          onClick={() => void executeVmCommand(q.cmd, q.args)}
                          className="rounded-lg bg-white/10 px-2 py-0.5 font-mono text-[11px] text-[#E4E7EB] hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <form onSubmit={(e) => void handleSubmitTerminal(e)} className="flex items-center gap-2">
                    <span className="font-mono text-[12px] text-emerald-400">$</span>
                    <input
                      type="text"
                      value={cmdInput}
                      onChange={(e) => setCmdInput(e.target.value)}
                      placeholder={isZh ? '输入受控命令，如：ls -la、node hello.mjs、git status' : 'Run command: ls -la, node hello.mjs, git status'}
                      className="h-9 flex-1 rounded-xl border border-white/12 bg-white/6 px-3 font-mono text-[12.5px] text-white placeholder:text-white/40 outline-none focus:border-white/30"
                    />
                    <button
                      type="submit"
                      disabled={!cmdInput.trim() || runningCmd}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 font-mono text-[12px] font-semibold text-[#15171A] disabled:opacity-40 cursor-pointer"
                    >
                      {runningCmd ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{isZh ? '执行' : 'Run'}</span>
                    </button>
                  </form>

                  {terminalLog.length > 0 && (
                    <div className="max-h-[260px] space-y-2.5 overflow-y-auto border-t border-white/10 pt-3 font-mono text-[12px]">
                      {terminalLog.map((entry) => (
                        <div key={entry.id} className="space-y-1 rounded-xl bg-black/35 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-emerald-400">$ {entry.command}</span>
                            <span className="text-white/55 tabular-nums">
                              {entry.backend ? `${entry.backend} · ` : ''}
                              {entry.durationMs != null ? `${entry.durationMs}ms · ` : ''}
                              exit {entry.exitCode ?? 'err'}
                            </span>
                          </div>
                          {entry.error && <div className="text-rose-400">{entry.error}</div>}
                          {entry.stdout && (
                            <pre className="whitespace-pre-wrap break-all text-[#E6E8EB]">{entry.stdout}</pre>
                          )}
                          {entry.stderr && (
                            <pre className="whitespace-pre-wrap break-all text-amber-300">{entry.stderr}</pre>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: Real Cloud Browser Screenshot & Task Receipts */}
        {tab === 'browser' && (
          <div className="space-y-5">
            <form
              onSubmit={(e) => void handleCaptureScreenshot(e)}
              className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-[var(--i2-text)]">
                    {isZh ? '云端真浏览器实时截图与核验' : 'Cloud Headless Browser Snapshot'}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--i2-text-secondary)]">
                    {isZh
                      ? '输入任意公开网址，调用云端 Chromium 真渲染截图；需要交互点击时可一键切入双栏实时浏览器。'
                      : 'Capture a real rendered Chromium snapshot of any public http/https URL, or switch to the interactive split-pane browser.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenLiveBrowser}
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[12px] font-medium text-[var(--i2-text)] cursor-pointer"
                >
                  <Globe className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                  <span>{isZh ? '打开交互式小浏览器' : 'Open Interactive Browser'}</span>
                </button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={shotUrl}
                  onChange={(e) => setShotUrl(e.target.value)}
                  placeholder="https://..."
                  className="h-9 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 font-mono text-[12.5px] text-[var(--i2-text)] outline-none"
                />
                <button
                  type="submit"
                  disabled={!shotUrl.trim() || capturingShot}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[var(--i2-gray-900)] px-4 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                >
                  {capturingShot ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                  <span>{capturingShot ? (isZh ? '渲染截图中…' : 'Capturing…') : isZh ? '云端真截图' : 'Capture'}</span>
                </button>
              </div>

              {shotResult && (
                <div className="pt-2">
                  {shotResult.imageBase64 ? (
                    <div className="overflow-hidden rounded-xl border border-[var(--i2-border)] bg-white">
                      <img
                        src={`data:image/png;base64,${shotResult.imageBase64}`}
                        alt={shotResult.url}
                        className="max-h-[420px] w-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--i2-text-secondary)]">
                      {shotResult.reason}
                    </div>
                  )}
                </div>
              )}
            </form>

            {Array.isArray(browserCaps?.capabilities) && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {browserCaps.capabilities.map((c: any) => (
                  <div key={c.name} className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3.5">
                    <div className="flex items-center justify-between text-[12.5px] font-semibold text-[var(--i2-text)]">
                      <span className="font-mono">{c.name}</span>
                      <span className={c.available ? 'text-emerald-600' : 'text-amber-600'}>
                        {c.available ? (isZh ? '可用' : 'Ready') : isZh ? '受限' : 'Limited'}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-[var(--i2-text-secondary)]">{c.zh || c.reason}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
              <div className="mb-2.5 text-[13px] font-semibold text-[var(--i2-text)]">
                {isZh ? '浏览器执行回执 · Browser Task Receipts' : 'Browser Task Receipts'}
              </div>
              {browserTasks.length === 0 ? (
                <div className="py-5 text-center text-[12.5px] text-[var(--i2-text-tertiary)]">
                  {authNeeded
                    ? isZh ? '登录后查看你的云端浏览器操作记录。' : 'Sign in to inspect your browser task receipts.'
                    : isZh ? '暂无浏览器任务记录。' : 'No browser tasks recorded yet.'}
                </div>
              ) : (
                <div className="divide-y divide-[var(--i2-border)]">
                  {browserTasks.slice(0, 15).map((bt) => (
                    <div key={bt.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-medium text-[var(--i2-text)]">{bt.action}</span>
                        {bt.url && <span className="ml-2 truncate text-[var(--i2-text-secondary)]">{bt.url}</span>}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--i2-text-tertiary)]">
                        <span className={bt.status === 'succeeded' || bt.ok ? 'text-emerald-600' : 'text-amber-600'}>
                          {bt.detail || bt.status || 'done'}
                        </span>
                        <span>{formatTime(bt.createdAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Sentinel Security Supervisor & Action Audit Log */}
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
                {(Array.isArray(secMatrix.tiers) ? secMatrix.tiers : Object.values(secMatrix.tiers))
                  .slice(0, 3)
                  .map((tier: any, idx: number) => (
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

        {/* TAB 4: Active Memory Full CRUD */}
        {tab === 'memory' && (
          <div className="space-y-4">
            {/* Add New Memory Bar */}
            <form
              onSubmit={(e) => void handleAddMemory(e)}
              className="flex flex-col gap-2 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4 sm:flex-row"
            >
              <select
                value={newMemCategory}
                onChange={(e) => setNewMemCategory(e.target.value)}
                className="h-9 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2.5 text-[12.5px] text-[var(--i2-text)] outline-none"
              >
                {MEMORY_CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>
                    {isZh ? c.zh : c.en}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newMemSummary}
                onChange={(e) => setNewMemSummary(e.target.value)}
                placeholder={isZh ? '主动告诉 ONE AI 一条长期偏好、目标或背景…' : 'Save a lasting preference, goal, or fact…'}
                className="h-9 flex-1 rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] px-3 text-[13px] text-[var(--i2-text)] outline-none"
              />
              <button
                type="submit"
                disabled={!newMemSummary.trim() || addingMem}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl bg-[var(--i2-gray-900)] px-3.5 text-[12.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '写入记忆' : 'Save'}</span>
              </button>
            </form>

            {/* Search + Category Filter + Hygiene Actions */}
            <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
                  <input
                    type="text"
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    placeholder={isZh ? '检索 ONE AI 记住的内容…' : 'Search active memories…'}
                    className="h-9 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] pl-9 pr-3 text-[13px] text-[var(--i2-text)] outline-none"
                  />
                </div>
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

              <div className="flex flex-wrap gap-1.5">
                {MEMORY_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setMemCategoryFilter(c.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                      memCategoryFilter === c.id
                        ? 'bg-[var(--i2-gray-900)] text-white'
                        : 'bg-[var(--i2-fill-secondary)]/70 text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    {isZh ? c.zh : c.en}
                  </button>
                ))}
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
                  ? `语义向量记忆：${memStatus.semanticMemoryEnabled ? '已开启' : '词面模式'} · 当前显示 ${effectiveMemories.length} 条记忆`
                  : `Semantic vector memory: ${memStatus.semanticMemoryEnabled ? 'Active' : 'Lexical'} · ${effectiveMemories.length} shown`}
              </div>
            )}

            {effectiveMemories.length === 0 ? (
              <div className="rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-6 text-center text-[13px] text-[var(--i2-text-secondary)]">
                {isZh
                  ? '暂无匹配的长期记忆。可在上方直接添加，或在对话里说「记住…」。'
                  : 'No matching memories yet.'}
              </div>
            ) : (
              <div className="space-y-2">
                {effectiveMemories.map((m) => {
                  const isEditing = editingMemId === m.id;
                  return (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="mr-2 rounded-md bg-[var(--i2-fill-secondary)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--i2-text-secondary)]">
                          {m.category || 'fact'}
                        </span>
                        {isEditing ? (
                          <div className="mt-2 flex items-center gap-2">
                            <input
                              type="text"
                              value={editingMemText}
                              onChange={(e) => setEditingMemText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleSaveEditMemory(String(m.id), memItems.length === 0);
                              }}
                              className="h-8 flex-1 rounded-lg border border-[var(--i2-border-strong)] bg-[var(--i2-bg)] px-2.5 text-[13px] text-[var(--i2-text)] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveEditMemory(String(m.id), memItems.length === 0)}
                              className="rounded-lg bg-[var(--i2-gray-900)] px-3 py-1 text-[11.5px] font-medium text-white cursor-pointer"
                            >
                              {isZh ? '保存' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMemId(null)}
                              className="text-[11.5px] text-[var(--i2-text-secondary)] cursor-pointer"
                            >
                              {isZh ? '取消' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[13.5px] leading-relaxed text-[var(--i2-text)]">{m.summary}</span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMemId(String(m.id));
                            setEditingMemText(String(m.summary || ''));
                          }}
                          aria-label={isZh ? '编辑记忆' : 'Edit memory'}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMemory(String(m.id), memItems.length === 0)}
                          aria-label={isZh ? '归档记忆' : 'Archive memory'}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

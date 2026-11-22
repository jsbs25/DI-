import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCode2, Loader2, Play, RefreshCw, RotateCcw, Search, Shield, Wrench } from 'lucide-react';

type Task = {
  id: string;
  goal: string;
  mode: 'plan_only' | 'apply';
  status: string;
  summary: string;
  diffText: string;
  validationJson: string;
  snapshotId: string | null;
  error: string | null;
  createdAt: string;
};

export const SelfDevStudio: React.FC<{ lang?: 'zh' | 'en' }> = ({ lang = 'zh' }) => {
  const isZh = lang === 'zh';
  const [goal, setGoal] = useState('');
  const [focusFiles, setFocusFiles] = useState('');
  const [mode, setMode] = useState<'plan_only' | 'apply'>('plan_only');
  const [autoRollback, setAutoRollback] = useState(true);
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<any>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [activePreviews, setActivePreviews] = useState<any[]>([]);
  const [activeValidation, setActiveValidation] = useState<any>(null);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [filePath, setFilePath] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [trainTitle, setTrainTitle] = useState('');
  const [trainContent, setTrainContent] = useState('');
  const [trainKind, setTrainKind] = useState<'instruction'|'example'|'feedback'|'rule'>('instruction');
  const [trainStatus, setTrainStatus] = useState<any>(null);

  const loadOverview = async () => {
    try {
      const res = await fetch('/api/admin/ai/self-dev/overview');
      const data = await res.json();
      if (data?.success) {
        setOverview(data);
        if (data.trainingStatus) setTrainStatus(data.trainingStatus);
      }
    } catch {}
  };

  useEffect(() => { void loadOverview(); }, []);

  const runTask = async () => {
    const g = goal.trim();
    if (!g || loading) return;
    setLoading(true);
    setActiveValidation(null);
    try {
      const res = await fetch('/api/admin/ai/self-dev/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: g,
          mode,
          autoRollbackOnFail: autoRollback,
          focusFiles: focusFiles.split(/[\n,]/).map((s) => s.trim()).filter(Boolean),
        }),
      });
      const data = await res.json();
      if (data?.task) setActiveTask(data.task);
      setActivePreviews(Array.isArray(data?.previews) ? data.previews : []);
      setActiveValidation(data?.validation || null);
      await loadOverview();
    } catch (e: any) {
      setActiveTask({ id: 'err', goal: g, mode, status: 'failed', summary: '', diffText: '', validationJson: '', snapshotId: null, error: e?.message || '请求失败', createdAt: new Date().toISOString() } as Task);
    } finally {
      setLoading(false);
    }
  };

  const runValidation = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/validate', { method: 'POST' });
      const data = await res.json();
      setActiveValidation(data?.validation || null);
    } finally { setLoading(false); }
  };

  const doSearch = async () => {
    if (!searchQ.trim()) return;
    const res = await fetch(`/api/admin/ai/self-dev/search?q=${encodeURIComponent(searchQ.trim())}&limit=30`);
    const data = await res.json();
    setSearchResults(Array.isArray(data?.results) ? data.results : []);
  };

  const openFile = async (p: string) => {
    setFilePath(p);
    const res = await fetch(`/api/admin/ai/self-dev/file?path=${encodeURIComponent(p)}&maxChars=16000`);
    const data = await res.json();
    setFileContent(data?.success ? String(data.content || '') : String(data?.error || '读取失败'));
  };

  const rollback = async (snapshotId: string) => {
    if (!snapshotId) return;
    setLoading(true);
    try {
      await fetch(`/api/admin/ai/self-dev/snapshots/${encodeURIComponent(snapshotId)}/rollback`, { method: 'POST' });
      await loadOverview();
    } finally { setLoading(false); }
  };

  const addTraining = async () => {
    const title = trainTitle.trim();
    const content = trainContent.trim();
    if (!title || !content) return;
    setLoading(true);
    try {
      await fetch('/api/admin/ai/self-dev/training', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: trainKind, title, content, enabled: true }),
      });
      setTrainTitle('');
      setTrainContent('');
      await loadOverview();
    } finally { setLoading(false); }
  };

  const deleteTraining = async (id: string) => {
    setLoading(true);
    try {
      await fetch(`/api/admin/ai/self-dev/training/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadOverview();
    } finally { setLoading(false); }
  };

  const runTrainingStep = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/training/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trigger: 'manual' }) });
      const data = await res.json();
      if (data?.status) setTrainStatus(data.status);
      await loadOverview();
    } finally { setLoading(false); }
  };

  const saveTrainingSettings = async (patch: any) => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/ai/self-dev/training/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const data = await res.json();
      if (data?.status) setTrainStatus(data.status);
      await loadOverview();
    } finally { setLoading(false); }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><Wrench className="h-4 w-4" />{isZh ? 'AI 自我开发工作台' : 'AI Self-Dev Studio'}</div>
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={isZh ? '描述你要让 AI 自主开发/修复的目标…' : 'Describe the goal for autonomous development...'} className="min-h-[110px] w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] p-3 text-sm outline-none" />
          <textarea value={focusFiles} onChange={(e) => setFocusFiles(e.target.value)} placeholder={isZh ? '聚焦文件（可选，每行一个）' : 'Focus files (optional, one per line)'} className="mt-2 min-h-[72px] w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] p-3 text-xs outline-none" />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select value={mode} onChange={(e) => setMode(e.target.value as any)} className="h-9 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2 text-xs">
              <option value="plan_only">{isZh ? '仅生成方案/Diff' : 'Plan only'}</option>
              <option value="apply">{isZh ? '自主应用并验证' : 'Apply and validate'}</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--color-one-text-muted)]"><input type="checkbox" checked={autoRollback} onChange={(e) => setAutoRollback(e.target.checked)} />{isZh ? '失败自动回滚' : 'Auto rollback on fail'}</label>
            <button type="button" onClick={() => void runTask()} disabled={loading || !goal.trim()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-slate-950 disabled:opacity-50 cursor-pointer">{loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}{isZh ? '执行' : 'Run'}</button>
            <button type="button" onClick={() => void runValidation()} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-xs cursor-pointer"><Shield className="h-3.5 w-3.5" />{isZh ? '运行校验' : 'Validate'}</button>
            <button type="button" onClick={() => void loadOverview()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-xs cursor-pointer"><RefreshCw className="h-3.5 w-3.5" />{isZh ? '刷新' : 'Refresh'}</button>
          </div>
          <p className="mt-2 text-[11px] text-[var(--color-one-text-muted)]">{isZh ? '仅管理员可用。白名单路径: src/server/scripts/部分根配置；自动快照、Diff 预览、tsc 校验、失败回滚。' : 'Admin only. Whitelisted paths, snapshots, diff preview, tsc validation, rollback.'}</p>
        </div>

        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <div className="mb-2 text-sm font-semibold">{isZh ? '当前任务结果' : 'Current Task'}</div>
          {!activeTask ? <p className="text-xs text-[var(--color-one-text-muted)]">{isZh ? '尚未执行任务' : 'No task run yet'}</p> : (
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2"><span className="font-medium">{activeTask.status}</span>{activeTask.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : activeTask.status === 'failed' || activeTask.status === 'rolled_back' ? <AlertTriangle className="h-4 w-4 text-amber-500" /> : null}</div>
              {activeTask.summary && <div><span className="text-[var(--color-one-text-muted)]">summary: </span>{activeTask.summary}</div>}
              {activeTask.error && <div className="text-rose-500">{activeTask.error}</div>}
              {activeTask.snapshotId && <button type="button" onClick={() => void rollback(activeTask.snapshotId!)} className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2 py-1 cursor-pointer"><RotateCcw className="h-3.5 w-3.5" />{isZh ? '回滚快照' : 'Rollback snapshot'}</button>}
              {activePreviews.length > 0 && <details open><summary className="cursor-pointer font-medium">Diff ({activePreviews.length})</summary><pre className="mt-2 max-h-[320px] overflow-auto rounded-lg bg-[#10161d] p-3 text-[11px] leading-5 text-[#d8e2ec]">{activePreviews.map((p) => p.diff || `# ${p.op?.action} ${p.op?.path}`).join('\n\n')}</pre></details>}
              {activeValidation && <details open><summary className="cursor-pointer font-medium">Validation</summary><pre className="mt-2 max-h-[260px] overflow-auto rounded-lg bg-[#10161d] p-3 text-[11px] leading-5 text-[#d8e2ec]">{JSON.stringify(activeValidation, null, 2)}</pre></details>}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4">
        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><Search className="h-4 w-4" />{isZh ? '代码检索 / 文件' : 'Search / File'}</div>
          <div className="flex gap-2">
            <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void doSearch()} placeholder={isZh ? '搜索代码…' : 'Search code...'} className="h-9 flex-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-3 text-xs outline-none" />
            <button type="button" onClick={() => void doSearch()} className="h-9 rounded-lg border border-[var(--color-one-border)] px-3 text-xs cursor-pointer">{isZh ? '搜索' : 'Search'}</button>
          </div>
          <div className="mt-2 max-h-40 overflow-auto space-y-1">
            {searchResults.map((r, i) => (
              <button key={i} type="button" onClick={() => void openFile(r.path)} className="block w-full rounded-md px-2 py-1 text-left text-[11px] hover:bg-[var(--color-one-surface-soft)] cursor-pointer">
                <span className="font-mono text-sky-500">{r.path}:{r.line}</span> <span className="text-[var(--color-one-text-muted)]">{r.text}</span>
              </button>
            ))}
          </div>
          <div className="mt-3">
            <div className="mb-1 flex items-center gap-2 text-[11px] text-[var(--color-one-text-muted)]"><FileCode2 className="h-3.5 w-3.5" />{filePath || (isZh ? '未选择文件' : 'No file selected')}</div>
            <pre className="max-h-[280px] overflow-auto rounded-lg bg-[#10161d] p-3 text-[11px] leading-5 text-[#d8e2ec]">{fileContent || ' '}</pre>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <div className="mb-2 text-sm font-semibold">{isZh ? 'ONE-DEV 个人训练营' : 'ONE-DEV Personal Training Camp'}</div>
          <div className="mb-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-[11px] space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sky-400">{trainStatus?.profile?.modelName || 'ONE-DEV Personal Model'}</span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">{isZh ? '仅限' : 'Owner'}: {trainStatus?.profile?.ownerEmail || '3218884729@qq.com'}</span>
              <span className="text-[var(--color-one-text-muted)]">{isZh ? '等级' : 'Level'}: {trainStatus?.profile?.level || 'bootstrapping'}</span>
              <span className="text-[var(--color-one-text-muted)]">{isZh ? '成长分' : 'Score'}: {trainStatus?.profile?.score ?? 0}/100</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[var(--color-one-text-muted)]">
              <span>{isZh ? '训练记忆' : 'Memories'}: {trainStatus?.profile?.trainingCount ?? 0}</span>
              <span>{isZh ? '完成训练' : 'Completed'}: {trainStatus?.profile?.completedRuns ?? 0}</span>
              <span>{isZh ? '失败' : 'Failed'}: {trainStatus?.profile?.failedRuns ?? 0}</span>
              <span>{isZh ? '今日步数' : 'Today'}: {trainStatus?.runsToday ?? 0}/{trainStatus?.settings?.maxStepsPerDay ?? 24}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{isZh ? '自动训练' : 'Auto training'}: {trainStatus?.settings?.enabled ? (isZh ? '开启' : 'On') : (isZh ? '关闭' : 'Off')}</span>
              <span className="text-[var(--color-one-text-muted)]">{isZh ? '间隔' : 'Interval'}: {trainStatus?.settings?.intervalMinutes ?? 30}m</span>
              <button type="button" onClick={() => void saveTrainingSettings({ enabled: !trainStatus?.settings?.enabled })} className="rounded-md border border-[var(--color-one-border)] px-2 py-1 cursor-pointer">{trainStatus?.settings?.enabled ? (isZh ? '暂停' : 'Pause') : (isZh ? '开启' : 'Enable')}</button>
              <button type="button" onClick={() => void runTrainingStep()} disabled={loading} className="rounded-md bg-sky-500 px-2 py-1 font-semibold text-slate-950 disabled:opacity-50 cursor-pointer">{isZh ? '立即训练一步' : 'Train step'}</button>
            </div>
            <div className="text-[var(--color-one-text-muted)]">{isZh ? '持续提炼工程记忆并注入自开发代理；不自动改代码、不部署、不碰密钥。效果取决于训练记忆质量与可用 AI 引擎。' : 'Continuously distills engineering memory into the self-dev agent; no auto code changes, no deploy, no secrets.'}</div>
            {trainStatus?.recentRuns?.[0] && <div className="text-[var(--color-one-text-muted)]">last: {trainStatus.recentRuns[0].status} · {trainStatus.recentRuns[0].summary || ''}</div>}
          </div>
          <div className="space-y-2">
            <div className="flex gap-2">
              <select value={trainKind} onChange={(e)=>setTrainKind(e.target.value as any)} className="h-9 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2 text-xs">
                <option value="instruction">{isZh?'规则/指令':'Instruction'}</option>
                <option value="example">{isZh?'示例':'Example'}</option>
                <option value="feedback">{isZh?'反馈纠错':'Feedback'}</option>
                <option value="rule">{isZh?'硬约束':'Rule'}</option>
              </select>
              <input value={trainTitle} onChange={(e)=>setTrainTitle(e.target.value)} placeholder={isZh?'标题，例如：提交前必须跑 tsc':'Title'} className="h-9 flex-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-3 text-xs outline-none" />
            </div>
            <textarea value={trainContent} onChange={(e)=>setTrainContent(e.target.value)} placeholder={isZh?'写入要它长期遵守的行为、风格、检查清单或纠错…':'Behavior/style/checklist to remember...'} className="min-h-[72px] w-full rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] p-3 text-xs outline-none" />
            <button type="button" onClick={()=>void addTraining()} disabled={loading || !trainTitle.trim() || !trainContent.trim()} className="inline-flex h-8 items-center rounded-lg bg-sky-500 px-3 text-xs font-semibold text-slate-950 disabled:opacity-50 cursor-pointer">{isZh?'保存训练' : 'Save training'}</button>
          </div>
          <div className="mt-3 max-h-44 overflow-auto space-y-1 text-[11px]">
            {(overview?.training || []).slice(0, 20).map((t: any) => (
              <div key={t.id} className="rounded-md border border-[var(--color-one-border)] px-2 py-1.5">
                <div className="flex items-center justify-between gap-2"><div className="font-medium truncate">[{t.kind}] {t.title}</div><button type="button" onClick={()=>void deleteTraining(t.id)} className="text-rose-500 cursor-pointer">{isZh?'删':'Del'}</button></div>
                <div className="text-[var(--color-one-text-muted)] line-clamp-2">{t.content}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
          <div className="mb-2 text-sm font-semibold">{isZh ? '最近任务 / 快照' : 'Recent Tasks / Snapshots'}</div>
          <div className="max-h-48 overflow-auto space-y-1 text-[11px]">
            {(overview?.tasks || []).slice(0, 10).map((t: any) => (
              <div key={t.id} className="rounded-md border border-[var(--color-one-border)] px-2 py-1.5">
                <div className="font-medium">{t.status} · {t.mode}</div>
                <div className="text-[var(--color-one-text-muted)] truncate">{t.goal}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 max-h-36 overflow-auto space-y-1 text-[11px]">
            {(overview?.snapshots || []).slice(0, 8).map((s: any) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-one-border)] px-2 py-1.5">
                <div className="min-w-0 truncate">{s.summary || s.id}</div>
                <button type="button" onClick={() => void rollback(s.id)} className="shrink-0 text-sky-500 cursor-pointer">{isZh ? '回滚' : 'Rollback'}</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SelfDevStudio;

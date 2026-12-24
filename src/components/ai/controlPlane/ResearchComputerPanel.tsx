import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Database,
  ExternalLink,
  FlaskConical,
  Laptop,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  XCircle,
} from 'lucide-react';

interface ResearchEvidenceSource {
  title: string;
  url: string;
  snippet: string;
  retrievedAt: number;
}

interface ResearchExperimentOutcome {
  name: string;
  hypothesis: string;
  executed: boolean;
  passed: boolean;
  metric: number | null;
  detail: string;
  durationMs: number;
  error?: string;
}

export interface ResearchRunItem {
  researchId: string;
  question: string;
  unknowns: string[];
  sources: ResearchEvidenceSource[];
  hypotheses: string[];
  experiments: ResearchExperimentOutcome[];
  failureAnalysis: string[];
  verifiableProposals: string[];
  reportMarkdown: string;
  status: 'completed' | 'partial_no_live_sources';
  createdAt: number;
}

interface ComputerSnapshot {
  desktopNode: {
    online: boolean;
    deviceName: string | null;
    frontmostApp: string | null;
    lastSeenAt: number | null;
  };
  pinnedSessions: Array<{ id?: string; appName?: string; title?: string; url?: string }>;
  mcpToolCount: number;
  mcpToolSamples: Array<{ name: string; description: string }>;
  supportedActions: Array<{ action: string; label: string; risk: string; placeholder: string }>;
}

interface ComputerOutcome {
  ok: boolean;
  executed: boolean;
  action: string;
  target: string;
  requiresApproval?: boolean;
  approvalId?: string;
  predictionId: string;
  output?: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

interface ResearchComputerPanelProps {
  apiFetch: (path: string, init?: RequestInit) => Promise<any>;
  flash: (kind: 'ok' | 'err', text: string) => void;
  onRefreshOverview: () => void;
  onOpenGovernance: () => void;
}

const SAMPLE_EXPERIMENT_CODE = `const arr = Array.from({ length: 1000 }, (_, i) => i + 1);
const sum = arr.reduce((a, b) => a + b, 0);
const expected = 500500;
return { metric: sum, passed: sum === expected, detail: 'Deterministic sum verification passed' };`;

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const ResearchComputerPanel: React.FC<ResearchComputerPanelProps> = ({
  apiFetch,
  flash,
  onRefreshOverview,
  onOpenGovernance,
}) => {
  const [runs, setRuns] = useState<ResearchRunItem[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<ComputerSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Research form state
  const [question, setQuestion] = useState('');
  const [enableLiveWeb, setEnableLiveWeb] = useState(true);
  const [autoIngest, setAutoIngest] = useState(true);
  const [includeExperiment, setIncludeExperiment] = useState(false);
  const [expName, setExpName] = useState('deterministic_checksum_bench');
  const [expHypothesis, setExpHypothesis] = useState('沙箱隔离计算在低延迟下保持零误差');
  const [expCode, setExpCode] = useState(SAMPLE_EXPERIMENT_CODE);

  // Computer action console state
  const [selectedAction, setSelectedAction] = useState('calculate_precision');
  const [actionTarget, setActionTarget] = useState('(128 * 3.14159) / 4');
  const [approvalId, setApprovalId] = useState('');
  const [computerOutcome, setComputerOutcome] = useState<ComputerOutcome | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [resRuns, resComp] = await Promise.all([
        apiFetch('/api/control-plane/research'),
        apiFetch('/api/control-plane/computer'),
      ]);
      const list: ResearchRunItem[] = resRuns.runs || [];
      setRuns(list);
      setSelectedRunId((prev) => prev || list[0]?.researchId || null);
      setSnapshot(resComp.snapshot || null);
    } catch (err: any) {
      flash('err', err?.message || '加载研究与控端数据失败');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, flash]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeRun = runs.find((r) => r.researchId === selectedRunId) || runs[0] || null;

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (question.trim().length < 4) {
      flash('err', '请输入至少 4 个字的研究课题。');
      return;
    }
    setBusyKey('research');
    try {
      const res = await apiFetch('/api/control-plane/research/run', {
        method: 'POST',
        body: JSON.stringify({
          question: question.trim(),
          enableLiveWeb,
          autoIngest,
          experiments: includeExperiment
            ? [{ name: expName.trim() || 'experiment_1', hypothesis: expHypothesis.trim() || question.trim(), sandboxCode: expCode }]
            : undefined,
        }),
      });
      flash(
        'ok',
        `研究完成：采集 ${res.report.sources.length} 条真实来源，执行 ${res.report.experiments.length} 项沙箱实验${res.ingested ? '，已自动沉淀至记忆与图谱' : ''}`,
      );
      setQuestion('');
      setSelectedRunId(res.report.researchId);
      await loadData();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '运行自主研究失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleIngestRun = async (researchId: string) => {
    setBusyKey(`ingest:${researchId}`);
    try {
      const res = await apiFetch(`/api/control-plane/research/${encodeURIComponent(researchId)}/ingest`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      flash('ok', `已写入知识层记忆，新增 ${res.extractedEntities} 个图谱实体与 ${res.extractedRelations} 条关系`);
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '沉淀研究结论失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleActionSelect = (action: string) => {
    setSelectedAction(action);
    const meta = snapshot?.supportedActions.find((a) => a.action === action);
    if (meta) setActionTarget(meta.placeholder);
  };

  const handleExecuteComputer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('computer');
    try {
      const res = await apiFetch('/api/control-plane/computer/execute', {
        method: 'POST',
        body: JSON.stringify({
          action: selectedAction,
          target: actionTarget.trim(),
          approvalId: approvalId.trim() || undefined,
        }),
      });
      const outcome: ComputerOutcome = res.outcome;
      setComputerOutcome(outcome);
      if (outcome.ok) {
        flash('ok', `动作「${outcome.action}」执行成功 (${outcome.durationMs}ms)`);
      } else if (outcome.requiresApproval) {
        flash('err', `高风险动作已进入人工审批队列（审批单号：${outcome.approvalId || 'pending'}）`);
      } else {
        flash('err', outcome.error || '动作未获放行');
      }
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '执行受控动作失败');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* SECTION 1: AUTONOMOUS RESEARCH ENGINE */}
      <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              自主深度研究实验室（真实溯源 · 零虚构引用 · 沙箱证伪）
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              自动拆解未知项、检索真实外部来源、运行零特权沙箱实验并诚实记录失败原因，支持一键沉淀至 8 层记忆与知识图谱。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>

        <form onSubmit={handleRunResearch} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="输入研究问题，例如：多智能体 DAG 断点恢复与幂等事件总线的工程权衡"
              className="flex-1 px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
            />
            <button
              type="submit"
              disabled={busyKey === 'research'}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {busyKey === 'research' ? '正在执行研究闭环...' : '启动自主研究'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableLiveWeb}
                onChange={(e) => setEnableLiveWeb(e.target.checked)}
              />
              启用实时网络检索
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoIngest}
                onChange={(e) => setAutoIngest(e.target.checked)}
              />
              完成后自动沉淀至记忆与知识图谱
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeExperiment}
                onChange={(e) => setIncludeExperiment(e.target.checked)}
              />
              附加零特权沙箱验证实验
            </label>
          </div>

          {includeExperiment && (
            <div className="p-3 rounded-md bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={expName}
                  onChange={(e) => setExpName(e.target.value)}
                  placeholder="实验名称"
                  className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                />
                <input
                  type="text"
                  value={expHypothesis}
                  onChange={(e) => setExpHypothesis(e.target.value)}
                  placeholder="可证伪假设"
                  className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                />
              </div>
              <textarea
                rows={4}
                value={expCode}
                onChange={(e) => setExpCode(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
              />
            </div>
          )}
        </form>

        {/* Research History + Selected Report Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-200 dark:border-white/10">
          <div className="lg:col-span-4 space-y-1.5 max-h-96 overflow-y-auto pr-1">
            <div className="text-[11px] font-medium text-slate-500 mb-1">
              历史研究记录 ({runs.length})
            </div>
            {loading ? (
              <div className="text-xs text-slate-500 py-4">正在读取研究历史...</div>
            ) : runs.length === 0 ? (
              <div className="text-xs text-slate-500 py-4">暂无研究记录，请在上方发起首个自主研究课题。</div>
            ) : (
              runs.map((run) => {
                const selected = activeRun?.researchId === run.researchId;
                return (
                  <button
                    key={run.researchId}
                    type="button"
                    onClick={() => setSelectedRunId(run.researchId)}
                    className={`w-full text-left p-2.5 rounded-md border transition ${
                      selected
                        ? 'border-slate-900 dark:border-white bg-slate-50 dark:bg-white/5'
                        : 'border-slate-200 dark:border-white/10 hover:bg-slate-50/70 dark:hover:bg-white/[0.02]'
                    }`}
                  >
                    <div className="text-xs font-medium line-clamp-2">{run.question}</div>
                    <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                      来源 {run.sources.length} · 实验 {run.experiments.length} ·{' '}
                      {new Date(run.createdAt).toLocaleString()}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="lg:col-span-8">
            {!activeRun ? (
              <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-white/10 rounded-md">
                选择左侧历史研究或发起新研究以查看结构化证据与实验指标。
              </div>
            ) : (
              <div className="space-y-3 border border-slate-200 dark:border-white/10 rounded-md p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">{activeRun.question}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      编号 {activeRun.researchId} · 状态：
                      {activeRun.status === 'completed' ? '已完成' : '无外部联网来源（诚实降级）'} ·{' '}
                      {new Date(activeRun.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `ingest:${activeRun.researchId}`}
                    onClick={() => void handleIngestRun(activeRun.researchId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-white/20 text-xs font-medium hover:bg-slate-50 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
                  >
                    <Database className="w-3.5 h-3.5" />
                    沉淀至记忆与图谱
                  </button>
                </div>

                {/* Sources */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <BookOpen className="w-3.5 h-3.5" />
                    核实外部来源 ({activeRun.sources.length})
                  </div>
                  {activeRun.sources.length === 0 ? (
                    <div className="text-xs text-slate-500">本次未检索到外部来源（严格不虚构任何链接）。</div>
                  ) : (
                    <div className="space-y-1.5">
                      {activeRun.sources.map((src, idx) => (
                        <div key={`${src.url}-${idx}`} className="text-xs p-2 rounded bg-slate-50 dark:bg-white/[0.03]">
                          {isSafeHttpUrl(src.url) ? (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-slate-900 dark:text-slate-100 hover:underline inline-flex items-center gap-1"
                            >
                              {src.title}
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="font-medium">{src.title}</span>
                          )}
                          {src.snippet && <p className="text-[11px] text-slate-500 mt-0.5">{src.snippet}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Experiments */}
                {activeRun.experiments.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      沙箱隔离实验结果 ({activeRun.experiments.length})
                    </div>
                    {activeRun.experiments.map((exp, idx) => (
                      <div
                        key={`${exp.name}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-slate-50 dark:bg-white/[0.03] text-xs tabular-nums"
                      >
                        <div className="flex items-center gap-1.5">
                          {exp.passed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          )}
                          <span className="font-mono font-medium">{exp.name}</span>
                          <span className="text-slate-500">· {exp.detail}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {exp.metric !== null ? `metric=${exp.metric} · ` : ''}
                          {exp.durationMs}ms
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Failure Analysis & Proposals */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-white/5 text-xs">
                  <div className="space-y-1">
                    <div className="font-medium text-slate-700 dark:text-slate-200">诚实缺陷与失败分析</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {activeRun.failureAnalysis.length > 0 ? (
                        activeRun.failureAnalysis.map((f, i) => <li key={i}>{f}</li>)
                      ) : (
                        <li>本次研究未观察到执行错误。</li>
                      )}
                    </ul>
                  </div>
                  <div className="space-y-1">
                    <div className="font-medium text-slate-700 dark:text-slate-200">可验证改进提案</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {activeRun.verifiableProposals.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 2: CROSS-DEVICE COMPUTER CONTROL CENTER */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Device & MCP Telemetry */}
        <div className="lg:col-span-5 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Laptop className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            跨端桌面桥接与 MCP 工具目录
          </h3>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-white/5">
              <span className="text-slate-500">Mac 桌面守护进程</span>
              <span
                className={
                  snapshot?.desktopNode.online
                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                    : 'text-slate-500'
                }
              >
                {snapshot?.desktopNode.online
                  ? `在线 · ${snapshot.desktopNode.deviceName || 'Mac 节点'}`
                  : '未连接（桌面未配对）'}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-white/5">
              <span className="text-slate-500">当前前台应用</span>
              <span className="font-mono">{snapshot?.desktopNode.frontmostApp || '—'}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-white/5">
              <span className="text-slate-500">置顶桌面会话</span>
              <span className="font-mono tabular-nums">{snapshot?.pinnedSessions.length ?? 0}</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-500">已挂载 MCP 工具总数</span>
              <span className="font-mono tabular-nums font-medium">{snapshot?.mcpToolCount ?? 0}</span>
            </div>
          </div>

          {snapshot && snapshot.mcpToolSamples.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-white/5 space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500">活跃 MCP 工具抽样</div>
              <div className="max-h-40 overflow-y-auto space-y-1 text-[11px]">
                {snapshot.mcpToolSamples.map((t) => (
                  <div key={t.name} className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{t.name}</span>
                    <span className="text-slate-500 truncate max-w-[60%]">{t.description}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Governed Computer Intelligence Action Console */}
        <div className="lg:col-span-7 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              受控计算机动作执行台（世界模型预演 + 治理审批门控）
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              所有执行均先经世界模型风险推演与安全治理校验；高风险动作自动拦截并生成人工审批单，获批后凭审批单号放行。
            </p>
          </div>

          <form onSubmit={handleExecuteComputer} className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">受控动作类型</label>
                <select
                  value={selectedAction}
                  onChange={(e) => handleActionSelect(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
                >
                  {(snapshot?.supportedActions || []).map((item) => (
                    <option key={item.action} value={item.action}>
                      {item.label} [{item.risk === 'high' ? '高风险' : '安全只读'}]
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">审批单号（仅高风险动作获批后填写）</label>
                <input
                  type="text"
                  value={approvalId}
                  onChange={(e) => setApprovalId(e.target.value)}
                  placeholder="可选，如 sov_apr_..."
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={actionTarget}
                onChange={(e) => setActionTarget(e.target.value)}
                placeholder="目标表达式 / 时区 / 相对路径"
                className="flex-1 px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
              />
              <button
                type="submit"
                disabled={busyKey === 'computer'}
                className="px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
              >
                {busyKey === 'computer' ? '执行中...' : '执行受控动作'}
              </button>
            </div>
          </form>

          {computerOutcome && (
            <div className="p-3 rounded-md bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <div className="flex items-center gap-1.5 font-medium">
                  {computerOutcome.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : computerOutcome.requiresApproval ? (
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-600" />
                  )}
                  <span>
                    {computerOutcome.ok
                      ? '执行成功'
                      : computerOutcome.requiresApproval
                        ? '已触发人工审批门控'
                        : '策略拦截'}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  预测 {computerOutcome.predictionId} · {computerOutcome.durationMs}ms
                </span>
              </div>

              {computerOutcome.requiresApproval && computerOutcome.approvalId && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200">
                  <span className="font-mono text-[11px]">
                    已生成审批单：{computerOutcome.approvalId}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setApprovalId(computerOutcome.approvalId || '')}
                      className="text-[11px] underline whitespace-nowrap"
                    >
                      填入单号
                    </button>
                    <button
                      type="button"
                      onClick={onOpenGovernance}
                      className="px-2.5 py-1 rounded bg-amber-600 text-white text-[11px] font-medium whitespace-nowrap"
                    >
                      前往审批中心处理
                    </button>
                  </div>
                </div>
              )}

              {computerOutcome.error && (
                <div className="text-[11px] text-red-600 dark:text-red-400">{computerOutcome.error}</div>
              )}

              {computerOutcome.output && (
                <pre className="text-[11px] font-mono overflow-x-auto max-h-56 text-slate-700 dark:text-slate-300">
                  {JSON.stringify(computerOutcome.output, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

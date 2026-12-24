import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';

export interface SkillValidationReport {
  passed: boolean;
  securityPassed: boolean;
  securityFindings: string[];
  permissionPassed: boolean;
  functionalPassed: boolean;
  passedTests: number;
  totalTests: number;
  avgLatencyMs: number;
  perfPassed: boolean;
  checkedAt: number;
}

export interface SovereignSkillItem {
  skillId: string;
  slug: string;
  version: number;
  name: string;
  description: string;
  source: string;
  permissions: { requiredTier: string; allowNetwork: boolean; allowFilesystem: boolean };
  codeBody: string;
  tests: Array<{ name: string; input: Record<string, unknown>; expectedContains?: string; expectedKey?: string }>;
  riskLevel: 'low' | 'medium' | 'high';
  status: 'candidate' | 'validated' | 'pending_approval' | 'published' | 'rejected' | 'rolled_back';
  validationReport: SkillValidationReport | null;
  usageCount: number;
  successCount: number;
  avgLatencyMs: number;
  approvedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

interface SkillFoundryPanelProps {
  apiFetch: (path: string, init?: RequestInit) => Promise<any>;
  flash: (kind: 'ok' | 'err', text: string) => void;
  onRefreshOverview: () => void;
}

const STATUS_LABELS: Record<SovereignSkillItem['status'], string> = {
  candidate: '待验证候选',
  validated: '已验证',
  pending_approval: '待人工审批',
  published: '已发布上线',
  rejected: '验证未通过',
  rolled_back: '已回滚下线',
};

const SAMPLE_CODE = `const text = String(input?.text || '').trim();
const words = text ? text.split(/\\s+/).length : 0;
return { chars: text.length, words, uppercasePreview: text.slice(0, 32).toUpperCase() };`;

const SAMPLE_TESTS = JSON.stringify(
  [
    {
      name: 'basic_text_stats',
      input: { text: 'One Earth One World' },
      expectedContains: '"words":4',
      expectedKey: 'chars',
    },
  ],
  null,
  2,
);

export const SkillFoundryPanel: React.FC<SkillFoundryPanelProps> = ({
  apiFetch,
  flash,
  onRefreshOverview,
}) => {
  const [skills, setSkills] = useState<SovereignSkillItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Propose candidate form state
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [requiredTier, setRequiredTier] = useState<'read' | 'dev'>('read');
  const [riskLevel, setRiskLevel] = useState<'low' | 'medium' | 'high'>('low');
  const [codeBody, setCodeBody] = useState(SAMPLE_CODE);
  const [testsJson, setTestsJson] = useState(SAMPLE_TESTS);

  // Inline sandbox execution state
  const [execSkillId, setExecSkillId] = useState<string | null>(null);
  const [execInputJson, setExecInputJson] = useState('{"text": "Hello ONE AI"}');
  const [execOutput, setExecOutput] = useState<{
    skillId: string;
    ok: boolean;
    latencyMs: number;
    output?: unknown;
    error?: string;
  } | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const data = await apiFetch(`/api/control-plane/skills?${qs.toString()}`);
      setSkills(data.skills || []);
    } catch (err: any) {
      flash('err', err?.message || '加载技能目录失败');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, flash, searchQuery, statusFilter]);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const stats = useMemo(() => {
    return {
      total: skills.length,
      published: skills.filter((s) => s.status === 'published').length,
      pending: skills.filter((s) => s.status === 'pending_approval').length,
      candidates: skills.filter((s) => s.status === 'candidate').length,
    };
  }, [skills]);

  const handleLoadSample = () => {
    setSlug('text_metrics_analyzer');
    setName('文本指标分析器');
    setDescription('在零特权沙箱内计算输入文本字数、词数与大写摘要');
    setRequiredTier('read');
    setRiskLevel('low');
    setCodeBody(SAMPLE_CODE);
    setTestsJson(SAMPLE_TESTS);
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slug.trim() || !name.trim() || !codeBody.trim()) {
      flash('err', '请填写技能标识、名称及纯 JS 代码体。');
      return;
    }
    let parsedTests: Array<Record<string, unknown>> = [];
    try {
      const raw = JSON.parse(testsJson);
      if (!Array.isArray(raw) || raw.length === 0) {
        flash('err', '请至少提供 1 条合法的 JSON 测试用例数组。');
        return;
      }
      parsedTests = raw;
    } catch {
      flash('err', '测试用例 JSON 格式无效，请检查语法。');
      return;
    }

    setBusyId('create');
    try {
      const res = await apiFetch('/api/control-plane/skills', {
        method: 'POST',
        body: JSON.stringify({
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          requiredTier,
          riskLevel,
          codeBody,
          tests: parsedTests,
        }),
      });
      flash('ok', `已创建候选技能「${res.skill.name}」(${res.skill.slug}@v${res.skill.version})`);
      setSlug('');
      setName('');
      setDescription('');
      await loadSkills();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '创建候选技能失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleValidate = async (skillId: string) => {
    setBusyId(`validate:${skillId}`);
    try {
      const res = await apiFetch(`/api/control-plane/skills/${encodeURIComponent(skillId)}/validate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      flash(
        res.report.passed ? 'ok' : 'err',
        res.report.passed
          ? `4 关沙箱验证全部通过（${res.report.passedTests}/${res.report.totalTests} 单测，均值 ${res.report.avgLatencyMs}ms），已进入人工审批`
          : `验证未通过：${res.report.securityFindings.join('；') || `${res.report.passedTests}/${res.report.totalTests} 单测通过`}`,
      );
      await loadSkills();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '沙箱验证失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (skillId: string) => {
    setBusyId(`approve:${skillId}`);
    try {
      const res = await apiFetch(`/api/control-plane/skills/${encodeURIComponent(skillId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      flash('ok', `技能「${res.skill.name}」已批准发布上线并生成回滚快照`);
      await loadSkills();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '审批发布失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleRollback = async (skillId: string) => {
    setBusyId(`rollback:${skillId}`);
    try {
      const res = await apiFetch(`/api/control-plane/skills/${encodeURIComponent(skillId)}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ reason: '总控中心技能工厂手动回滚' }),
      });
      flash('ok', `技能「${res.skill.name}」已回滚下线`);
      await loadSkills();
      onRefreshOverview();
    } catch (err: any) {
      flash('err', err?.message || '回滚技能失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleExecute = async (skillId: string) => {
    let parsedInput: Record<string, unknown> = {};
    try {
      parsedInput = JSON.parse(execInputJson || '{}');
    } catch {
      flash('err', '运行参数 JSON 格式不正确。');
      return;
    }
    setBusyId(`exec:${skillId}`);
    try {
      const res = await apiFetch(`/api/control-plane/skills/${encodeURIComponent(skillId)}/execute`, {
        method: 'POST',
        body: JSON.stringify({ input: parsedInput }),
      });
      setExecOutput({ skillId, ...res.result });
      flash(
        res.result.ok ? 'ok' : 'err',
        res.result.ok ? `沙箱试运行成功 (${res.result.latencyMs}ms)` : `运行失败：${res.result.error}`,
      );
      await loadSkills();
    } catch (err: any) {
      flash('err', err?.message || '执行技能失败');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">技能资产总数</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{stats.total}</div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">已发布线上技能</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.published}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">待人工审批</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.pending}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">待验证候选</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">{stats.candidates}</div>
        </div>
      </div>

      {/* Create Candidate Skill Form */}
      <form
        onSubmit={handleCreateSkill}
        className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Wrench className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              创建候选技能（零特权沙箱门禁）
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              新建技能默认处于候选态，必须通过静态安全扫描、最小权限审计、功能单测与性能基准 4 关验证并经人工批准方可上线。
            </p>
          </div>
          <button
            type="button"
            onClick={handleLoadSample}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            填入示例模板
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="唯一标识，如 text_metrics_analyzer"
            className="px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="技能名称，如 文本指标分析器"
            className="px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
          />
          <select
            value={requiredTier}
            onChange={(e) => setRequiredTier(e.target.value as 'read' | 'dev')}
            className="px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          >
            <option value="read">权限等级：只读 (read)</option>
            <option value="dev">权限等级：开发 (dev)</option>
          </select>
          <select
            value={riskLevel}
            onChange={(e) => setRiskLevel(e.target.value as 'low' | 'medium' | 'high')}
            className="px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
          >
            <option value="low">风险评级：低风险</option>
            <option value="medium">风险评级：中风险</option>
            <option value="high">风险评级：高风险</option>
          </select>
        </div>

        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="简要描述技能用途与输入输出边界"
          className="w-full px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              沙箱执行函数体（入参为 input，禁止访问网络/文件系统/环境变量）
            </label>
            <textarea
              rows={5}
              value={codeBody}
              onChange={(e) => setCodeBody(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              功能测试用例数组（JSON）
            </label>
            <textarea
              rows={5}
              value={testsJson}
              onChange={(e) => setTestsJson(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 focus:outline-none focus:ring-1 focus:ring-slate-400"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busyId === 'create'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {busyId === 'create' ? '正在提交...' : '注册候选技能'}
          </button>
        </div>
      </form>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-white/5 rounded-lg overflow-x-auto">
          {[
            { key: 'all', label: '全部' },
            { key: 'candidate', label: '待验证' },
            { key: 'pending_approval', label: '待审批' },
            { key: 'published', label: '已上线' },
            { key: 'rejected', label: '未通过' },
            { key: 'rolled_back', label: '已回滚' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setStatusFilter(item.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap shrink-0 ${
                statusFilter === item.key
                  ? 'bg-white dark:bg-[#111622] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索技能标识或描述"
              className="pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadSkills()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>
      </div>

      {/* Skill List */}
      <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg divide-y divide-slate-200 dark:divide-white/10">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">正在加载技能工厂注册表...</div>
        ) : skills.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200">暂无技能记录</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              点击上方“填入示例模板”并提交，即可体验 4 关沙箱验证、人工审批上线与零特权在线试运行。
            </p>
          </div>
        ) : (
          skills.map((skill) => {
            const successRate =
              skill.usageCount > 0 ? Math.round((skill.successCount / skill.usageCount) * 100) : null;
            const isExecOpen = execSkillId === skill.skillId;
            return (
              <div key={skill.skillId} className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{skill.name}</span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {skill.slug}@v{skill.version}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{skill.description}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span
                        className={
                          skill.status === 'published'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : skill.status === 'pending_approval'
                              ? 'text-amber-600 dark:text-amber-400 font-medium'
                              : skill.status === 'rejected'
                                ? 'text-red-600 dark:text-red-400 font-medium'
                                : ''
                        }
                      >
                        状态：{STATUS_LABELS[skill.status]}
                      </span>
                      <span>·</span>
                      <span>权限：{skill.permissions.requiredTier}</span>
                      <span>·</span>
                      <span>风险：{skill.riskLevel}</span>
                      <span>·</span>
                      <span>调用 {skill.usageCount} 次</span>
                      {successRate !== null && (
                        <>
                          <span>·</span>
                          <span>成功率 {successRate}%</span>
                        </>
                      )}
                      {skill.avgLatencyMs > 0 && (
                        <>
                          <span>·</span>
                          <span>均值 {skill.avgLatencyMs}ms</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(skill.status === 'candidate' || skill.status === 'rejected') && (
                      <button
                        type="button"
                        disabled={busyId === `validate:${skill.skillId}`}
                        onClick={() => void handleValidate(skill.skillId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 dark:border-white/20 text-xs font-medium hover:bg-slate-50 dark:hover:bg-white/5 whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        4 关沙箱验证
                      </button>
                    )}
                    {skill.status === 'pending_approval' && (
                      <button
                        type="button"
                        disabled={busyId === `approve:${skill.skillId}`}
                        onClick={() => void handleApprove(skill.skillId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        批准上线
                      </button>
                    )}
                    {skill.status === 'published' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setExecSkillId(isExecOpen ? null : skill.skillId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isExecOpen ? '收起试运行' : '在线试运行'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `rollback:${skill.skillId}`}
                          onClick={() => void handleRollback(skill.skillId)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          回滚下线
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* 4-Gate Validation Summary */}
                {skill.validationReport && (
                  <div className="pt-2 border-t border-slate-100 dark:border-white/5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      {skill.validationReport.securityPassed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600" />
                      )}
                      安全扫描：{skill.validationReport.securityPassed ? '通过' : skill.validationReport.securityFindings.join(' / ')}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {skill.validationReport.permissionPassed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600" />
                      )}
                      最小权限：{skill.validationReport.permissionPassed ? '合规' : '越权'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {skill.validationReport.functionalPassed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600" />
                      )}
                      功能单测：{skill.validationReport.passedTests}/{skill.validationReport.totalTests}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {skill.validationReport.perfPassed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600" />
                      )}
                      性能基准：{skill.validationReport.avgLatencyMs}ms
                    </span>
                  </div>
                )}

                {/* Inline Sandbox Runner */}
                {isExecOpen && (
                  <div className="pt-3 border-t border-slate-100 dark:border-white/5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                      <Terminal className="w-3.5 h-3.5" />
                      零特权沙箱试运行输入（JSON）
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={execInputJson}
                        onChange={(e) => setExecInputJson(e.target.value)}
                        className="flex-1 px-3 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5"
                      />
                      <button
                        type="button"
                        disabled={busyId === `exec:${skill.skillId}`}
                        onClick={() => void handleExecute(skill.skillId)}
                        className="px-4 py-1.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                      >
                        {busyId === `exec:${skill.skillId}` ? '执行中...' : '立即执行'}
                      </button>
                    </div>
                    {execOutput && execOutput.skillId === skill.skillId && (
                      <pre className="p-3 rounded-md bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-[11px] font-mono overflow-x-auto tabular-nums">
                        {JSON.stringify(execOutput, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

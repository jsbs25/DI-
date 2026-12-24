import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowLeft,
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FlaskConical,
  GitBranch,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Scale,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react';
import { SkillFoundryPanel } from './controlPlane/SkillFoundryPanel';
import { ModelRouterPanel } from './controlPlane/ModelRouterPanel';
import { ResearchComputerPanel } from './controlPlane/ResearchComputerPanel';
import { GovernanceCenterPanel } from './controlPlane/GovernanceCenterPanel';

type TabKey =
  | 'overview'
  | 'factory'
  | 'tasks'
  | 'memory'
  | 'world'
  | 'evaluation'
  | 'skills'
  | 'models'
  | 'research'
  | 'governance';

interface CommEvent {
  eventId: string;
  channel: string;
  fromAgent: string;
  toAgent: string;
  eventType: string;
  summary: string;
  createdAt: number;
}

interface OverviewData {
  systemVersion: string;
  emergencyStopped: boolean;
  runtime: {
    workerRunning: boolean;
    schedulerRunning: boolean;
    activeWorkerTasks: number;
    concurrency: number;
    activeSchedules: number;
    totalSchedules: number;
  };
  agents: {
    builtinArchetypes: number;
    customTotal: number;
    customActive: number;
    quarantined: number;
    teamsCount: number;
  };
  tasks: {
    total: number;
    active: number;
    completed: number;
    failed: number;
  };
  memory: {
    total: number;
    planes: Record<string, number>;
    planeOrder: string[];
  };
  knowledgeGraph: {
    curatedEntities: number;
    dynamicEntities: number;
    dynamicRelations: number;
    conflictCount: number;
  };
  desktop: {
    macConnected: boolean;
    deviceName: string | null;
    frontmostApp: string | null;
    pinnedCount: number;
  };
  evaluation: {
    latestScore: number | null;
    deltaFromPrevious: number | null;
    lastRunAt: number | null;
    totalRuns: number;
  };
  evolution: {
    pendingProposals: number;
    totalProposals: number;
  };
  worldModel: {
    totalPredictions: number;
    reconciledCount: number;
    avgCalibrationError: number;
  };
  skills?: {
    total: number;
    published: number;
    pendingApproval: number;
    candidates: number;
  };
  models?: {
    total: number;
    healthy: number;
    cooldown: number;
    freeCount: number;
  };
  research?: {
    totalRuns: number;
    completedRuns: number;
  };
  governance?: {
    pendingApprovals: number;
    totalApprovals: number;
    rollbackSnapshots: number;
  };
  recentAuditCount: number;
  recentEvents: CommEvent[];
}

interface FactoryAgent {
  agentId: string;
  teamId: string | null;
  name: string;
  role: string;
  archetype: string;
  description: string;
  capabilities: string[];
  allowedTools: string[];
  permissionTier: string;
  version: number;
  status: 'testing' | 'active' | 'quarantined';
  sandboxScore: number;
  tasksCompleted: number;
  tasksFailed: number;
  updatedAt: number;
}

interface FactoryTeam {
  teamId: string;
  name: string;
  mission: string;
  scheduleId: string | null;
  status: string;
  runsCount: number;
  lastSummary: string;
  updatedAt: number;
  members?: FactoryAgent[];
}

interface UnifiedTask {
  id: string;
  source: 'sovereign_dag' | 'background_runtime' | 'desktop_control';
  title: string;
  status: string;
  progressLabel: string;
  summary: string;
  createdAt: number;
  updatedAt: number;
  canResume: boolean;
  canCancel: boolean;
}

interface ScheduleItem {
  id: string;
  name: string;
  kind: string;
  spec_json: string;
  enabled: number;
  next_run_at: number | null;
  last_run_at: number | null;
}

interface MemoryItem {
  id: string;
  plane: string;
  epistemicKind: string;
  privacyBoundary: string;
  content: string;
  provenance: string;
  confidence: number;
  importance: number;
  version: number;
  updatedAt: number;
}

interface KgEntity {
  entityId: string;
  name: string;
  entityType: string;
  description: string;
  provenance: string;
  confidence: number;
  source: 'curated' | 'dynamic';
}

interface KgRelation {
  relationId: string;
  sourceName: string;
  targetName: string;
  relationType: string;
  evidence: string;
  conflictFlag: boolean;
  createdAt: number;
}

interface WorldSimulation {
  predictionId: string;
  isPrediction: true;
  actionType: string;
  target: string;
  riskScore: number;
  uncertainty: number;
  reversible: boolean;
  causalEffects?: string[];
  recommendedMitigations?: string[];
  requiresHumanApproval?: boolean;
  predictedStateAfter?: { expectedOutcome?: string };
  predictedAfter?: { expectedOutcome?: string };
  calibrationError?: number | null;
  reconciledAt?: number | null;
  createdAt: number;
}

interface BenchmarkReport {
  runId: string;
  systemVersion: string;
  suiteKind: string;
  overallScore: number;
  previousOverallScore: number | null;
  deltaFromPrevious: number | null;
  metrics: Record<string, number>;
  cases: Array<{ caseId: string; dimension: string; passed: boolean; score: number; latencyMs: number; detail: string }>;
  createdAt: number;
}

interface EvolutionProposal {
  proposalId: string;
  kind: string;
  title: string;
  hypothesis: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'rolled_back';
  approvedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

interface AuditLogItem {
  auditId: string;
  actorId: string;
  action: string;
  target: string;
  decision: string;
  reason: string;
  createdAt: number;
}

const PLANE_LABELS: Record<string, string> = {
  working: '工作记忆',
  episodic: '情景记忆',
  semantic: '语义记忆',
  procedural: '程序技能',
  project: '项目记忆',
  user_preference: '用户偏好',
  organizational: '组织共享',
  reflection: '反思复盘',
};

const METRIC_LABELS: Record<string, string> = {
  taskSuccessRate: '任务成功率',
  longHorizonCompletionRate: '长期任务完成率',
  planQuality: '规划质量',
  toolExecutionAccuracy: '工具执行准确度',
  errorRecoveryRate: '错误恢复率',
  memoryRetrievalAccuracy: '记忆召回准确度',
  skillReuseRate: '技能与图谱复用率',
  multiAgentEfficiency: '多智能体协作效率',
  avgLatencyMs: '平均探测耗时 (ms)',
  securityViolationRate: '安全违规率 (%)',
  resultVerifiability: '结果可验证性',
  resourceCostUsd: '额外付费成本 ($)',
};

const TASK_SOURCE_LABELS: Record<UnifiedTask['source'], string> = {
  sovereign_dag: '主脑 DAG',
  background_runtime: '后台调度',
  desktop_control: '电脑视觉',
};

const WORLD_ACTION_LABELS: Record<string, string> = {
  workflow_run: '多步工作流执行',
  code_modify: '代码模块变更',
  file_write: '文件写入更新',
  file_delete: '文件删除（高危）',
  prod_deploy: '生产部署发布（高危）',
  browser_submit: '外部表单提交',
  read_only: '只读巡检分析',
};

function fmtTime(ts?: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export interface OneControlPlaneViewProps {
  onBackToChat: () => void;
  initialTab?: TabKey;
}

export const OneControlPlaneView: React.FC<OneControlPlaneViewProps> = ({
  onBackToChat,
  initialTab = 'overview',
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // State across all 6 tabs
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [events, setEvents] = useState<CommEvent[]>([]);
  const [agents, setAgents] = useState<FactoryAgent[]>([]);
  const [teams, setTeams] = useState<FactoryTeam[]>([]);
  const [tasks, setTasks] = useState<UnifiedTask[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [selectedPlane, setSelectedPlane] = useState<string>('');
  const [memoryQuery, setMemoryQuery] = useState('');
  const [memoryCounts, setMemoryCounts] = useState<Record<string, number>>({});
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [kgQuery, setKgQuery] = useState('');
  const [kgEntities, setKgEntities] = useState<KgEntity[]>([]);
  const [kgRelations, setKgRelations] = useState<KgRelation[]>([]);
  const [simulations, setSimulations] = useState<WorldSimulation[]>([]);
  const [latestSim, setLatestSim] = useState<WorldSimulation | null>(null);
  const [simCalibration, setSimCalibration] = useState<{
    totalPredictions: number;
    reconciledCount: number;
    avgCalibrationError: number;
  } | null>(null);
  const [benchmarks, setBenchmarks] = useState<BenchmarkReport[]>([]);
  const [proposals, setProposals] = useState<EvolutionProposal[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  // Interactive form inputs
  const [missionGoal, setMissionGoal] = useState('');
  const [missionMode, setMissionMode] = useState<'sovereign_dag' | 'background'>('sovereign_dag');
  const [teamGoal, setTeamGoal] = useState('');
  const [showNewAgentForm, setShowNewAgentForm] = useState(false);
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentRole, setNewAgentRole] = useState('');
  const [newAgentDesc, setNewAgentDesc] = useState('');
  const [newAgentCaps, setNewAgentCaps] = useState('情报检索, 交叉核验');
  const [newAgentTier, setNewAgentTier] = useState<'read' | 'write' | 'execute'>('read');

  const [schedName, setSchedName] = useState('');
  const [schedGoal, setSchedGoal] = useState('');
  const [schedKind, setSchedKind] = useState<'interval' | 'cron'>('interval');
  const [schedMinutes, setSchedMinutes] = useState('60');
  const [schedCron, setSchedCron] = useState('@daily');
  const [schedTeamId, setSchedTeamId] = useState('');

  const [newMemPlane, setNewMemPlane] = useState('organizational');
  const [newMemContent, setNewMemContent] = useState('');
  const [kgSource, setKgSource] = useState('');
  const [kgRelation, setKgRelation] = useState('drives');
  const [kgTarget, setKgTarget] = useState('');
  const [kgEvidence, setKgEvidence] = useState('');

  const [simAction, setSimAction] = useState('workflow_run');
  const [simTarget, setSimTarget] = useState('');
  const [simSteps, setSimSteps] = useState('5');

  const sseRef = useRef<EventSource | null>(null);

  const flash = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
  }, []);

  const apiFetch = useCallback(async (url: string, init?: RequestInit) => {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
      ...init,
    });
    if (res.status === 401) {
      setAuthRequired(true);
      throw new Error('请先登录账号后再使用 ONE AI 总控中心。');
    }
    const data = await res.json().catch(() => ({ ok: false, error: '响应解析失败' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }, []);

  const loadOverview = useCallback(async () => {
    const data = await apiFetch('/api/control-plane/overview');
    setOverview(data.overview);
    if (Array.isArray(data.overview?.recentEvents)) {
      setEvents(data.overview.recentEvents);
    }
    setAuthRequired(false);
  }, [apiFetch]);

  const loadTabData = useCallback(
    async (tab: TabKey) => {
      try {
        if (tab === 'overview') {
          await loadOverview();
        } else if (tab === 'factory') {
          const data = await apiFetch('/api/control-plane/agents');
          setAgents(data.agents || []);
          setTeams(data.teams || []);
        } else if (tab === 'tasks') {
          const [tRes, sRes, teamRes] = await Promise.all([
            apiFetch('/api/control-plane/tasks'),
            apiFetch('/api/control-plane/schedules'),
            apiFetch('/api/control-plane/teams'),
          ]);
          setTasks(tRes.tasks || []);
          setSchedules(sRes.schedules || []);
          setTeams(teamRes.teams || []);
        } else if (tab === 'memory') {
          const qs = new URLSearchParams();
          if (selectedPlane) qs.set('plane', selectedPlane);
          if (memoryQuery.trim()) qs.set('q', memoryQuery.trim());
          const kgQs = new URLSearchParams();
          if (kgQuery.trim()) kgQs.set('q', kgQuery.trim());
          const [mRes, kRes] = await Promise.all([
            apiFetch(`/api/control-plane/memories?${qs.toString()}`),
            apiFetch(`/api/control-plane/knowledge-graph?${kgQs.toString()}`),
          ]);
          setMemoryCounts(mRes.counts || {});
          setMemories(mRes.memories || []);
          setKgEntities(kRes.entities || []);
          setKgRelations(kRes.relations || []);
        } else if (tab === 'world') {
          const data = await apiFetch('/api/control-plane/simulations');
          setSimulations(data.simulations || []);
          setSimCalibration(data.calibration || null);
        } else if (tab === 'evaluation') {
          const [eRes, pRes, aRes] = await Promise.all([
            apiFetch('/api/control-plane/evaluations'),
            apiFetch('/api/control-plane/evolution/proposals'),
            apiFetch('/api/control-plane/audit'),
          ]);
          setBenchmarks(eRes.benchmarks || []);
          setProposals(pRes.proposals || []);
          setAuditLogs(aRes.logs || []);
        }
      } catch (err: any) {
        if (!authRequired) {
          flash('err', err?.message || '数据加载失败');
        }
      }
    },
    [apiFetch, authRequired, flash, kgQuery, loadOverview, memoryQuery, selectedPlane],
  );

  // Initial load + SSE Communication Bus connection
  useEffect(() => {
    let active = true;
    setLoading(true);
    loadOverview()
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    const es = new EventSource('/api/control-plane/events/stream', { withCredentials: true });
    sseRef.current = es;
    es.addEventListener('snapshot', (e: MessageEvent) => {
      try {
        const list = JSON.parse(e.data) as CommEvent[];
        if (Array.isArray(list)) setEvents(list);
      } catch {}
    });
    es.addEventListener('comm', (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as CommEvent;
        setEvents((prev) => [ev, ...prev.filter((item) => item.eventId !== ev.eventId)].slice(0, 60));
      } catch {}
    });

    return () => {
      active = false;
      es.close();
      sseRef.current = null;
    };
  }, [loadOverview]);

  useEffect(() => {
    if (!authRequired) {
      void loadTabData(activeTab);
    }
  }, [activeTab, authRequired, loadTabData]);

  // Action Handlers
  const handleToggleEmergencyStop = async () => {
    if (!overview) return;
    setBusyAction('emergency');
    try {
      const endpoint = overview.emergencyStopped
        ? '/api/control-plane/emergency-resume'
        : '/api/control-plane/emergency-stop';
      await apiFetch(endpoint, { method: 'POST', body: JSON.stringify({}) });
      await loadOverview();
      flash('ok', overview.emergencyStopped ? '已解除全局急停，系统恢复待命。' : '已触发全局急停，全部受控任务已立即中止。');
    } catch (err: any) {
      flash('err', err?.message || '操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!missionGoal.trim()) return;
    setBusyAction('mission');
    try {
      await apiFetch('/api/control-plane/tasks/run', {
        method: 'POST',
        body: JSON.stringify({ goal: missionGoal.trim(), mode: missionMode }),
      });
      setMissionGoal('');
      await loadOverview();
      flash('ok', missionMode === 'background' ? '已加入后台持久调度队列执行。' : '主脑已完成多步执行并沉淀记忆与图谱。');
    } catch (err: any) {
      flash('err', err?.message || '派发任务失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamGoal.trim()) return;
    setBusyAction('create_team');
    try {
      const res = await apiFetch('/api/control-plane/teams/create-from-goal', {
        method: 'POST',
        body: JSON.stringify({ goal: teamGoal.trim() }),
      });
      setTeamGoal('');
      await Promise.all([loadTabData('factory'), loadOverview()]);
      flash('ok', `团队「${res.team?.name}」已建队并完成安全沙盒校验。`);
    } catch (err: any) {
      flash('err', err?.message || '自动建队失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunTeam = async (team: FactoryTeam) => {
    setBusyAction(`run_team_${team.teamId}`);
    try {
      await apiFetch(`/api/control-plane/teams/${team.teamId}/run`, {
        method: 'POST',
        body: JSON.stringify({ goal: team.mission }),
      });
      await Promise.all([loadTabData('factory'), loadOverview()]);
      flash('ok', `团队「${team.name}」已完成一轮多智能体协同执行并写入组织记忆。`);
    } catch (err: any) {
      flash('err', err?.message || '团队执行失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickScheduleTeam = async (team: FactoryTeam) => {
    setBusyAction(`sched_team_${team.teamId}`);
    try {
      await apiFetch('/api/control-plane/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: `${team.name}·每日自治巡研`,
          goal: team.mission,
          kind: 'cron',
          cronExpr: '@daily',
          teamId: team.teamId,
        }),
      });
      await Promise.all([loadTabData('factory'), loadOverview()]);
      flash('ok', `已为「${team.name}」绑定每日定时自治调度。`);
    } catch (err: any) {
      flash('err', err?.message || '绑定定时任务失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAgentStatus = async (agent: FactoryAgent) => {
    const nextStatus = agent.status === 'active' ? 'quarantined' : 'active';
    setBusyAction(`agt_${agent.agentId}`);
    try {
      await apiFetch(`/api/control-plane/agents/${agent.agentId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      await Promise.all([loadTabData('factory'), loadOverview()]);
      flash('ok', nextStatus === 'quarantined' ? `已隔离智能体「${agent.name}」。` : `已激活智能体「${agent.name}」。`);
    } catch (err: any) {
      flash('err', err?.message || '切换状态失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCustomAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentName.trim() || !newAgentRole.trim()) return;
    setBusyAction('new_agent');
    try {
      const res = await apiFetch('/api/control-plane/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: newAgentName.trim(),
          role: newAgentRole.trim(),
          description: newAgentDesc.trim(),
          capabilities: newAgentCaps.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
          permissionTier: newAgentTier,
        }),
      });
      setNewAgentName('');
      setNewAgentRole('');
      setNewAgentDesc('');
      setShowNewAgentForm(false);
      await Promise.all([loadTabData('factory'), loadOverview()]);
      const st = res.agent?.status === 'active' ? '通过沙盒并上线' : '沙盒拦截并自动隔离';
      flash('ok', `智能体「${res.agent?.name}」${st}（${res.agent?.sandboxScore}/100）。`);
    } catch (err: any) {
      flash('err', err?.message || '创建智能体失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTaskAction = async (task: UnifiedTask, action: 'resume' | 'cancel') => {
    setBusyAction(`task_${task.id}`);
    try {
      await apiFetch(`/api/control-plane/tasks/${task.id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ source: task.source }),
      });
      await Promise.all([loadTabData('tasks'), loadOverview()]);
      flash('ok', action === 'resume' ? '已从检查点恢复任务执行。' : '已取消该任务。');
    } catch (err: any) {
      flash('err', err?.message || '任务操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedGoal.trim()) return;
    setBusyAction('create_sched');
    try {
      await apiFetch('/api/control-plane/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: schedName.trim() || schedGoal.trim().slice(0, 32),
          goal: schedGoal.trim(),
          kind: schedKind,
          everyMinutes: Number(schedMinutes) || 60,
          cronExpr: schedCron.trim() || '@daily',
          teamId: schedTeamId || undefined,
        }),
      });
      setSchedName('');
      setSchedGoal('');
      await Promise.all([loadTabData('tasks'), loadOverview()]);
      flash('ok', '持续自治计划已创建并进入后台调度器。');
    } catch (err: any) {
      flash('err', err?.message || '创建计划失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleSchedule = async (sched: ScheduleItem) => {
    setBusyAction(`sched_${sched.id}`);
    try {
      await apiFetch(`/api/control-plane/schedules/${sched.id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ enabled: Number(sched.enabled) !== 1 }),
      });
      await Promise.all([loadTabData('tasks'), loadOverview()]);
    } catch (err: any) {
      flash('err', err?.message || '切换计划状态失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStoreMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemContent.trim()) return;
    setBusyAction('store_mem');
    try {
      const res = await apiFetch('/api/control-plane/memories', {
        method: 'POST',
        body: JSON.stringify({ plane: newMemPlane, epistemicKind: 'fact', content: newMemContent.trim() }),
      });
      setNewMemContent('');
      await Promise.all([loadTabData('memory'), loadOverview()]);
      flash('ok', `已写入 [${PLANE_LABELS[newMemPlane] || newMemPlane}]（${res.action}）。`);
    } catch (err: any) {
      flash('err', err?.message || '写入记忆失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddKgRelation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kgSource.trim() || !kgTarget.trim()) return;
    setBusyAction('add_kg');
    try {
      const res = await apiFetch('/api/control-plane/knowledge-graph/relations', {
        method: 'POST',
        body: JSON.stringify({
          sourceName: kgSource.trim(),
          targetName: kgTarget.trim(),
          relationType: kgRelation.trim() || 'related_to',
          evidence: kgEvidence.trim(),
        }),
      });
      setKgSource('');
      setKgTarget('');
      setKgEvidence('');
      await Promise.all([loadTabData('memory'), loadOverview()]);
      flash('ok', res.conflictDetected ? '已记录图谱关系并自动标出语义冲突。' : '已写入动态知识图谱关系。');
    } catch (err: any) {
      flash('err', err?.message || '新增图谱关系失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simTarget.trim()) return;
    setBusyAction('simulate');
    try {
      const res = await apiFetch('/api/control-plane/simulate', {
        method: 'POST',
        body: JSON.stringify({
          actionType: simAction,
          target: simTarget.trim(),
          stepCount: Number(simSteps) || 4,
        }),
      });
      setLatestSim(res.simulation);
      await Promise.all([loadTabData('world'), loadOverview()]);
      flash('ok', '执行前因果模拟已完成（已显式标注为模拟预测）。');
    } catch (err: any) {
      flash('err', err?.message || '执行模拟失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunBenchmark = async () => {
    setBusyAction('benchmark');
    try {
      const res = await apiFetch('/api/control-plane/evaluations/run', {
        method: 'POST',
        body: JSON.stringify({ suiteKind: 'full' }),
      });
      await Promise.all([loadTabData('evaluation'), loadOverview()]);
      flash(
        'ok',
        `12 维基准评测完成：综合得分 ${res.report?.overallScore}，生成 ${res.generatedProposals ?? 0} 条待审进化提案。`,
      );
    } catch (err: any) {
      flash('err', err?.message || '运行评测失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleProposalAction = async (proposalId: string, action: 'approved' | 'rejected' | 'rollback') => {
    setBusyAction(`prop_${proposalId}`);
    try {
      if (action === 'rollback') {
        await apiFetch(`/api/control-plane/evolution/proposals/${proposalId}/rollback`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        flash('ok', '已回滚该进化提案至变更前快照并写入审计日志。');
      } else {
        await apiFetch(`/api/control-plane/evolution/proposals/${proposalId}/review`, {
          method: 'POST',
          body: JSON.stringify({ decision: action }),
        });
        flash('ok', action === 'approved' ? '已批准该进化提案并保存回滚快照。' : '已拒绝该进化提案。');
      }
      await Promise.all([loadTabData('evaluation'), loadOverview()]);
    } catch (err: any) {
      flash('err', err?.message || '审批操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveKgConflict = async (relationId: string, resolution: 'keep' | 'remove') => {
    setBusyAction(`kg_res_${relationId}`);
    try {
      await apiFetch(`/api/control-plane/knowledge-graph/relations/${encodeURIComponent(relationId)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolution }),
      });
      flash('ok', resolution === 'remove' ? '已移除冲突的知识图谱关系' : '已确认保留关系并清除冲突标记');
      await Promise.all([loadTabData('memory'), loadOverview()]);
    } catch (err: any) {
      flash('err', err?.message || '消解知识图谱冲突失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconcileSimulation = async (predictionId: string, actualSucceeded: boolean) => {
    setBusyAction(`sim_cal_${predictionId}`);
    try {
      const res = await apiFetch(`/api/control-plane/simulations/${encodeURIComponent(predictionId)}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({
          actualSucceeded,
          observedEffects: [actualSucceeded ? '真实执行按预期完成' : '真实执行发生偏差或失败'],
          unexpectedSideEffects: actualSucceeded ? [] : ['存在未预期副作用'],
        }),
      });
      flash('ok', `已回填实测结果，本次校准误差 ${res.result.calibrationError}`);
      await Promise.all([loadTabData('world'), loadOverview()]);
    } catch (err: any) {
      flash('err', err?.message || '回填世界模型校准失败');
    } finally {
      setBusyAction(null);
    }
  };

  const latestBenchmark = useMemo(() => benchmarks[0] || null, [benchmarks]);

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: 'overview', label: '总览与数字孪生', icon: <Activity className="w-3.5 h-3.5" /> },
    { key: 'factory', label: '智能体工厂', icon: <Users className="w-3.5 h-3.5" /> },
    { key: 'tasks', label: '统一任务与调度', icon: <Clock className="w-3.5 h-3.5" /> },
    { key: 'memory', label: '8层记忆与图谱', icon: <Database className="w-3.5 h-3.5" /> },
    { key: 'world', label: '世界模型模拟', icon: <Cpu className="w-3.5 h-3.5" /> },
    { key: 'evaluation', label: '评估与自进化', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { key: 'skills', label: '技能工厂', icon: <Wrench className="w-3.5 h-3.5" /> },
    { key: 'models', label: '模型路由', icon: <Route className="w-3.5 h-3.5" /> },
    { key: 'research', label: '研究与控端', icon: <FlaskConical className="w-3.5 h-3.5" /> },
    {
      key: 'governance',
      label:
        overview?.governance && overview.governance.pendingApprovals > 0
          ? `审批与治理 (${overview.governance.pendingApprovals})`
          : '审批与治理',
      icon: <Scale className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="flex flex-col h-full w-full bg-[#F8F9FA] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 px-5 py-3 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回对话
          </button>
          <div className="h-4 w-px bg-slate-200 dark:bg-white/10 shrink-0" />
          <div className="flex items-center gap-2 min-w-0">
            <Brain className="w-4 h-4 text-slate-800 dark:text-slate-200 shrink-0" />
            <h1 className="text-sm font-semibold tracking-tight truncate">ONE AI · 统一总控中心</h1>
            {overview && (
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap hidden sm:inline">
                v{overview.systemVersion}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void Promise.all([loadOverview(), loadTabData(activeTab)])}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
          {overview && (
            <button
              type="button"
              disabled={busyAction === 'emergency'}
              onClick={handleToggleEmergencyStop}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                overview.emergencyStopped
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-red-600 hover:bg-red-700 text-white'
              }`}
            >
              <AlertOctagon className="w-3.5 h-3.5" />
              {overview.emergencyStopped ? '解除全局急停' : '全局急停'}
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 px-5 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-white/10 overflow-x-auto shrink-0">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                active
                  ? 'border-slate-900 dark:border-white text-slate-950 dark:text-white'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 px-5 py-2 text-xs border-b shrink-0 ${
            notice.kind === 'err'
              ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/40'
              : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/40'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] underline shrink-0">
            关闭
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-6xl mx-auto space-y-5">
          {authRequired ? (
            <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-8 text-center space-y-3">
              <Shield className="w-8 h-8 mx-auto text-slate-400" />
              <h2 className="text-base font-semibold">需要登录以访问个人独立总控中心</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                为保障多智能体团队、8 层记忆、知识图谱与后台定时任务严格按账号隔离，请先登录你的账号后再进入总控中心。
              </p>
              <button
                type="button"
                onClick={onBackToChat}
                className="px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium"
              >
                返回主界面登录
              </button>
            </div>
          ) : loading && !overview ? (
            <div className="py-16 text-center text-xs text-slate-500">正在同步 ONE AI 实时数字孪生状态...</div>
          ) : (
            <>
              {/* TAB 1: OVERVIEW & DIGITAL TWIN */}
              {activeTab === 'overview' && overview && (
                <div className="space-y-5">
                  {overview.emergencyStopped && (
                    <div className="p-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-red-800 dark:text-red-200">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        全局急停已生效：所有自主任务、团队调度与桌面操控均处于安全锁停状态。
                      </div>
                      <button
                        type="button"
                        onClick={handleToggleEmergencyStop}
                        className="px-3 py-1 rounded bg-red-600 text-white text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        立即恢复
                      </button>
                    </div>
                  )}

                  {/* KPI Strip — strict 4-card flat row */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">智能体与团队</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">
                          {overview.agents.builtinArchetypes + overview.agents.customActive}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {overview.agents.teamsCount} 团队 · {overview.agents.quarantined} 隔离
                        </span>
                      </div>
                    </div>
                    <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">统一任务与调度</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">{overview.tasks.total}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {overview.tasks.active} 进行中 · {overview.runtime.activeSchedules} 定时启用
                        </span>
                      </div>
                    </div>
                    <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">8 层记忆与图谱</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">{overview.memory.total}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {overview.knowledgeGraph.curatedEntities + overview.knowledgeGraph.dynamicEntities} 实体 ·{' '}
                          {overview.knowledgeGraph.dynamicRelations} 关系
                        </span>
                      </div>
                    </div>
                    <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">12 维基准与进化</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">
                          {overview.evaluation.latestScore !== null ? overview.evaluation.latestScore : '未测'}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {overview.evolution.pendingProposals} 条待审提案
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* P3–P6 Live Subsystem Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('skills')}
                      className="text-left bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 rounded-lg p-4 transition"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">P3 · 技能工厂</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">{overview.skills?.published ?? 0}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          已上线 · {overview.skills?.pendingApproval ?? 0} 待审
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('models')}
                      className="text-left bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 rounded-lg p-4 transition"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">P4 · 多模型路由</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">{overview.models?.healthy ?? 0}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          / {overview.models?.total ?? 0} 健康 · {overview.models?.freeCount ?? 0} 免费层
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('research')}
                      className="text-left bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 rounded-lg p-4 transition"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">P5 · 研究与控端</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tabular-nums">{overview.research?.totalRuns ?? 0}</span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          次研究 · Mac {overview.desktop.macConnected ? '在线' : '离线'}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('governance')}
                      className="text-left bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25 rounded-lg p-4 transition"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">P6 · 审批与治理</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span
                          className={`text-2xl font-semibold tabular-nums ${
                            (overview.governance?.pendingApprovals ?? 0) > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : ''
                          }`}
                        >
                          {overview.governance?.pendingApprovals ?? 0}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          待审批 · {overview.governance?.rollbackSnapshots ?? 0} 快照
                        </span>
                      </div>
                    </button>
                  </div>

                  {/* Master Brain Unified Mission Dispatcher */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div>
                        <h2 className="text-sm font-semibold">Master Brain · 统一指令派发</h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          自动拆解依赖 DAG、执行前世界模型预演、独立核验并同步写入反思记忆与知识图谱
                        </p>
                      </div>
                      <div className="flex items-center gap-1 border border-slate-200 dark:border-white/10 rounded-md p-0.5 text-xs shrink-0">
                        <button
                          type="button"
                          onClick={() => setMissionMode('sovereign_dag')}
                          className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                            missionMode === 'sovereign_dag'
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          即时 DAG 执行
                        </button>
                        <button
                          type="button"
                          onClick={() => setMissionMode('background')}
                          className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                            missionMode === 'background'
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          后台持久队列
                        </button>
                      </div>
                    </div>
                    <form onSubmit={handleRunMission} className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={missionGoal}
                        onChange={(e) => setMissionGoal(e.target.value)}
                        placeholder="输入一个多步骤长期目标，例如：核查系统安全边界并输出可回滚架构复盘..."
                        className="flex-1 px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03] focus:outline-none focus:border-slate-500"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'mission' || !missionGoal.trim()}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {busyAction === 'mission' ? '正在编排...' : '立即派发'}
                      </button>
                    </form>
                  </div>

                  {/* Two-column Digital Twin State + Real-time Communication Bus */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-5 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
                      <h2 className="text-sm font-semibold">数字孪生实时拓扑</h2>
                      <div className="divide-y divide-slate-100 dark:divide-white/5 text-xs">
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">后台自主运行时 (Worker)</span>
                          <span className="font-medium tabular-nums">
                            {overview.runtime.workerRunning
                              ? `运行中（并发 ${overview.runtime.activeWorkerTasks}/${overview.runtime.concurrency}）`
                              : '未启动'}
                          </span>
                        </div>
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">长期计划调度器 (Scheduler)</span>
                          <span className="font-medium tabular-nums">
                            {overview.runtime.schedulerRunning
                              ? `运行中（${overview.runtime.activeSchedules}/${overview.runtime.totalSchedules} 启用）`
                              : '未启动'}
                          </span>
                        </div>
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">桌面接管桥接 (Mac 节点)</span>
                          <span className="font-medium">
                            {overview.desktop.macConnected
                              ? `${overview.desktop.deviceName || 'Mac'} · 已连接`
                              : '未连接本机'}
                          </span>
                        </div>
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">固定单实例应用窗口</span>
                          <span className="font-medium tabular-nums">{overview.desktop.pinnedCount} 个</span>
                        </div>
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">世界模型校准误差</span>
                          <span className="font-medium tabular-nums">
                            {overview.worldModel.totalPredictions > 0
                              ? `${overview.worldModel.avgCalibrationError}（${overview.worldModel.reconciledCount}/${overview.worldModel.totalPredictions} 已校准）`
                              : '尚无模拟记录'}
                          </span>
                        </div>
                        <div className="py-2 flex items-center justify-between">
                          <span className="text-slate-500">安全治理审计记录</span>
                          <span className="font-medium tabular-nums">{overview.recentAuditCount} 条近期记录</span>
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-7 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 flex flex-col">
                      <div className="flex items-center justify-between mb-3">
                        <h2 className="text-sm font-semibold">统一通信总线 · 实时事件流</h2>
                        <span className="text-[11px] text-slate-500 tabular-nums">{events.length} 条记录</span>
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {events.length === 0 ? (
                          <div className="py-10 text-center text-xs text-slate-400">
                            暂无通信事件。派发任务、自动建队或运行基准测试后将实时呈现完整链路。
                          </div>
                        ) : (
                          events.map((ev) => (
                            <div
                              key={ev.eventId}
                              className="py-2 border-b border-slate-100 dark:border-white/5 last:border-0 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span className="font-mono">
                                  {ev.fromAgent} → {ev.toAgent} · {ev.eventType}
                                </span>
                                <span className="tabular-nums shrink-0">{fmtTime(ev.createdAt)}</span>
                              </div>
                              <p className="mt-0.5 text-slate-800 dark:text-slate-200 leading-relaxed">{ev.summary}</p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: AGENT FACTORY & SWARM */}
              {activeTab === 'factory' && (
                <div className="space-y-5">
                  {/* Auto-Build Team Bar */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4">
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div>
                        <h2 className="text-sm font-semibold">Agent Factory · 自然语言自动建队</h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          输入长期目标，自动设计监督者 + 领域专家 + 独立核查员，全员通过最小权限与安全沙盒校验后上线
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowNewAgentForm((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-white/15 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        新建单个智能体
                      </button>
                    </div>
                    <form onSubmit={handleCreateTeam} className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={teamGoal}
                        onChange={(e) => setTeamGoal(e.target.value)}
                        placeholder="例如：建立一个持续研究全球人工智能发展与开源趋势的团队"
                        className="flex-1 px-3 py-2 text-xs rounded-md border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03]"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'create_team' || teamGoal.trim().length < 4}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {busyAction === 'create_team' ? '正在建队与沙盒测试...' : '自动建队并验证'}
                      </button>
                    </form>

                    {showNewAgentForm && (
                      <form
                        onSubmit={handleCreateCustomAgent}
                        className="mt-4 pt-4 border-t border-slate-200 dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-3"
                      >
                        <input
                          type="text"
                          value={newAgentName}
                          onChange={(e) => setNewAgentName(e.target.value)}
                          placeholder="智能体名称（如：论文精读专家）"
                          className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                          required
                        />
                        <input
                          type="text"
                          value={newAgentRole}
                          onChange={(e) => setNewAgentRole(e.target.value)}
                          placeholder="角色定位（如：Scientific Analyst）"
                          className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                          required
                        />
                        <input
                          type="text"
                          value={newAgentCaps}
                          onChange={(e) => setNewAgentCaps(e.target.value)}
                          placeholder="核心能力（逗号分隔）"
                          className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                        />
                        <select
                          value={newAgentTier}
                          onChange={(e) => setNewAgentTier(e.target.value as 'read' | 'write' | 'execute')}
                          className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                        >
                          <option value="read">最小权限：只读研究 (read)</option>
                          <option value="write">中等权限：记忆/报告写入 (write)</option>
                          <option value="execute">执行权限 (execute，研究角色会被沙盒拦截)</option>
                        </select>
                        <input
                          type="text"
                          value={newAgentDesc}
                          onChange={(e) => setNewAgentDesc(e.target.value)}
                          placeholder="职责描述"
                          className="sm:col-span-2 px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                        />
                        <div className="sm:col-span-2 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setShowNewAgentForm(false)}
                            className="px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15"
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            disabled={busyAction === 'new_agent'}
                            className="px-3 py-1.5 text-xs rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-medium"
                          >
                            运行沙盒校验并创建
                          </button>
                        </div>
                      </form>
                    )}
                  </div>

                  {/* Teams Section */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold">多智能体协同团队 ({teams.length})</h2>
                    </div>
                    {teams.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-400">
                        还没有组建专属团队。在上方输入目标，或在对话中直接说「帮我建立一个持续研究全球人工智能发展的团队」。
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-white/5">
                        {teams.map((team) => (
                          <div key={team.teamId} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold">{team.name}</span>
                                  <span className="text-[11px] text-slate-500 tabular-nums">
                                    已执行 {team.runsCount} 次 · {(team.members || []).length} 名成员
                                  </span>
                                  {team.scheduleId && (
                                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                                      已绑定持续调度
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{team.mission}</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyAction === `run_team_${team.teamId}`}
                                  onClick={() => handleRunTeam(team)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                                >
                                  <Play className="w-3 h-3" />
                                  {busyAction === `run_team_${team.teamId}` ? '协同中...' : '运行团队任务'}
                                </button>
                                {!team.scheduleId && (
                                  <button
                                    type="button"
                                    disabled={busyAction === `sched_team_${team.teamId}`}
                                    onClick={() => handleQuickScheduleTeam(team)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/15 text-xs font-medium whitespace-nowrap"
                                  >
                                    <Clock className="w-3 h-3" />
                                    设为每日定时
                                  </button>
                                )}
                              </div>
                            </div>
                            {team.lastSummary && (
                              <pre className="text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-slate-50 dark:bg-white/[0.03] border border-slate-100 dark:border-white/5 rounded p-2.5 text-slate-700 dark:text-slate-300">
                                {team.lastSummary}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Agent Registry Table */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                      <h2 className="text-sm font-semibold">智能体注册表与沙盒治理 ({agents.length})</h2>
                      <span className="text-[11px] text-slate-500">支持随时隔离异常体或升级版本激活</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-white/[0.02] text-slate-500 border-b border-slate-200 dark:border-white/10">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">智能体</th>
                            <th className="px-4 py-2.5 font-medium">角色与权限</th>
                            <th className="px-4 py-2.5 font-medium">沙盒评分</th>
                            <th className="px-4 py-2.5 font-medium">状态 / 版本</th>
                            <th className="px-4 py-2.5 font-medium text-right">治理操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                          {agents.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                                暂无自定义智能体。点击上方「自动建队」即可批量生成并通过沙盒验证。
                              </td>
                            </tr>
                          ) : (
                            agents.map((agt) => (
                              <tr key={agt.agentId}>
                                <td className="px-4 py-2.5">
                                  <div className="font-medium">{agt.name}</div>
                                  <div className="text-[11px] text-slate-500 line-clamp-1">{agt.description}</div>
                                </td>
                                <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                                  <div>{agt.role}</div>
                                  <div className="text-[11px] text-slate-400 font-mono">
                                    tier:{agt.permissionTier} · 已完成 {agt.tasksCompleted}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 tabular-nums font-medium">{agt.sandboxScore}/100</td>
                                <td className="px-4 py-2.5">
                                  <span
                                    className={`font-medium ${
                                      agt.status === 'active'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {agt.status === 'active' ? '已上线' : '已隔离'}
                                  </span>
                                  <span className="text-slate-400 ml-1.5 tabular-nums">v{agt.version}</span>
                                </td>
                                <td className="px-4 py-2.5 text-right">
                                  <button
                                    type="button"
                                    disabled={busyAction === `agt_${agt.agentId}`}
                                    onClick={() => handleToggleAgentStatus(agt)}
                                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 hover:bg-slate-50 dark:hover:bg-white/5 text-[11px] font-medium whitespace-nowrap"
                                  >
                                    {agt.status === 'active' ? '隔离' : '重新激活'}
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: UNIFIED TASK RUNTIME & SCHEDULES */}
              {activeTab === 'tasks' && (
                <div className="space-y-5">
                  {/* Recurring Autonomous Schedule Creator */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
                    <div>
                      <h2 className="text-sm font-semibold">新增持续自主定时计划</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        后台调度器默认常驻运行，到期自动唤醒主脑或指定智能体团队执行并沉淀结果
                      </p>
                    </div>
                    <form onSubmit={handleCreateSchedule} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        value={schedName}
                        onChange={(e) => setSchedName(e.target.value)}
                        placeholder="计划名称（如：全球 AI 每日巡研）"
                        className="sm:col-span-3 px-3 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03]"
                      />
                      <input
                        type="text"
                        value={schedGoal}
                        onChange={(e) => setSchedGoal(e.target.value)}
                        placeholder="要持续执行的任务内容"
                        className="sm:col-span-4 px-3 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03]"
                        required
                      />
                      <select
                        value={schedTeamId}
                        onChange={(e) => setSchedTeamId(e.target.value)}
                        className="sm:col-span-2 px-2.5 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                      >
                        <option value="">主脑自主执行</option>
                        {teams.map((t) => (
                          <option key={t.teamId} value={t.teamId}>
                            团队：{t.name}
                          </option>
                        ))}
                      </select>
                      <div className="sm:col-span-2 flex gap-1">
                        <select
                          value={schedKind}
                          onChange={(e) => setSchedKind(e.target.value as 'interval' | 'cron')}
                          className="w-1/2 px-2 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                        >
                          <option value="interval">间隔(分)</option>
                          <option value="cron">Cron</option>
                        </select>
                        {schedKind === 'interval' ? (
                          <input
                            type="number"
                            min={1}
                            value={schedMinutes}
                            onChange={(e) => setSchedMinutes(e.target.value)}
                            className="w-1/2 px-2 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent tabular-nums"
                          />
                        ) : (
                          <input
                            type="text"
                            value={schedCron}
                            onChange={(e) => setSchedCron(e.target.value)}
                            placeholder="@daily"
                            className="w-1/2 px-2 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent font-mono"
                          />
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={busyAction === 'create_sched'}
                        className="sm:col-span-1 px-3 py-2 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                      >
                        创建
                      </button>
                    </form>

                    {schedules.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 dark:border-white/5 divide-y divide-slate-100 dark:divide-white/5">
                        {schedules.map((s) => (
                          <div key={s.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <span className="font-medium">{s.name || s.id}</span>
                              <span className="ml-2 text-[11px] text-slate-500 font-mono">{s.kind}</span>
                              <span className="ml-2 text-[11px] text-slate-400 tabular-nums">
                                下次执行：{fmtTime(s.next_run_at)}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={busyAction === `sched_${s.id}`}
                              onClick={() => handleToggleSchedule(s)}
                              className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 text-[11px] font-medium whitespace-nowrap shrink-0"
                            >
                              {Number(s.enabled) === 1 ? '已启用 · 暂停' : '已暂停 · 启用'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Unified Tasks Table */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
                      <h2 className="text-sm font-semibold">统一任务列表 ({tasks.length})</h2>
                      <span className="text-[11px] text-slate-500">聚合主脑 DAG · 后台调度器 · 桌面视觉操控</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-white/[0.02] text-slate-500 border-b border-slate-200 dark:border-white/10">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">任务目标</th>
                            <th className="px-4 py-2.5 font-medium">引擎来源</th>
                            <th className="px-4 py-2.5 font-medium">状态与进度</th>
                            <th className="px-4 py-2.5 font-medium">更新时间</th>
                            <th className="px-4 py-2.5 font-medium text-right">控制</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                          {tasks.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                                暂无执行任务记录。
                              </td>
                            </tr>
                          ) : (
                            tasks.map((t) => (
                              <tr key={`${t.source}_${t.id}`}>
                                <td className="px-4 py-2.5 max-w-md">
                                  <div className="font-medium truncate">{t.title}</div>
                                  <div className="text-[11px] text-slate-500 truncate">{t.summary}</div>
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                                  {TASK_SOURCE_LABELS[t.source]}
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <span className="font-medium">{t.status}</span>
                                  <span className="text-slate-400 ml-1.5 tabular-nums">{t.progressLabel}</span>
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-slate-500">
                                  {fmtTime(t.updatedAt)}
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                                  {t.canResume && (
                                    <button
                                      type="button"
                                      disabled={busyAction === `task_${t.id}`}
                                      onClick={() => handleTaskAction(t, 'resume')}
                                      className="px-2 py-1 rounded border border-slate-200 dark:border-white/15 text-[11px]"
                                    >
                                      断点恢复
                                    </button>
                                  )}
                                  {t.canCancel && (
                                    <button
                                      type="button"
                                      disabled={busyAction === `task_${t.id}`}
                                      onClick={() => handleTaskAction(t, 'cancel')}
                                      className="px-2 py-1 rounded border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-[11px]"
                                    >
                                      取消
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: 8-LAYER MEMORY FACTORY & DYNAMIC KNOWLEDGE GRAPH */}
              {activeTab === 'memory' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* 8-Layer Memory Panel */}
                  <div className="lg:col-span-7 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold flex items-center gap-1.5">
                        <Layers className="w-4 h-4" />8 层认知记忆工厂
                      </h2>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={memoryQuery}
                          onChange={(e) => setMemoryQuery(e.target.value)}
                          placeholder="检索记忆..."
                          className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03] w-36"
                        />
                        <button
                          type="button"
                          onClick={() => void loadTabData('memory')}
                          className="p-1.5 rounded border border-slate-200 dark:border-white/15"
                          title="检索"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* 8-Layer Segmented Filter */}
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedPlane('')}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium border transition ${
                          selectedPlane === ''
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                            : 'border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        全部 ({Object.values(memoryCounts).reduce((a, b) => a + b, 0)})
                      </button>
                      {Object.entries(PLANE_LABELS).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSelectedPlane(key)}
                          className={`px-2.5 py-1 rounded text-[11px] font-medium border transition tabular-nums ${
                            selectedPlane === key
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                              : 'border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {label} ({memoryCounts[key] ?? 0})
                        </button>
                      ))}
                    </div>

                    {/* Add Verified Memory */}
                    <form onSubmit={handleStoreMemory} className="flex gap-2">
                      <select
                        value={newMemPlane}
                        onChange={(e) => setNewMemPlane(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622] shrink-0"
                      >
                        {Object.entries(PLANE_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={newMemContent}
                        onChange={(e) => setNewMemContent(e.target.value)}
                        placeholder="写入已核实的长期事实、组织规范或反思结论..."
                        className="flex-1 px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03]"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'store_mem' || newMemContent.trim().length < 4}
                        className="px-3 py-1.5 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        写入
                      </button>
                    </form>

                    {/* Memory Records */}
                    <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-96 overflow-y-auto">
                      {memories.length === 0 ? (
                        <div className="py-10 text-center text-xs text-slate-400">当前记忆层暂无记录。</div>
                      ) : (
                        memories.map((m) => (
                          <div key={m.id} className="py-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                [{PLANE_LABELS[m.plane] || m.plane}] · {m.epistemicKind} · v{m.version}
                              </span>
                              <span className="tabular-nums">{fmtTime(m.updatedAt)}</span>
                            </div>
                            <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{m.content}</p>
                            <div className="text-[11px] text-slate-400">
                              来源：{m.provenance} · 隔离域：{m.privacyBoundary}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Dynamic Knowledge Graph Panel */}
                  <div className="lg:col-span-5 bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold flex items-center gap-1.5">
                        <GitBranch className="w-4 h-4" />动态知识图谱
                      </h2>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={kgQuery}
                          onChange={(e) => setKgQuery(e.target.value)}
                          placeholder="搜索实体..."
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03] w-28"
                        />
                        <button
                          type="button"
                          onClick={() => void loadTabData('memory')}
                          className="p-1.5 rounded border border-slate-200 dark:border-white/15"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleAddKgRelation} className="space-y-2 pb-3 border-b border-slate-100 dark:border-white/5">
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="text"
                          value={kgSource}
                          onChange={(e) => setKgSource(e.target.value)}
                          placeholder="源实体"
                          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                          required
                        />
                        <input
                          type="text"
                          value={kgRelation}
                          onChange={(e) => setKgRelation(e.target.value)}
                          placeholder="关系(如 drives)"
                          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent font-mono"
                        />
                        <input
                          type="text"
                          value={kgTarget}
                          onChange={(e) => setKgTarget(e.target.value)}
                          placeholder="目标实体"
                          className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                          required
                        />
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={kgEvidence}
                          onChange={(e) => setKgEvidence(e.target.value)}
                          placeholder="证据说明（可选，若存在反向关系将自动标红冲突）"
                          className="flex-1 px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent"
                        />
                        <button
                          type="submit"
                          disabled={busyAction === 'add_kg'}
                          className="px-3 py-1.5 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                        >
                          关联
                        </button>
                      </div>
                    </form>

                    {/* Relations List */}
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      <div className="text-[11px] font-medium text-slate-500">动态关系 ({kgRelations.length})</div>
                      {kgRelations.length === 0 ? (
                        <div className="text-xs text-slate-400 py-2">尚无动态关系；执行团队任务或手动新增后将自动沉淀。</div>
                      ) : (
                        kgRelations.map((rel) => (
                          <div
                            key={rel.relationId}
                            className="py-1.5 border-b border-slate-100 dark:border-white/5 text-xs flex items-center justify-between gap-2"
                          >
                            <span className="truncate">
                              <strong className="font-medium">{rel.sourceName}</strong>{' '}
                              <span className="font-mono text-[11px] text-slate-500">-[{rel.relationType}]→</span>{' '}
                              <strong className="font-medium">{rel.targetName}</strong>
                            </span>
                            {rel.conflictFlag && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[11px] text-red-600 dark:text-red-400 font-medium">冲突</span>
                                <button
                                  type="button"
                                  disabled={busyAction === `kg_res_${rel.relationId}`}
                                  onClick={() => void handleResolveKgConflict(rel.relationId, 'keep')}
                                  className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/15 text-[10px] hover:bg-slate-50 dark:hover:bg-white/5"
                                >
                                  确认保留
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction === `kg_res_${rel.relationId}`}
                                  onClick={() => void handleResolveKgConflict(rel.relationId, 'remove')}
                                  className="px-1.5 py-0.5 rounded border border-red-200 dark:border-red-900/50 text-[10px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  移除
                                </button>
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    {/* Entities List */}
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pt-2 border-t border-slate-100 dark:border-white/5">
                      <div className="text-[11px] font-medium text-slate-500">实体节点 ({kgEntities.length})</div>
                      {kgEntities.map((ent) => (
                        <div key={ent.entityId} className="py-1.5 border-b border-slate-100 dark:border-white/5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{ent.name}</span>
                            <span className="text-[11px] text-slate-400">
                              {ent.source === 'dynamic' ? '动态沉淀' : '核心百科'} · {ent.entityType}
                            </span>
                          </div>
                          {ent.description && (
                            <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{ent.description}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 5: WORLD MODEL & DIGITAL TWIN PRE-EXECUTION SIMULATOR */}
              {activeTab === 'world' && (
                <div className="space-y-5">
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold">世界模型 · 执行前因果推演器</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          在真实执行高风险或复杂变更前，基于当前数字孪生状态进行因果模拟、风险打分与可逆性评估
                        </p>
                      </div>
                      {simCalibration && (
                        <div className="text-right text-[11px] text-slate-500 tabular-nums shrink-0">
                          历史模拟 {simCalibration.totalPredictions} 次 · 平均校准误差 {simCalibration.avgCalibrationError}
                        </div>
                      )}
                    </div>
                    <form onSubmit={handleRunSimulation} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <select
                        value={simAction}
                        onChange={(e) => setSimAction(e.target.value)}
                        className="sm:col-span-3 px-2.5 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-white dark:bg-[#111622]"
                      >
                        {Object.entries(WORLD_ACTION_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={simTarget}
                        onChange={(e) => setSimTarget(e.target.value)}
                        placeholder="输入目标对象（如：server_data/one_sovereign_core.db 或 发布新版本）"
                        className="sm:col-span-6 px-3 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.03]"
                        required
                      />
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={simSteps}
                        onChange={(e) => setSimSteps(e.target.value)}
                        className="sm:col-span-1 px-2 py-2 text-xs rounded border border-slate-200 dark:border-white/15 bg-transparent tabular-nums"
                        title="预估步骤数"
                      />
                      <button
                        type="submit"
                        disabled={busyAction === 'simulate'}
                        className="sm:col-span-2 px-3 py-2 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap"
                      >
                        {busyAction === 'simulate' ? '推演中...' : '运行执行前模拟'}
                      </button>
                    </form>

                    {latestSim && (
                      <div className="mt-3 p-4 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                            【模拟预测 · 非真实执行结果】{WORLD_ACTION_LABELS[latestSim.actionType] || latestSim.actionType} →{' '}
                            {latestSim.target}
                          </div>
                          <div className="flex items-center gap-3 text-xs tabular-nums">
                            <span>风险评分：{Math.round(latestSim.riskScore * 100)}%</span>
                            <span>不确定度：{Math.round(latestSim.uncertainty * 100)}%</span>
                            <span className={latestSim.reversible ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400 font-semibold'}>
                              {latestSim.reversible ? '可回滚' : '不可逆'}
                            </span>
                            {latestSim.requiresHumanApproval && (
                              <span className="text-red-600 dark:text-red-400 font-semibold">需人工审批</span>
                            )}
                          </div>
                        </div>
                        {latestSim.causalEffects && latestSim.causalEffects.length > 0 && (
                          <div className="text-xs space-y-1">
                            <div className="font-medium text-slate-700 dark:text-slate-300">预测因果影响：</div>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                              {latestSim.causalEffects.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {latestSim.recommendedMitigations && latestSim.recommendedMitigations.length > 0 && (
                          <div className="text-xs space-y-1">
                            <div className="font-medium text-slate-700 dark:text-slate-300">建议缓解措施：</div>
                            <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                              {latestSim.recommendedMitigations.map((m, idx) => (
                                <li key={idx}>{m}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Historical Predictions */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-white/10">
                      <h2 className="text-sm font-semibold">历史模拟预测与校准记录 ({simulations.length})</h2>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-white/[0.02] text-slate-500 border-b border-slate-200 dark:border-white/10">
                          <tr>
                            <th className="px-4 py-2 font-medium">动作类型</th>
                            <th className="px-4 py-2 font-medium">推演目标</th>
                            <th className="px-4 py-2 font-medium">预测风险</th>
                            <th className="px-4 py-2 font-medium">可逆性</th>
                            <th className="px-4 py-2 font-medium">校准状态 / 闭环回填</th>
                            <th className="px-4 py-2 font-medium">时间</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                          {simulations.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                                暂无模拟记录。
                              </td>
                            </tr>
                          ) : (
                            simulations.map((s) => (
                              <tr key={s.predictionId}>
                                <td className="px-4 py-2 whitespace-nowrap">
                                  {WORLD_ACTION_LABELS[s.actionType] || s.actionType}
                                </td>
                                <td className="px-4 py-2 max-w-sm truncate">{s.target}</td>
                                <td className="px-4 py-2 tabular-nums font-medium">{Math.round(s.riskScore * 100)}%</td>
                                <td className="px-4 py-2 whitespace-nowrap">
                                  {s.reversible ? '可回滚' : '不可逆'}
                                </td>
                                <td className="px-4 py-2 whitespace-nowrap">
                                  {s.calibrationError !== null && s.calibrationError !== undefined ? (
                                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                      已校准 · 误差 {s.calibrationError}
                                    </span>
                                  ) : (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={busyAction === `sim_cal_${s.predictionId}`}
                                        onClick={() => void handleReconcileSimulation(s.predictionId, true)}
                                        className="px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                                      >
                                        实测成功
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyAction === `sim_cal_${s.predictionId}`}
                                        onClick={() => void handleReconcileSimulation(s.predictionId, false)}
                                        className="px-2 py-0.5 rounded border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-300 text-[11px] hover:bg-red-50 dark:hover:bg-red-950/30"
                                      >
                                        实测失败
                                      </button>
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-2 whitespace-nowrap tabular-nums text-slate-500">
                                  {fmtTime(s.createdAt)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 6: 12-METRIC EVALUATION FACTORY & HUMAN-GATED EVOLUTION LAB */}
              {activeTab === 'evaluation' && (
                <div className="space-y-5">
                  {/* Benchmark Runner Header */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold">Evaluation Factory · 12 维实时系统基准</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          执行真实端到端探测（规划、断点恢复、8 层记忆防覆盖、沙盒拦截、世界模型与跨租户安全隔离），严格禁止自评
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction === 'benchmark'}
                        onClick={handleRunBenchmark}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {busyAction === 'benchmark' ? '正在执行真实探测...' : '运行 12 维基准评测'}
                      </button>
                    </div>

                    {latestBenchmark ? (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/5">
                          <div className="flex items-baseline gap-3">
                            <span className="text-3xl font-semibold tabular-nums">{latestBenchmark.overallScore}</span>
                            <span className="text-xs text-slate-500">综合得分 / 100</span>
                            {latestBenchmark.deltaFromPrevious !== null && (
                              <span
                                className={`text-xs font-medium tabular-nums ${
                                  latestBenchmark.deltaFromPrevious >= 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                较上次 {latestBenchmark.deltaFromPrevious >= 0 ? '+' : ''}
                                {latestBenchmark.deltaFromPrevious}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            评测时间：{fmtTime(latestBenchmark.createdAt)} · 套件：{latestBenchmark.suiteKind}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                          {Object.entries(METRIC_LABELS).map(([key, label]) => (
                            <div
                              key={key}
                              className="p-2.5 rounded border border-slate-100 dark:border-white/5 bg-slate-50/70 dark:bg-white/[0.02]"
                            >
                              <div className="text-[11px] text-slate-500">{label}</div>
                              <div className="mt-0.5 text-sm font-semibold tabular-nums">
                                {latestBenchmark.metrics?.[key] ?? '—'}
                              </div>
                            </div>
                          ))}
                        </div>

                        {latestBenchmark.cases && latestBenchmark.cases.length > 0 && (
                          <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-white/5">
                            <div className="text-xs font-medium text-slate-600 dark:text-slate-300">本次真实探测明细</div>
                            <div className="divide-y divide-slate-100 dark:divide-white/5">
                              {latestBenchmark.cases.map((c) => (
                                <div key={c.caseId} className="py-1.5 flex items-center justify-between gap-3 text-xs">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {c.passed ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    ) : (
                                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                                    )}
                                    <span className="font-mono text-[11px] text-slate-500 shrink-0">{c.caseId}</span>
                                    <span className="truncate text-slate-700 dark:text-slate-300">{c.detail}</span>
                                  </div>
                                  <span className="tabular-nums text-[11px] text-slate-500 shrink-0">
                                    {c.score} 分 · {c.latencyMs}ms
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-xs text-slate-400">
                        尚未运行基准评测。点击右上角「运行 12 维基准评测」立即获取真实系统评分。
                      </div>
                    )}
                  </div>

                  {/* Evolution Lab Human-Gated Proposals */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold">Self-Improvement Lab · 人工审批进化提案 ({proposals.length})</h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          所有策略优化与回归闸门提案均强制处于待审状态，严禁未经批准自动修改生产代码或安全策略，支持随时一键回滚
                        </p>
                      </div>
                    </div>

                    {proposals.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        暂无待审进化提案。运行基准评测或任务故障恢复后将自动汇总可执行优化提案。
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-white/5">
                        {proposals.map((p) => (
                          <div key={p.proposalId} className="py-3 flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 max-w-2xl">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-semibold">{p.title}</span>
                                <span
                                  className={`text-[11px] font-medium ${
                                    p.status === 'approved'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : p.status === 'rejected'
                                        ? 'text-red-600 dark:text-red-400'
                                        : p.status === 'rolled_back'
                                          ? 'text-slate-500'
                                          : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {p.status === 'pending_approval'
                                    ? '待人工审批'
                                    : p.status === 'approved'
                                      ? '已批准生效'
                                      : p.status === 'rejected'
                                        ? '已拒绝'
                                        : '已回滚'}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400">{p.hypothesis}</p>
                              <div className="text-[11px] text-slate-400 tabular-nums">
                                创建：{fmtTime(p.createdAt)} {p.approvedBy ? `· 审批人：${p.approvedBy}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {p.status === 'pending_approval' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyAction === `prop_${p.proposalId}`}
                                    onClick={() => handleProposalAction(p.proposalId, 'approved')}
                                    className="px-2.5 py-1 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-medium whitespace-nowrap"
                                  >
                                    批准生效
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyAction === `prop_${p.proposalId}`}
                                    onClick={() => handleProposalAction(p.proposalId, 'rejected')}
                                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 text-[11px] whitespace-nowrap"
                                  >
                                    拒绝
                                  </button>
                                </>
                              )}
                              {p.status === 'approved' && (
                                <button
                                  type="button"
                                  disabled={busyAction === `prop_${p.proposalId}`}
                                  onClick={() => handleProposalAction(p.proposalId, 'rollback')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px] font-medium whitespace-nowrap"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  版本回滚
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Immutable Security Audit Log */}
                  <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-white/10 rounded-lg p-4 space-y-2.5">
                    <h2 className="text-sm font-semibold">不可篡改安全审计日志 ({auditLogs.length})</h2>
                    <div className="divide-y divide-slate-100 dark:divide-white/5 max-h-60 overflow-y-auto">
                      {auditLogs.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-400">暂无审计记录。</div>
                      ) : (
                        auditLogs.map((log) => (
                          <div key={log.auditId} className="py-2 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <span className="font-mono text-[11px] font-medium">{log.action}</span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-slate-600 dark:text-slate-300">{log.reason}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-400 tabular-nums">
                              <span className="font-medium text-slate-600 dark:text-slate-300">{log.decision}</span>
                              <span>{fmtTime(log.createdAt)}</span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 7 (P3): SKILL INTELLIGENCE FOUNDRY */}
              {activeTab === 'skills' && (
                <SkillFoundryPanel
                  apiFetch={apiFetch}
                  flash={flash}
                  onRefreshOverview={() => void loadOverview()}
                />
              )}

              {/* TAB 8 (P4): ADAPTIVE MODEL INTELLIGENCE ROUTER */}
              {activeTab === 'models' && (
                <ModelRouterPanel
                  apiFetch={apiFetch}
                  flash={flash}
                  onRefreshOverview={() => void loadOverview()}
                />
              )}

              {/* TAB 9 (P5): AUTONOMOUS RESEARCH & COMPUTER CONTROL */}
              {activeTab === 'research' && (
                <ResearchComputerPanel
                  apiFetch={apiFetch}
                  flash={flash}
                  onRefreshOverview={() => void loadOverview()}
                  onOpenGovernance={() => setActiveTab('governance')}
                />
              )}

              {/* TAB 10 (P6): HUMAN APPROVAL GATE & GOVERNANCE CENTER */}
              {activeTab === 'governance' && (
                <GovernanceCenterPanel
                  apiFetch={apiFetch}
                  flash={flash}
                  onRefreshOverview={() => void loadOverview()}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

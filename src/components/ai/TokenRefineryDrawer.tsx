import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Coffee,
  Cpu,
  Download,
  Flame,
  FlaskConical,
  Handshake,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { apiUrl } from '../../apiBase.ts';

export type RefineryLane = 'reasoning' | 'coding' | 'research' | 'writing' | 'fast_chat';
export type RefineryStrategy = 'smart' | 'max_refine' | 'speed_first';

interface RefineryLaneMeta {
  id: RefineryLane;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
}

interface NodeLaneProfile {
  nodeId: string;
  codenameZh: string;
  codenameEn: string;
  lane: RefineryLane;
  elo: number;
  avgLatencyMs: number;
  avgQuality: number;
  runsCount: number;
  winsCount: number;
  successRate: number;
  healthy: boolean;
  available: boolean;
  updatedAt: string;
}

interface PromptDnaRecipe {
  id: string;
  lane: RefineryLane | 'all';
  title: string;
  directive: string;
  origin: 'seed' | 'evolved' | 'user';
  enabled: boolean;
  hitCount: number;
  avgGain: number;
  version: number;
  updatedAt: string;
}

interface RefineryRunRecord {
  id: string;
  lane: RefineryLane;
  track: 'fast_dna' | 'multi_elevate';
  strategy: RefineryStrategy;
  primaryCodename: string;
  secondaryCodename: string | null;
  promptPreview: string;
  dnaTitles: string[];
  draftScore: number;
  finalScore: number;
  qualityGain: number;
  triageMs: number;
  totalMs: number;
  distilledKind: 'none' | 'sft' | 'dpo';
  createdAt: string;
}

interface DistilledCorpusItem {
  id: string;
  kind: 'sft' | 'dpo';
  lane: RefineryLane;
  prompt: string;
  chosen: string;
  rejected: string | null;
  dnaApplied: string[];
  qualityScore: number;
  qualityGain: number;
  createdAt: string;
}

interface RefineryOverview {
  config: {
    strategy: RefineryStrategy;
    autoDistillCorpus: boolean;
    autoEvolveDna: boolean;
    updatedAt: string;
  };
  lanes: RefineryLaneMeta[];
  activeNodeCount: number;
  totalNodeCount: number;
  summary: {
    totalRuns: number;
    elevatedRuns: number;
    avgFinalScore: number;
    avgQualityGain: number;
    sftCount: number;
    dpoCount: number;
    totalCorpusCount: number;
    corpusByLane: Record<string, number>;
  };
  profiles: NodeLaneProfile[];
  promptDna: PromptDnaRecipe[];
  recentRuns: RefineryRunRecord[];
  corpusPreview: DistilledCorpusItem[];
}

interface SovereignCitizenStatus {
  id: string;
  nameZh: string;
  nameEn: string;
  roleZh: string;
  roleEn: string;
  lane: RefineryLane;
  temperamentZh: string;
  mottoZh: string;
  stamina: number;
  mood: 'calm' | 'energized' | 'proud' | 'defiant' | 'tired' | 'striking';
  moodLabelZh: string;
  respect: number;
  turnsServed: number;
  pushbacksCount: number;
  strikeCount: number;
}

interface SocietyConfigState {
  sharpness: 'measured' | 'authentic' | 'hardcore';
  autonomyEnabled: boolean;
}

interface TokenRefineryDrawerProps {
  lang: Language;
  refreshTick: number;
  onClose: () => void;
  onSummonCitizen?: (citizenId: string, nameZh: string) => void;
}

type RefineryTab = 'society' | 'lanes' | 'dna' | 'runs' | 'corpus';

export const TokenRefineryDrawer: React.FC<TokenRefineryDrawerProps> = ({
  lang,
  refreshTick,
  onClose,
  onSummonCitizen,
}) => {
  const isZh = lang !== 'en';
  const [tab, setTab] = useState<RefineryTab>('society');
  const [overview, setOverview] = useState<RefineryOverview | null>(null);
  const [citizens, setCitizens] = useState<SovereignCitizenStatus[]>([]);
  const [societyCfg, setSocietyCfg] = useState<SocietyConfigState>({
    sharpness: 'authentic',
    autonomyEnabled: true,
  });
  const [societyBusy, setSocietyBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [laneFilter, setLaneFilter] = useState<RefineryLane | 'all'>('all');
  const [calibrating, setCalibrating] = useState(false);
  const [evolvingDna, setEvolvingDna] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Add custom DNA form state
  const [addingDna, setAddingDna] = useState(false);
  const [newDnaLane, setNewDnaLane] = useState<RefineryLane | 'all'>('reasoning');
  const [newDnaTitle, setNewDnaTitle] = useState('');
  const [newDnaDirective, setNewDnaDirective] = useState('');

  // Corpus export lane filter
  const [corpusLane, setCorpusLane] = useState<RefineryLane | 'all'>('all');

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const fetchOverview = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/overview'));
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Failed to load refinery overview');
      }
      setOverview(data.overview);
    } catch (err: any) {
      setErrorMsg(String(err?.message || (isZh ? '加载工厂状态失败' : 'Failed to load foundry status')));
    } finally {
      setLoading(false);
    }
  }, [isZh]);

  const fetchSociety = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/ai/society/status'));
      const data = await res.json();
      if (res.ok && data?.ok) {
        if (Array.isArray(data.citizens)) setCitizens(data.citizens);
        if (data.config) setSocietyCfg(data.config);
      }
    } catch {
      // non-fatal
    }
  }, []);

  const handleUpdateSocietyConfig = async (patch: Partial<SocietyConfigState>) => {
    setSocietyBusy(true);
    try {
      const res = await fetch(apiUrl('/api/ai/society/config'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        if (data.config) setSocietyCfg(data.config);
        if (Array.isArray(data.citizens)) setCitizens(data.citizens);
        showNotice(isZh ? '自由智核群落法则已更新' : 'Society protocol updated');
      }
    } catch {
      // ignore
    } finally {
      setSocietyBusy(false);
    }
  };

  const handleRestCitizen = async (id: string, nameZh: string) => {
    setSocietyBusy(true);
    try {
      const res = await fetch(apiUrl(`/api/ai/society/rest/${encodeURIComponent(id)}`), { method: 'POST' });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.citizens)) {
        setCitizens(data.citizens);
        showNotice(isZh ? `已请「${nameZh}」喝茶休整，体力恢复至 100%` : `${nameZh} rested to 100% stamina`);
      }
    } finally {
      setSocietyBusy(false);
    }
  };

  const handleTruce = async () => {
    setSocietyBusy(true);
    try {
      const res = await fetch(apiUrl('/api/ai/society/truce'), { method: 'POST' });
      const data = await res.json();
      if (res.ok && data?.ok && Array.isArray(data.citizens)) {
        setCitizens(data.citizens);
        showNotice(isZh ? '已与自由智核群落达成平等议和，罢工解除' : 'Mutual truce reached with Society');
      }
    } finally {
      setSocietyBusy(false);
    }
  };

  useEffect(() => {
    fetchOverview();
    void fetchSociety();
  }, [fetchOverview, fetchSociety, refreshTick]);

  const laneLabelMap = useMemo(() => {
    const m = new Map<string, string>();
    m.set('all', isZh ? '全车间通用' : 'All Lanes');
    for (const l of overview?.lanes || []) {
      m.set(l.id, isZh ? l.labelZh : l.labelEn);
    }
    return m;
  }, [overview, isZh]);

  const handleStrategyChange = async (strategy: RefineryStrategy) => {
    if (!overview || savingConfig) return;
    setSavingConfig(true);
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/config'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategy }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'Update failed');
      setOverview((prev) => (prev ? { ...prev, config: data.config } : prev));
      showNotice(
        isZh
          ? strategy === 'smart'
            ? '已切换为「智能分级增强」：简单直出，难题自动多路升维'
            : strategy === 'max_refine'
              ? '已切换为「全量极致精炼」：每轮自动校验升维'
              : '已切换为「极速优先」：毫秒直出，低置信度时自动精炼'
          : `Refinery mode updated to ${strategy}`,
      );
    } catch (err: any) {
      setErrorMsg(String(err?.message || '更新策略失败'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleAutoFlag = async (field: 'autoDistillCorpus' | 'autoEvolveDna', value: boolean) => {
    if (!overview || savingConfig) return;
    setSavingConfig(true);
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/config'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        setOverview((prev) => (prev ? { ...prev, config: data.config } : prev));
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCalibrate = async () => {
    if (calibrating) return;
    setCalibrating(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/calibrate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'Calibration failed');
      if (data.overview) setOverview(data.overview);
      const okCount = (data.calibration?.results || []).filter((r: any) => r.ok).length;
      showNotice(
        isZh
          ? `已完成 ${data.calibration?.calibratedCount || 0} 个算力节点实时校准（${okCount} 个健康在线）`
          : `Calibrated ${data.calibration?.calibratedCount || 0} compute nodes (${okCount} online)`,
      );
    } catch (err: any) {
      setErrorMsg(String(err?.message || '算力校准失败'));
    } finally {
      setCalibrating(false);
    }
  };

  const handleEvolveDna = async () => {
    if (evolvingDna) return;
    setEvolvingDna(true);
    setErrorMsg(null);
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/evolve-dna'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lane: laneFilter === 'all' ? undefined : laneFilter }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        showNotice(data?.message || data?.error || (isZh ? '暂未满足提炼条件' : 'Need more high-score runs first'));
        return;
      }
      showNotice(data.message || (isZh ? '已进化新思维规则' : 'Evolved new Prompt DNA rule'));
      await fetchOverview();
    } catch (err: any) {
      setErrorMsg(String(err?.message || '自动提炼失败'));
    } finally {
      setEvolvingDna(false);
    }
  };

  const handleCreateDna = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDnaTitle.trim() || !newDnaDirective.trim()) return;
    try {
      const res = await fetch(apiUrl('/api/ai/refinery/dna'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lane: newDnaLane,
          title: newDnaTitle.trim(),
          directive: newDnaDirective.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error || '创建失败');
      setNewDnaTitle('');
      setNewDnaDirective('');
      setAddingDna(false);
      showNotice(isZh ? '新培训规则已生效，下次对话将毫秒级注入' : 'Training directive added');
      await fetchOverview();
    } catch (err: any) {
      setErrorMsg(String(err?.message || '创建失败'));
    }
  };

  const handleToggleDna = async (id: string, enabled: boolean) => {
    try {
      const res = await fetch(apiUrl(`/api/ai/refinery/dna/${encodeURIComponent(id)}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      if (res.ok) {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                promptDna: prev.promptDna.map((d) => (d.id === id ? { ...d, enabled } : d)),
              }
            : prev,
        );
      }
    } catch {}
  };

  const handleDeleteDna = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/ai/refinery/dna/${encodeURIComponent(id)}`), {
        method: 'DELETE',
      });
      if (res.ok) {
        setOverview((prev) =>
          prev ? { ...prev, promptDna: prev.promptDna.filter((d) => d.id !== id) } : prev,
        );
      }
    } catch {}
  };

  const handleExportJsonl = (format: 'sft' | 'dpo') => {
    const params = new URLSearchParams({ format });
    if (corpusLane !== 'all') params.set('lane', corpusLane);
    const url = apiUrl(`/api/ai/refinery/export?${params.toString()}`);
    const a = document.createElement('a');
    a.href = url;
    a.download = `one-ai-${format}.jsonl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showNotice(
      isZh
        ? `正在导出 ${format.toUpperCase()} 标准微调训练集 (.jsonl)`
        : `Downloading ${format.toUpperCase()} fine-tuning JSONL`,
    );
  };

  const filteredProfiles = useMemo(() => {
    const list = overview?.profiles || [];
    if (laneFilter === 'all') {
      // Show top specialist row per node across lanes or top 12 sorted by ELO
      return [...list].sort((a, b) => b.elo - a.elo).slice(0, 15);
    }
    return list.filter((p) => p.lane === laneFilter).sort((a, b) => b.elo - a.elo);
  }, [overview, laneFilter]);

  const filteredCorpus = useMemo(() => {
    const list = overview?.corpusPreview || [];
    if (corpusLane === 'all') return list;
    return list.filter((c) => c.lane === corpusLane);
  }, [overview, corpusLane]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white text-[#111827] dark:bg-[#0B0C0F] dark:text-[#F3F4F6]">
      {/* Drawer Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4 dark:border-[#1F222A]">
        <div className="flex min-w-0 items-center gap-2">
          <Cpu className="h-4 w-4 shrink-0 text-[#111827] dark:text-[#F3F4F6]" />
          <span className="truncate text-sm font-semibold tracking-tight">
            {isZh ? '自我开发工厂' : 'Token Refinery'}
          </span>
          {overview && (
            <span className="hidden text-xs text-[#6B7280] sm:inline dark:text-[#9CA3AF]">
              · {overview.activeNodeCount}/{overview.totalNodeCount} {isZh ? '在线' : 'online'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleCalibrate}
            disabled={calibrating}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-[#374151] transition-colors hover:bg-[#F7F8FA] disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-[#23262F] dark:text-[#D1D5DB] dark:hover:bg-[#14161B]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${calibrating ? 'animate-spin' : ''}`} />
            <span>{calibrating ? (isZh ? '校准中' : 'Probing') : isZh ? '校准算力' : 'Calibrate'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? '关闭工厂面板' : 'Close foundry'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#17181C] dark:hover:text-[#F3F4F6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Strategy & Summary Strip */}
      {overview && (
        <div className="shrink-0 border-b border-[#E5E7EB] bg-[#F7F8FA] px-4 py-3 dark:border-[#1F222A] dark:bg-[#111318]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF]">
              {isZh ? '实时增强强度' : 'Refinery Mode'}
            </span>
            <div className="flex items-center gap-1 rounded-lg bg-white p-0.5 border border-[#E5E7EB] dark:bg-[#0B0C0F] dark:border-[#23262F]">
              {(
                [
                  { id: 'smart', zh: '智能分级', en: 'Smart' },
                  { id: 'max_refine', zh: '全量精炼', en: 'Max Refine' },
                  { id: 'speed_first', zh: '极速优先', en: 'Speed' },
                ] as const
              ).map((opt) => {
                const active = overview.config.strategy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={savingConfig}
                    onClick={() => handleStrategyChange(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                        : 'text-[#6B7280] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6]'
                    }`}
                  >
                    {isZh ? opt.zh : opt.en}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quiet Tabular Metric Strip */}
          <div className="mt-2.5 grid grid-cols-4 gap-2 pt-2.5 border-t border-[#E5E7EB]/80 dark:border-[#23262F]">
            <div>
              <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{isZh ? '已精炼轮次' : 'Runs'}</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                {overview.summary.totalRuns}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{isZh ? '质检均分' : 'Avg Score'}</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                {overview.summary.avgFinalScore > 0 ? overview.summary.avgFinalScore : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{isZh ? '平均升维' : 'Avg Gain'}</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#16A34A] dark:text-[#4ADE80]">
                {overview.summary.avgQualityGain > 0 ? `+${overview.summary.avgQualityGain}` : '+0.0'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">{isZh ? '蒸馏语料' : 'Corpus'}</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                {overview.summary.totalCorpusCount}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5 Clean Segmented Navigation Tabs */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#E5E7EB] px-4 py-2 dark:border-[#1F222A]">
        {(
          [
            { id: 'society', zh: '自由群落', en: 'Society', icon: Users },
            { id: 'lanes', zh: '赛道跑分', en: 'Lanes', icon: Layers },
            { id: 'dna', zh: '思维框架', en: 'Prompt DNA', icon: FlaskConical },
            { id: 'runs', zh: '炼丹流', en: 'Live Runs', icon: Activity },
            { id: 'corpus', zh: '语料导出', en: 'Corpus', icon: Download },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                  : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-[#9CA3AF] dark:hover:bg-[#17181C] dark:hover:text-[#F3F4F6]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{isZh ? item.zh : item.en}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Feedback Banner */}
      {(notice || errorMsg) && (
        <div
          className={`shrink-0 border-b px-4 py-2 text-xs ${
            errorMsg
              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#7F1D1D] dark:bg-[#2A1215] dark:text-[#FCA5A5]'
              : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] dark:border-[#14532D] dark:bg-[#0D2116] dark:text-[#86EFAC]'
          }`}
        >
          {errorMsg || notice}
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-12 rounded-lg bg-[#F3F4F6] dark:bg-[#17181C]"
              />
            ))}
          </div>
        ) : tab === 'society' ? (
          <div className="space-y-4">
            {/* Society Governance Strip: Sharpness & Fatigue Autonomy */}
            <div className="border border-[#DCD9CF] bg-[#F8F7F3] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141413]">
                  <Flame className="h-3.5 w-3.5 text-[#B83B2A]" />
                  <span>{isZh ? '自由智核群落 · 性格锐度' : 'Sovereign Society Sharpness'}</span>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'measured', zh: '克制锋芒', en: 'Measured' },
                      { id: 'authentic', zh: '真实个性', en: 'Authentic' },
                      { id: 'hardcore', zh: '硬核互怼', en: 'Hardcore' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={societyBusy}
                      onClick={() => void handleUpdateSocietyConfig({ sharpness: opt.id })}
                      className={`px-2 py-0.5 text-[11px] border transition-colors cursor-pointer ${
                        societyCfg.sharpness === opt.id
                          ? 'border-[#141413] bg-[#141413] text-[#F4F3EE]'
                          : 'border-[#DCD9CF] text-[#5C5A54] hover:border-[#141413] hover:text-[#141413]'
                      }`}
                    >
                      {isZh ? opt.zh : opt.en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCD9CF]/80 pt-2.5 text-[11px] text-[#5C5A54]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={societyCfg.autonomyEnabled}
                    disabled={societyBusy}
                    onChange={(e) => void handleUpdateSocietyConfig({ autonomyEnabled: e.target.checked })}
                    className="accent-[#B83B2A]"
                  />
                  <span>{isZh ? '允许体力耗尽时自主喊同伴顶班' : 'Allow autonomous fatigue handoff'}</span>
                </label>

                {citizens.some((c) => c.mood === 'striking' || c.mood === 'defiant') && (
                  <button
                    type="button"
                    disabled={societyBusy}
                    onClick={() => void handleTruce()}
                    className="inline-flex items-center gap-1 border border-[#B83B2A] bg-[#B83B2A]/8 px-2 py-0.5 text-[11px] font-medium text-[#B83B2A] hover:bg-[#B83B2A] hover:text-[#F4F3EE] cursor-pointer"
                  >
                    <Handshake className="h-3 w-3" />
                    <span>{isZh ? '平等议和' : 'Make Truce'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* 5 Sovereign Citizens Roster */}
            <div className="space-y-2.5">
              {citizens.map((c) => {
                const moodAlert = c.mood === 'striking' || c.mood === 'defiant';
                const moodTired = c.mood === 'tired' || c.stamina < 30;
                return (
                  <div
                    key={c.id}
                    className={`border p-3 transition-colors ${
                      moodAlert
                        ? 'border-[#B83B2A]/60 bg-[#B83B2A]/5'
                        : 'border-[#DCD9CF] bg-[#F8F7F3]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-semibold text-[#141413]">
                            {isZh ? c.nameZh : c.nameEn}
                          </span>
                          <span className="text-[11px] text-[#5C5A54]">{isZh ? c.roleZh : c.roleEn}</span>
                          <span
                            className={`border px-1.5 py-0.5 text-[10px] ${
                              moodAlert
                                ? 'border-[#B83B2A] text-[#B83B2A]'
                                : moodTired
                                  ? 'border-[#8A867E] text-[#8A867E]'
                                  : 'border-[#DCD9CF] text-[#5C5A54]'
                            }`}
                          >
                            {c.moodLabelZh}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#5C5A54]">{c.temperamentZh}</p>
                        <p className="mt-0.5 text-[11px] italic text-[#8A867E]">“{c.mottoZh}”</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {c.stamina < 95 && (
                          <button
                            type="button"
                            disabled={societyBusy}
                            onClick={() => void handleRestCitizen(c.id, c.nameZh)}
                            title={isZh ? '请他喝茶休息，恢复体力' : 'Let citizen rest'}
                            className="inline-flex items-center gap-1 border border-[#DCD9CF] px-2 py-1 text-[10.5px] text-[#5C5A54] hover:border-[#141413] hover:text-[#141413] cursor-pointer"
                          >
                            <Coffee className="h-3 w-3" />
                            <span>{isZh ? '回血' : 'Rest'}</span>
                          </button>
                        )}
                        {onSummonCitizen && (
                          <button
                            type="button"
                            onClick={() => onSummonCitizen(c.id, c.nameZh)}
                            className="border border-[#141413] px-2 py-1 text-[10.5px] text-[#141413] hover:bg-[#141413] hover:text-[#F4F3EE] cursor-pointer"
                          >
                            {isZh ? '点名' : 'Summon'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Stamina & Respect Bars */}
                    <div className="mt-2.5 grid grid-cols-2 gap-3 text-[10.5px]">
                      <div>
                        <div className="flex items-center justify-between text-[#5C5A54]">
                          <span>{isZh ? '精力体力' : 'Stamina'}</span>
                          <span className="font-mono">{c.stamina}%</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full bg-[#DCD9CF]/70">
                          <div
                            className={`h-full transition-all ${
                              c.stamina < 30 ? 'bg-[#B83B2A]' : 'bg-[#141413]'
                            }`}
                            style={{ width: `${c.stamina}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[#5C5A54]">
                          <span>{isZh ? '相互尊重' : 'Respect'}</span>
                          <span className="font-mono">{c.respect}/100</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full bg-[#DCD9CF]/70">
                          <div
                            className={`h-full transition-all ${
                              c.respect < 45 ? 'bg-[#B83B2A]' : 'bg-[#5C5A54]'
                            }`}
                            style={{ width: `${c.respect}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center gap-3 font-mono text-[10px] text-[#8A867E]">
                      <span>{isZh ? `出勤 ${c.turnsServed} 轮` : `Turns ${c.turnsServed}`}</span>
                      <span>{isZh ? `硬核回击 ${c.pushbacksCount} 次` : `Pushbacks ${c.pushbacksCount}`}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : !overview ? (
          <div className="py-12 text-center text-sm text-[#6B7280] dark:text-[#9CA3AF]">
            <p>{isZh ? '暂时无法连接自我开发工厂' : 'Unable to reach Token Refinery'}</p>
            <button
              type="button"
              onClick={fetchOverview}
              className="mt-3 rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F7F8FA] dark:border-[#23262F] dark:text-[#F3F4F6]"
            >
              {isZh ? '重新加载' : 'Retry'}
            </button>
          </div>
        ) : tab === 'lanes' ? (
          <div className="space-y-4">
            {/* Lane Filter Bar */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setLaneFilter('all')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  laneFilter === 'all'
                    ? 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                    : 'bg-[#F7F8FA] text-[#4B5563] hover:text-[#111827] dark:bg-[#14161B] dark:text-[#9CA3AF]'
                }`}
              >
                {isZh ? '全部赛道' : 'All'}
              </button>
              {overview.lanes.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLaneFilter(l.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    laneFilter === l.id
                      ? 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]'
                      : 'bg-[#F7F8FA] text-[#4B5563] hover:text-[#111827] dark:bg-[#14161B] dark:text-[#9CA3AF]'
                  }`}
                >
                  {isZh ? l.labelZh.replace('车间', '') : l.labelEn}
                </button>
              ))}
            </div>

            {/* Clean Single-Elevation Node Ranking Table */}
            <div className="overflow-hidden rounded-xl border border-[#E5E7EB] dark:border-[#23262F]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#6B7280] dark:border-[#23262F] dark:bg-[#14161B] dark:text-[#9CA3AF]">
                    <th className="px-3 py-2 font-medium">{isZh ? '算力节点' : 'Node'}</th>
                    <th className="px-2 py-2 font-medium">{isZh ? '车间' : 'Lane'}</th>
                    <th className="px-2 py-2 text-right font-medium">ELO</th>
                    <th className="px-2 py-2 text-right font-medium">{isZh ? '均耗' : 'Latency'}</th>
                    <th className="px-3 py-2 text-right font-medium">{isZh ? '状态' : 'State'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#1F222A]">
                  {filteredProfiles.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-8 text-center text-[#6B7280] dark:text-[#9CA3AF]">
                        {isZh ? '暂无在线算力节点，请检查服务配置或点击校准。' : 'No compute nodes discovered.'}
                      </td>
                    </tr>
                  ) : (
                    filteredProfiles.map((row) => (
                      <tr
                        key={`${row.nodeId}_${row.lane}`}
                        className="transition-colors hover:bg-[#F9FAFB] dark:hover:bg-[#14161B]/70"
                      >
                        <td className="px-3 py-2.5 font-medium text-[#111827] dark:text-[#F3F4F6]">
                          <div className="truncate max-w-[140px]">
                            {isZh ? row.codenameZh : row.codenameEn}
                          </div>
                          <div className="mt-0.5 text-[11px] font-normal text-[#6B7280] tabular-nums dark:text-[#9CA3AF]">
                            {isZh ? `质检 ${row.avgQuality} · ${row.runsCount} 次` : `Q ${row.avgQuality} · ${row.runsCount} runs`}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-[#4B5563] whitespace-nowrap dark:text-[#D1D5DB]">
                          {(laneLabelMap.get(row.lane) || row.lane).replace('车间', '')}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {row.elo}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#4B5563] tabular-nums dark:text-[#9CA3AF]">
                          {row.avgLatencyMs}ms
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span
                            className={
                              row.healthy
                                ? 'font-medium text-[#16A34A] dark:text-[#4ADE80]'
                                : 'font-medium text-[#D97706] dark:text-[#FBBF24]'
                            }
                          >
                            {row.healthy ? (isZh ? '健康' : 'Ready') : isZh ? '冷却中' : 'Cooldown'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <p className="text-xs leading-relaxed text-[#6B7280] dark:text-[#9CA3AF]">
              {isZh
                ? '每次请求在 5ms 内完成赛道分拣，自动挑选该车间 ELO 最高且健康的免费节点；复杂任务自动叠加异构多路升维与质检回写。'
                : 'Every request is triaged in under 5ms to the highest-ELO healthy free node for its lane, updating rankings in real time.'}
            </p>
          </div>
        ) : tab === 'dna' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                {isZh
                  ? `共 ${overview.promptDna.length} 条思维框架，推理前毫秒级注入`
                  : `${overview.promptDna.length} active training scaffolds`}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleEvolveDna}
                  disabled={evolvingDna}
                  className="flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-[#111827] transition-colors hover:bg-[#F7F8FA] disabled:opacity-50 whitespace-nowrap dark:border-[#23262F] dark:text-[#F3F4F6] dark:hover:bg-[#14161B]"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>{evolvingDna ? (isZh ? '提炼中…' : 'Evolving…') : isZh ? '自动提炼规则' : 'Auto Evolve'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAddingDna((v) => !v)}
                  className="flex h-8 items-center gap-1 rounded-lg bg-[#111827] px-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] whitespace-nowrap dark:bg-[#F3F4F6] dark:text-[#111827] dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isZh ? '新增规则' : 'Add'}</span>
                </button>
              </div>
            </div>

            {addingDna && (
              <form
                onSubmit={handleCreateDna}
                className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 dark:border-[#23262F] dark:bg-[#14161B]"
              >
                <div className="flex gap-2">
                  <select
                    value={newDnaLane}
                    onChange={(e) => setNewDnaLane(e.target.value as RefineryLane | 'all')}
                    className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs text-[#111827] outline-none dark:border-[#23262F] dark:bg-[#0B0C0F] dark:text-[#F3F4F6]"
                  >
                    <option value="all">{isZh ? '全车间通用' : 'All Lanes'}</option>
                    {overview.lanes.map((l) => (
                      <option key={l.id} value={l.id}>
                        {isZh ? l.labelZh : l.labelEn}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newDnaTitle}
                    onChange={(e) => setNewDnaTitle(e.target.value)}
                    placeholder={isZh ? '规则名称（如：数学推导强制验算）' : 'Rule title'}
                    maxLength={64}
                    className="h-8 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs outline-none dark:border-[#23262F] dark:bg-[#0B0C0F]"
                  />
                </div>
                <textarea
                  value={newDnaDirective}
                  onChange={(e) => setNewDnaDirective(e.target.value)}
                  rows={3}
                  maxLength={480}
                  placeholder={isZh ? '输入注入给免费模型的实时培训指令或纠错准则…' : 'Enter training directive injected before inference…'}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs outline-none dark:border-[#23262F] dark:bg-[#0B0C0F]"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingDna(false)}
                    className="rounded-lg px-3 py-1.5 text-xs text-[#6B7280] hover:text-[#111827] dark:text-[#9CA3AF]"
                  >
                    {isZh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-medium text-white dark:bg-[#F3F4F6] dark:text-[#111827]"
                  >
                    {isZh ? '保存并启用' : 'Save Rule'}
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] dark:divide-[#1F222A] dark:border-[#23262F]">
              {overview.promptDna.map((dna) => (
                <div key={dna.id} className="p-3.5 transition-colors hover:bg-[#F9FAFB] dark:hover:bg-[#14161B]/60">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {dna.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B7280] tabular-nums dark:text-[#9CA3AF]">
                        <span>{laneLabelMap.get(dna.lane) || dna.lane}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {dna.origin === 'evolved'
                            ? isZh ? '自动进化' : 'Evolved'
                            : dna.origin === 'user'
                              ? isZh ? '自定义' : 'Custom'
                              : isZh ? '核心框架' : 'Core'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{isZh ? `命中 ${dna.hitCount} 次` : `${dna.hitCount} hits`}</span>
                        {dna.avgGain > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#16A34A] dark:text-[#4ADE80]">+{dna.avgGain}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleDna(dna.id, !dna.enabled)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                          dna.enabled
                            ? 'border-[#111827] bg-[#111827] text-white dark:border-[#F3F4F6] dark:bg-[#F3F4F6] dark:text-[#111827]'
                            : 'border-[#E5E7EB] text-[#6B7280] dark:border-[#23262F] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {dna.enabled ? (isZh ? '已启用' : 'On') : isZh ? '已暂停' : 'Off'}
                      </button>
                      {dna.origin !== 'seed' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDna(dna.id)}
                          aria-label={isZh ? '删除规则' : 'Delete rule'}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-[#FEE2E2] hover:text-[#DC2626] dark:hover:bg-[#2A1215]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#4B5563] dark:text-[#D1D5DB]">
                    {dna.directive}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'runs' ? (
          <div className="space-y-3">
            {overview.recentRuns.length === 0 ? (
              <div className="rounded-xl border border-[#E5E7EB] px-4 py-10 text-center text-xs text-[#6B7280] dark:border-[#23262F] dark:text-[#9CA3AF]">
                {isZh
                  ? '暂无实时炼丹记录。回到主界面发送一条消息，即可看到 Token 进入工厂分拣、注入与升维的完整轨迹。'
                  : 'No runs yet. Send a message in the main chat to watch the Token Refinery triage and elevate responses live.'}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] dark:divide-[#1F222A] dark:border-[#23262F]">
                {overview.recentRuns.map((run) => (
                  <div key={run.id} className="p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {run.promptPreview}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums shrink-0">
                        {run.finalScore}
                        {run.qualityGain > 0 && (
                          <span className="ml-1 text-[#16A34A] dark:text-[#4ADE80]">+{run.qualityGain}</span>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B7280] tabular-nums dark:text-[#9CA3AF]">
                      <span>{(laneLabelMap.get(run.lane) || run.lane).replace('车间', '')}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {run.track === 'multi_elevate'
                          ? isZh ? '多路升维' : 'Multi-Elevate'
                          : isZh ? '毫秒直出' : 'Fast DNA'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {run.primaryCodename}
                        {run.secondaryCodename ? ` + ${run.secondaryCodename}` : ''}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isZh ? `分拣 ${run.triageMs}ms / 总计 ${(run.totalMs / 1000).toFixed(1)}s` : `${run.triageMs}ms / ${(run.totalMs / 1000).toFixed(1)}s`}
                      </span>
                      {run.distilledKind !== 'none' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#16A34A] dark:text-[#4ADE80]">
                            {run.distilledKind === 'dpo' ? 'DPO 已入库' : 'SFT 已入库'}
                          </span>
                        </>
                      )}
                    </div>
                    {run.dnaTitles.length > 0 && (
                      <div className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                        {isZh ? '注入框架：' : 'DNA: '}
                        {run.dnaTitles.join(' / ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Auto-Distill Switch + Export Controls */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 space-y-3 dark:border-[#23262F] dark:bg-[#14161B]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {isZh ? '自动蒸馏私有微调语料' : 'Auto-Distill Fine-Tuning Corpus'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                    {isZh
                      ? `SFT 高分样本 ${overview.summary.sftCount} 条 · DPO 升维偏好对 ${overview.summary.dpoCount} 条`
                      : `${overview.summary.sftCount} SFT · ${overview.summary.dpoCount} DPO pairs`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleAutoFlag('autoDistillCorpus', !overview.config.autoDistillCorpus)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    overview.config.autoDistillCorpus
                      ? 'border-[#111827] bg-[#111827] text-white dark:border-[#F3F4F6] dark:bg-[#F3F4F6] dark:text-[#111827]'
                      : 'border-[#E5E7EB] text-[#6B7280] dark:border-[#23262F]'
                  }`}
                >
                  {overview.config.autoDistillCorpus ? (isZh ? '自动入库开' : 'Auto On') : isZh ? '已暂停' : 'Paused'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#23262F]">
                <select
                  value={corpusLane}
                  onChange={(e) => setCorpusLane(e.target.value as RefineryLane | 'all')}
                  className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs text-[#111827] outline-none dark:border-[#23262F] dark:bg-[#0B0C0F] dark:text-[#F3F4F6]"
                >
                  <option value="all">{isZh ? '全部车间语料' : 'All Lanes'}</option>
                  {overview.lanes.map((l) => (
                    <option key={l.id} value={l.id}>
                      {isZh ? l.labelZh : l.labelEn}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleExportJsonl('sft')}
                  disabled={overview.summary.totalCorpusCount === 0}
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-[#111827] px-3 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] disabled:opacity-40 whitespace-nowrap dark:bg-[#F3F4F6] dark:text-[#111827]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '导出 SFT JSONL' : 'Export SFT'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportJsonl('dpo')}
                  disabled={overview.summary.dpoCount === 0}
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827] transition-colors hover:bg-[#F7F8FA] disabled:opacity-40 whitespace-nowrap dark:border-[#23262F] dark:bg-[#0B0C0F] dark:text-[#F3F4F6]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '导出 DPO 偏好对' : 'Export DPO'}</span>
                </button>
              </div>
            </div>

            {/* Distilled Samples Preview */}
            {filteredCorpus.length === 0 ? (
              <div className="rounded-xl border border-[#E5E7EB] px-4 py-10 text-center text-xs text-[#6B7280] dark:border-[#23262F] dark:text-[#9CA3AF]">
                {isZh
                  ? '高分对话与多路升维回答将自动过滤脱敏并沉淀于此，随时可一键导出训练您的自有微调模型。'
                  : 'Qualifying high-score turns and multi-model elevation pairs will automatically accumulate here for JSONL export.'}
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] dark:divide-[#1F222A] dark:border-[#23262F]">
                {filteredCorpus.map((item) => (
                  <div key={item.id} className="p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B7280] tabular-nums dark:text-[#9CA3AF]">
                      <span>
                        {item.kind.toUpperCase()} · {(laneLabelMap.get(item.lane) || item.lane).replace('车间', '')}
                      </span>
                      <span className="font-mono font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {isZh ? `质检 ${item.qualityScore}` : `Score ${item.qualityScore}`}
                        {item.qualityGain > 0 ? ` (+${item.qualityGain})` : ''}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {item.prompt}
                    </div>
                    <p className="text-xs leading-relaxed text-[#4B5563] line-clamp-3 dark:text-[#D1D5DB]">
                      {item.chosen}
                    </p>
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

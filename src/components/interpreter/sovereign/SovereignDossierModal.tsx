/**
 * ONE 独一出版级知识讲义预览与导出工作台 — Sovereign Publication Dossier Modal
 *
 * Transforms raw Classroom / Meeting / Call transcripts into a real publication-grade document:
 *  - Interactive toggle switches for all 5 user-selected innovative modules
 *  - Live crisp Vector SVG Mind Map rendered directly from synthesized concept tree
 *  - Teacher Exam Focus ("老师划重点") & Golden Verbatim Quotes
 *  - Structured Teacher-Student Q&A + Meeting Decisions & Action Timeline
 *  - Bilingual Domain Glossary + One-Click Import to EARTH ONE FSRS Flashcard Bank
 *  - Interactive AI Self-Test Quiz (clickable answers right inside preview!) + Spaced Repetition Plan
 *  - Cornell 3-Column Parallel Layout + Right-Side Margin Annotation Rail
 *  - One-Click Multi-Script Vector PDF Download
 */
import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  Check,
  Download,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Cpu,
  X,
} from 'lucide-react';
import {
  downloadSovereignPdf,
  isRtlCode,
  sovereignInterpreterFetch,
  type DossierModuleSelection,
  type PublicationDossier,
  type SovereignCaptionItem,
} from './types.ts';
import { oneToast } from '../../ui/interactions.tsx';

interface SovereignDossierModalProps {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  sceneType: 'classroom' | 'meeting' | 'call' | 'realtime';
  defaultTitle: string;
  segments: SovereignCaptionItem[];
  isDark: boolean;
}

const DEFAULT_MODULES: DossierModuleSelection = {
  includeMindMapAndHighlights: true,
  includeQaAndTimeline: true,
  includeQuizAndReviewPlan: true,
  includeGlossaryFlashcards: true,
  includeCornellParallel: true,
};

const MODULE_LABELS: Array<{ key: keyof DossierModuleSelection; title: string; desc: string }> = [
  { key: 'includeMindMapAndHighlights', title: '思维导图与考点金句', desc: '矢量知识树、老师划重点与原声金句' },
  { key: 'includeQaAndTimeline', title: '师生问答与决议时间轴', desc: '提问回答结构化、责任人与行动节点' },
  { key: 'includeQuizAndReviewPlan', title: 'AI 随堂自测与复习计划', desc: '自测练习题解析与遗忘曲线日程' },
  { key: 'includeGlossaryFlashcards', title: '双语术语词典与闪卡', desc: '专业词表并支持一键导入 FSRS 复习' },
  { key: 'includeCornellParallel', title: '双栏对照与康奈尔批注', desc: '原文、精译与右侧提示批注三栏排版' },
];

const BRANCH_COLORS = ['#0284C7', '#0369A1', '#0F766E', '#334155', '#4F46E5', '#475569'];

const InteractiveMindMapSvg: React.FC<{ mindMap: PublicationDossier['mindMap'] }> = ({ mindMap }) => {
  const branches = (mindMap.branches || []).slice(0, 6);
  const rowH = 74;
  const padY = 24;
  const svgW = 820;
  const svgH = Math.max(220, branches.length * rowH + padY * 2);
  const rootX = 20;
  const rootW = 184;
  const rootH = 52;
  const rootY = Math.round((svgH - rootH) / 2);
  const brX = 260;
  const brW = 216;
  const lfX = 530;
  const lfW = 270;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block rounded-lg border border-[#E2E8F0] dark:border-white/10 bg-[#F8FAFC] dark:bg-[#111827]"
      role="img"
      aria-label={`知识思维导图：${mindMap.centralTopic}`}
    >
      {branches.map((b, idx) => {
        const color = BRANCH_COLORS[idx % BRANCH_COLORS.length];
        const cy = padY + idx * rowH + rowH / 2;
        const leafSummary = (b.children || []).slice(0, 3).join(' · ') || b.emphasis || '核心分支';
        return (
          <g key={`${b.title}-${idx}`}>
            <path
              d={`M ${rootX + rootW} ${rootY + rootH / 2} C ${rootX + rootW + 26} ${rootY + rootH / 2}, ${brX - 26} ${cy}, ${brX} ${cy}`}
              fill="none"
              stroke={color}
              strokeWidth="1.8"
              strokeOpacity="0.78"
            />
            <rect
              x={brX}
              y={cy - 21}
              width={brW}
              height={42}
              rx={6}
              className="fill-white dark:fill-[#1B2333]"
              stroke={color}
              strokeWidth="1.4"
            />
            <circle cx={brX + 14} cy={cy} r={4} fill={color} />
            <text
              x={brX + 26}
              y={cy + 4}
              fontSize="12.5"
              fontWeight="600"
              className="fill-[#0F172A] dark:fill-[#F1F5F9]"
            >
              {b.title.length > 15 ? `${b.title.slice(0, 14)}…` : b.title}
            </text>

            <path
              d={`M ${brX + brW} ${cy} C ${brX + brW + 22} ${cy}, ${lfX - 22} ${cy}, ${lfX} ${cy}`}
              fill="none"
              stroke="#94A3B8"
              strokeWidth="1.2"
            />
            <rect
              x={lfX}
              y={cy - 18}
              width={lfW}
              height={36}
              rx={6}
              className="fill-[#F1F5F9] dark:fill-[#1E293B] stroke-[#E2E8F0] dark:stroke-white/10"
              strokeWidth="1"
            />
            <text
              x={lfX + 12}
              y={cy + 4}
              fontSize="11"
              className="fill-[#334155] dark:fill-[#CBD5E1]"
            >
              {leafSummary.length > 32 ? `${leafSummary.slice(0, 31)}…` : leafSummary}
            </text>
          </g>
        );
      })}

      <rect x={rootX} y={rootY} width={rootW} height={rootH} rx={8} fill="#0F172A" />
      <rect x={rootX + 10} y={rootY + 12} width={4} height={rootH - 24} rx={2} fill="#0284C7" />
      <text x={rootX + 24} y={rootY + 31} fontSize="13.5" fontWeight="700" fill="#F8FAFC">
        {mindMap.centralTopic.length > 12 ? `${mindMap.centralTopic.slice(0, 11)}…` : mindMap.centralTopic}
      </text>
    </svg>
  );
};

export const SovereignDossierModal: React.FC<SovereignDossierModalProps> = ({
  open,
  onClose,
  sessionId,
  sceneType,
  defaultTitle,
  segments,
  isDark,
}) => {
  const [title, setTitle] = useState(defaultTitle);
  const [modules, setModules] = useState<DossierModuleSelection>(DEFAULT_MODULES);
  const [dossier, setDossier] = useState<PublicationDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [stageHint, setStageHint] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [importingCards, setImportingCards] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quizChoices, setQuizChoices] = useState<Record<string, number>>({});
  const [revealedQuiz, setRevealedQuiz] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<'monograph' | 'cornell'>('monograph');

  React.useEffect(() => {
    if (open) {
      setTitle((prev) => prev || defaultTitle);
      setErrorMsg(null);
      if (sessionId && !dossier) {
        void handleSynthesize(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  const handleSynthesize = async (forceRegenerate: boolean) => {
    if (!sessionId) {
      setErrorMsg('请先开始录制并产生至少一条字幕记录。');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setStageHint('正在去噪重构口语语段并提炼主题章节…');
    const t1 = setTimeout(() => setStageHint('正在生成矢量知识思维导图、考点金句与随堂自测题…'), 2600);
    const t2 = setTimeout(() => setStageHint('正在排布双语术语词典与康奈尔批注双栏…'), 5600);
    try {
      const res = await sovereignInterpreterFetch<{ ok: boolean; dossier: PublicationDossier }>(
        `/api/interpreter/sovereign/sessions/${encodeURIComponent(sessionId)}/dossier`,
        {
          method: 'POST',
          body: JSON.stringify({
            customTitle: title.trim() || undefined,
            sceneType,
            forceRegenerate,
            fallbackSegments: segments.map((s) => ({
              id: s.id,
              direction: s.direction,
              speakerId: s.speakerId,
              speakerLabel: s.speakerLabel,
              sourceLanguage: s.sourceLanguage,
              targetLanguage: s.targetLanguage,
              sourceText: s.sourceText,
              translatedText: s.translatedText,
              startMs: s.startMs,
              endMs: s.endMs,
              provider: s.provider,
            })),
          }),
        },
      );
      if (res?.dossier) {
        setDossier(res.dossier);
        setTitle(res.dossier.title);
      }
    } catch (err: any) {
      setErrorMsg(String(err?.message || '讲义合成失败，请稍后重试。'));
    } finally {
      clearTimeout(t1);
      clearTimeout(t2);
      setLoading(false);
      setStageHint('');
    }
  };

  const handleDownloadPdf = async () => {
    if (!sessionId) return;
    setExportingPdf(true);
    setErrorMsg(null);
    try {
      const res = await downloadSovereignPdf(sessionId, modules, title.trim() || dossier?.title, false);
      oneToast(`出版级 PDF 已下载（共 ${res.pageCount} 页）`);
    } catch (err: any) {
      const msg = String(err?.message || 'PDF 生成失败');
      setErrorMsg(msg);
      oneToast(msg);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleImportFlashcards = async () => {
    if (!sessionId || !dossier?.glossary?.length) return;
    setImportingCards(true);
    try {
      const res = await sovereignInterpreterFetch<{ ok: boolean; importedCount: number }>(
        `/api/interpreter/sovereign/sessions/${encodeURIComponent(sessionId)}/dossier/import-flashcards`,
        {
          method: 'POST',
          body: JSON.stringify({ terms: dossier.glossary }),
        },
      );
      setImportedCount(res.importedCount);
      oneToast(`已将 ${res.importedCount} 条专业术语一键导入站内 FSRS 生词闪卡库`);
    } catch (err: any) {
      oneToast(String(err?.message || '词卡导入失败'));
    } finally {
      setImportingCards(false);
    }
  };

  const toggleModule = (key: keyof DossierModuleSelection) => {
    setModules((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const enabledCount = useMemo(() => Object.values(modules).filter(Boolean).length, [modules]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="出版级知识讲义 PDF 合成台"
    >
      <div
        className={`w-full max-w-6xl h-[90dvh] rounded-lg border overflow-hidden flex flex-col ${
          isDark
            ? 'bg-[#0B0F17] border-white/12 text-[#F1F5F9]'
            : 'bg-white border-[#E2E8F0] text-[#0F172A]'
        }`}
      >
        {/* Top Bar */}
        <header
          className={`flex items-center justify-between gap-4 px-5 py-3.5 border-b shrink-0 ${
            isDark ? 'border-white/10 bg-[#111827]' : 'border-[#E2E8F0] bg-[#F8FAFC]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-[#0284C7] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold truncate">出版级知识讲义合成台</h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
                AI 深度语义重构 · 非聊天框流水账 · 已启用 {enabledCount}/5 项增强模块
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleSynthesize(true)}
              disabled={loading || !sessionId}
              className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                isDark
                  ? 'border-white/12 hover:bg-white/5 text-[#E2E8F0]'
                  : 'border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#0F172A]'
              } disabled:opacity-50`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新提炼
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={loading || exportingPdf || !dossier}
              className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold bg-[#0284C7] hover:bg-[#0369A1] text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              导出矢量 PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭讲义预览"
              className={`min-h-[40px] min-w-[40px] rounded-lg inline-flex items-center justify-center transition-colors ${
                isDark ? 'hover:bg-white/10 text-[#94A3B8]' : 'hover:bg-slate-100 text-[#475569]'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body: Left Module Customizer + Right Editorial Preview */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Rail: Title & 5 Innovation Modules */}
          <aside
            className={`w-full lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r p-4 overflow-y-auto space-y-4 ${
              isDark ? 'border-white/10 bg-[#0F172A]' : 'border-[#E2E8F0] bg-[#F8FAFC]'
            }`}
          >
            <div>
              <label className="block text-xs font-medium text-[#64748B] dark:text-[#94A3B8] mb-1.5">
                讲义标题
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入课程或会议正式标题"
                className={`w-full px-3 py-2 text-sm rounded-lg border outline-none transition-colors ${
                  isDark
                    ? 'bg-[#111827] border-white/12 text-white focus:border-[#0284C7]'
                    : 'bg-white border-[#CBD5E1] text-[#0F172A] focus:border-[#0284C7]'
                }`}
              />
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                <Layers className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>PDF 创新模块定制</span>
              </div>
              <div className="space-y-2">
                {MODULE_LABELS.map((item) => {
                  const active = modules[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => toggleModule(item.key)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2.5 ${
                        active
                          ? isDark
                            ? 'bg-[#0284C7]/15 border-[#38BDF8]/40'
                            : 'bg-[#F0F9FF] border-[#7DD3FC]'
                          : isDark
                            ? 'bg-transparent border-white/10 hover:bg-white/5'
                            : 'bg-white border-[#E2E8F0] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          active
                            ? 'bg-[#0284C7] border-[#0284C7] text-white'
                            : isDark
                              ? 'border-white/25'
                              : 'border-[#CBD5E1]'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold leading-snug">{item.title}</span>
                        <span className="block text-[11px] text-[#64748B] dark:text-[#94A3B8] mt-0.5 leading-snug">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {dossier && dossier.glossary.length > 0 && (
              <div
                className={`p-3 rounded-lg border ${
                  isDark ? 'bg-[#111827] border-white/10' : 'bg-white border-[#E2E8F0]'
                }`}
              >
                <div className="text-xs font-semibold mb-1">站内记忆联动</div>
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mb-2.5">
                  已从本场提炼 {dossier.glossary.length} 条高价值专业术语，可一键推送至 FSRS 间隔复习词卡库。
                </p>
                <button
                  type="button"
                  onClick={handleImportFlashcards}
                  disabled={importingCards}
                  className={`w-full min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
                    isDark
                      ? 'border-[#38BDF8]/40 text-[#7DD3FC] hover:bg-[#0284C7]/15'
                      : 'border-[#0284C7]/40 text-[#0369A1] hover:bg-[#F0F9FF]'
                  }`}
                >
                  {importingCards ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookMarked className="w-3.5 h-3.5" />
                  )}
                  {importedCount !== null ? `已导入 ${importedCount} 条词卡` : '一键导入 FSRS 闪卡'}
                </button>
              </div>
            )}
          </aside>

          {/* Right Canvas: Editorial Monograph Preview */}
          <main className="flex-1 min-w-0 overflow-y-auto p-5 sm:p-8">
            {errorMsg && (
              <div className="mb-4 px-4 py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300 text-xs">
                {errorMsg}
              </div>
            )}

            {loading ? (
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center gap-3">
                <Loader2 className="w-8 h-8 text-[#0284C7] animate-spin" />
                <div className="text-sm font-semibold">独一 AI 编辑部正在重构出版级讲义</div>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md">{stageHint}</p>
              </div>
            ) : !dossier ? (
              <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center gap-3">
                <Cpu className="w-7 h-7 text-[#0284C7]" />
                <div className="text-sm font-medium">点击下方按钮立即将本场记录重构为出版级讲义</div>
                <button
                  type="button"
                  onClick={() => handleSynthesize(false)}
                  className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-[#0284C7] text-white hover:bg-[#0369A1]"
                >
                  开始生成讲义
                </button>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-8">
                {/* Preview View Switcher */}
                <div className="flex items-center justify-between gap-4 border-b border-[#E2E8F0] dark:border-white/10 pb-3">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-white/5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('monograph')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeTab === 'monograph'
                          ? isDark
                            ? 'bg-[#1E293B] text-white'
                            : 'bg-white text-[#0F172A]'
                          : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    >
                      精编知识讲义
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('cornell')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeTab === 'cornell'
                          ? isDark
                            ? 'bg-[#1E293B] text-white'
                            : 'bg-white text-[#0F172A]'
                          : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    >
                      康奈尔双栏批注 ({dossier.cornellPairs.length})
                    </button>
                  </div>
                  <div className="text-xs text-[#64748B] dark:text-[#94A3B8] font-mono tabular-nums">
                    {dossier.durationLabel} · {dossier.languagesDetected.join(' / ') || '多语种'}
                  </div>
                </div>

                {activeTab === 'monograph' ? (
                  <>
                    {/* Cover Masthead */}
                    <div className="border-t-2 border-[#0F172A] dark:border-white/80 pt-5 pb-4 border-b border-b-[#E2E8F0] dark:border-b-white/10">
                      <div className="text-xs font-semibold tracking-wider text-[#0284C7] mb-1.5">
                        ONE 独一智声 · 出版级知识手册
                      </div>
                      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-snug">
                        {title || dossier.title}
                      </h1>
                      <p className="text-sm text-[#475569] dark:text-[#94A3B8] mt-1">{dossier.subtitle}</p>
                      <div className="mt-3 text-xs text-[#64748B] dark:text-[#94A3B8] flex flex-wrap items-center gap-2">
                        <span>{new Date(dossier.generatedAt).toLocaleDateString('zh-CN')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{dossier.durationLabel}</span>
                        {dossier.speakerStats.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {dossier.speakerStats.map((s) => `${s.label} ${s.count}段`).join(' / ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Executive Brief */}
                    <section
                      className={`p-5 rounded-lg border space-y-2.5 ${
                        isDark ? 'bg-[#111827] border-white/10' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <h3 className="text-xs font-bold tracking-wider text-[#0284C7]">核心执行摘要</h3>
                      {dossier.executiveSummary.map((p, i) => (
                        <p key={i} className="text-sm leading-relaxed">
                          {p}
                        </p>
                      ))}
                      {dossier.coreTakeaways.length > 0 && (
                        <div className="pt-3 mt-2 border-t border-[#E2E8F0] dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {dossier.coreTakeaways.map((t, i) => (
                            <div key={i} className="text-xs leading-relaxed">
                              <span className="font-mono font-bold text-[#0284C7] mr-1.5">0{i + 1}.</span>
                              {t}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* 01. Vector SVG Mind Map */}
                    {modules.includeMindMapAndHighlights && dossier.mindMap.branches.length > 0 && (
                      <section className="space-y-3">
                        <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                          <span className="font-mono text-xs text-[#0284C7]">01</span>
                          <span>视觉知识思维导图</span>
                        </h3>
                        <InteractiveMindMapSvg mindMap={dossier.mindMap} />
                      </section>
                    )}

                    {/* 02. Synthesized Chapters + Teacher Exam Focus + Golden Quotes */}
                    <section className="space-y-5">
                      <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                        <span className="font-mono text-xs text-[#0284C7]">02</span>
                        <span>结构化核心章节</span>
                      </h3>
                      {dossier.chapters.map((ch) => (
                        <article key={ch.index} className="space-y-2.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <h4 className="text-sm sm:text-base font-bold">
                              <span className="font-mono text-[#0284C7] mr-1.5">
                                {String(ch.index).padStart(2, '0')}.
                              </span>
                              {ch.heading}
                            </h4>
                            {ch.timeRange && (
                              <span className="text-xs font-mono tabular-nums text-[#64748B] shrink-0">
                                {ch.timeRange}
                              </span>
                            )}
                          </div>
                          <p className="text-sm leading-7 text-[#1E293B] dark:text-[#CBD5E1]">
                            {ch.synthesizedProse}
                          </p>
                          {modules.includeMindMapAndHighlights && ch.examFocusPoints.length > 0 && (
                            <div
                              className={`p-3.5 rounded-lg border space-y-1.5 ${
                                isDark
                                  ? 'bg-[#0284C7]/12 border-[#38BDF8]/30'
                                  : 'bg-[#F0F9FF] border-[#BAE6FD]'
                              }`}
                            >
                              <div className="text-xs font-bold text-[#0369A1] dark:text-[#38BDF8]">
                                {dossier.sceneType === 'classroom' ? '老师划重点 · 核心考点' : '本节关键结论'}
                              </div>
                              <ul className="list-disc pl-4 space-y-1 text-xs leading-relaxed">
                                {ch.examFocusPoints.map((pt, pi) => (
                                  <li key={pi}>{pt}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {modules.includeMindMapAndHighlights && ch.goldenQuotes.length > 0 && (
                            <div className="space-y-2">
                              {ch.goldenQuotes.map((q, qi) => (
                                <blockquote
                                  key={qi}
                                  className={`p-3.5 rounded-lg border text-xs space-y-1 ${
                                    isDark
                                      ? 'bg-[#111827] border-white/10'
                                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                                  }`}
                                >
                                  <p className="italic text-sm">“{q.quote}”</p>
                                  {q.translation && (
                                    <p className="text-[#475569] dark:text-[#94A3B8]">{q.translation}</p>
                                  )}
                                  <footer className="text-[11px] text-[#64748B]">
                                    {q.speaker}
                                    {q.timestamp ? ` · ${q.timestamp}` : ''}
                                  </footer>
                                </blockquote>
                              ))}
                            </div>
                          )}
                        </article>
                      ))}
                    </section>

                    {/* 03. Structured Q&A + Action Timeline */}
                    {modules.includeQaAndTimeline &&
                      (dossier.qaPairs.length > 0 || dossier.actionTimeline.length > 0) && (
                        <section className="space-y-4">
                          <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                            <span className="font-mono text-xs text-[#0284C7]">03</span>
                            <span>
                              {dossier.sceneType === 'classroom'
                                ? '师生问答结构化与课后行动轴'
                                : '核心问答与决议待办时间轴'}
                            </span>
                          </h3>
                          {dossier.qaPairs.length > 0 && (
                            <div className="space-y-3">
                              {dossier.qaPairs.map((qa, i) => (
                                <div
                                  key={i}
                                  className={`p-4 rounded-lg border space-y-1.5 text-xs ${
                                    isDark ? 'bg-[#111827] border-white/10' : 'bg-white border-[#E2E8F0]'
                                  }`}
                                >
                                  <div>
                                    <span className="font-bold mr-1.5">问 · {qa.asker}</span>
                                    <span className="font-mono text-[#64748B] mr-2">{qa.timestamp}</span>
                                    <span>{qa.question}</span>
                                  </div>
                                  <div className="text-[#1E293B] dark:text-[#CBD5E1]">
                                    <span className="font-bold text-[#0284C7] mr-1.5">答 · {qa.responder}</span>
                                    {qa.answer}
                                  </div>
                                  {qa.keyTakeaway && (
                                    <div className="pt-1.5 border-t border-dashed border-[#E2E8F0] dark:border-white/10 text-[#64748B]">
                                      核心启发：{qa.keyTakeaway}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          {dossier.actionTimeline.length > 0 && (
                            <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-white/10">
                              <table className="w-full text-xs text-left">
                                <thead className={isDark ? 'bg-[#111827]' : 'bg-[#F1F5F9]'}>
                                  <tr>
                                    <th className="px-3 py-2.5">时间</th>
                                    <th className="px-3 py-2.5">负责人</th>
                                    <th className="px-3 py-2.5">决议 / 行动项</th>
                                    <th className="px-3 py-2.5">时间节点</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E2E8F0] dark:divide-white/10">
                                  {dossier.actionTimeline.map((a, i) => (
                                    <tr key={i}>
                                      <td className="px-3 py-2.5 font-mono tabular-nums">{a.timestamp || '—'}</td>
                                      <td className="px-3 py-2.5 font-medium">{a.owner}</td>
                                      <td className="px-3 py-2.5">{a.description}</td>
                                      <td className="px-3 py-2.5 text-[#64748B]">{a.deadline}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </section>
                      )}

                    {/* 04. Bilingual Glossary Table */}
                    {modules.includeGlossaryFlashcards && dossier.glossary.length > 0 && (
                      <section className="space-y-3">
                        <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                          <span className="font-mono text-xs text-[#0284C7]">04</span>
                          <span>双语专业术语词典与闪卡清单</span>
                        </h3>
                        <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-white/10">
                          <table className="w-full text-xs text-left">
                            <thead className={isDark ? 'bg-[#111827]' : 'bg-[#F1F5F9]'}>
                              <tr>
                                <th className="px-3 py-2.5">原词 / 术语</th>
                                <th className="px-3 py-2.5">精准译法</th>
                                <th className="px-3 py-2.5">语境释义与例句</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0] dark:divide-white/10">
                              {dossier.glossary.map((g, i) => (
                                <tr key={i}>
                                  <td className="px-3 py-2.5 font-semibold">
                                    {g.term}
                                    {g.phonetic && (
                                      <div className="font-mono text-[11px] font-normal text-[#64748B]">
                                        {g.phonetic}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 font-semibold text-[#0369A1] dark:text-[#38BDF8]">{g.translation}</td>
                                  <td className="px-3 py-2.5">
                                    <div>{g.definition}</div>
                                    {g.example && (
                                      <div className="text-[11px] text-[#64748B] mt-0.5">例：{g.example}</div>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    )}

                    {/* 05. Interactive AI Self-Test Quiz + Review Plan */}
                    {modules.includeQuizAndReviewPlan &&
                      (dossier.selfTestQuiz.length > 0 || dossier.reviewSchedule.length > 0) && (
                        <section className="space-y-4">
                          <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                            <span className="font-mono text-xs text-[#0284C7]">05</span>
                            <span>AI 随堂自测与遗忘曲线复习计划</span>
                          </h3>
                          <div className="space-y-3">
                            {dossier.selfTestQuiz.map((q, idx) => {
                              const picked = quizChoices[q.id];
                              const revealed = Boolean(revealedQuiz[q.id]);
                              return (
                                <div
                                  key={q.id}
                                  className={`p-4 rounded-lg border space-y-2.5 ${
                                    isDark ? 'bg-[#111827] border-white/10' : 'bg-white border-[#E2E8F0]'
                                  }`}
                                >
                                  <div className="text-sm font-semibold">
                                    Q{idx + 1}. {q.question}
                                  </div>
                                  {q.options && q.options.length > 0 && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      {q.options.map((opt, oi) => {
                                        const isPicked = picked === oi;
                                        const isCorrect = q.correctIndex === oi;
                                        const showStyle = revealed
                                          ? isCorrect
                                            ? 'border-emerald-600 bg-emerald-500/10'
                                            : isPicked
                                              ? 'border-red-500 bg-red-500/10'
                                              : 'border-[#E2E8F0] dark:border-white/10'
                                          : isPicked
                                            ? 'border-[#0284C7] bg-[#0284C7]/10'
                                            : 'border-[#E2E8F0] dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5';
                                        return (
                                          <button
                                            key={oi}
                                            type="button"
                                            onClick={() => {
                                              setQuizChoices((prev) => ({ ...prev, [q.id]: oi }));
                                              setRevealedQuiz((prev) => ({ ...prev, [q.id]: true }));
                                            }}
                                            className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors ${showStyle}`}
                                          >
                                            <span className="font-mono font-bold mr-1.5">
                                              {String.fromCharCode(65 + oi)}.
                                            </span>
                                            {opt}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                  {!revealed && (
                                    <button
                                      type="button"
                                      onClick={() => setRevealedQuiz((prev) => ({ ...prev, [q.id]: true }))}
                                      className="text-xs font-medium text-[#0284C7] hover:underline"
                                    >
                                      查看参考答案与解析
                                    </button>
                                  )}
                                  {revealed && (
                                    <div
                                      className={`p-3 rounded-lg text-xs leading-relaxed ${
                                        isDark ? 'bg-white/5 text-[#CBD5E1]' : 'bg-[#F8FAFC] text-[#334155]'
                                      }`}
                                    >
                                      <strong>参考答案：</strong>
                                      {q.answer}
                                      {q.explanation ? ` — ${q.explanation}` : ''}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {dossier.reviewSchedule.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                              {dossier.reviewSchedule.map((st, i) => (
                                <div
                                  key={i}
                                  className={`p-3.5 rounded-lg border space-y-1.5 ${
                                    isDark ? 'bg-[#111827] border-white/10' : 'bg-white border-[#E2E8F0]'
                                  }`}
                                >
                                  <div className="text-xs font-bold text-[#0284C7]">{st.stage}</div>
                                  <div className="text-xs font-medium">{st.focus}</div>
                                  <ul className="space-y-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                                    {st.checklist.map((c, ci) => (
                                      <li key={ci}>☐ {c}</li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                  </>
                ) : (
                  /* Cornell 3-Column Parallel Layout + Margin Annotation Rail */
                  <section className="space-y-3">
                    <h3 className="text-base font-bold border-b border-[#E2E8F0] dark:border-white/10 pb-2">
                      多语双栏对照精排版与右侧康奈尔批注栏
                    </h3>
                    <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] dark:border-white/10">
                      <table className="w-full text-xs text-left">
                        <thead className={isDark ? 'bg-[#111827]' : 'bg-[#F1F5F9]'}>
                          <tr>
                            <th className="px-3 py-2.5 w-[36%]">原文精校</th>
                            <th className="px-3 py-2.5 w-[40%]">流畅译文</th>
                            <th className="px-3 py-2.5 w-[24%]">右侧批注栏</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0] dark:divide-white/10">
                          {dossier.cornellPairs.map((row, idx) => (
                            <tr
                              key={idx}
                              className={row.isHighlight ? (isDark ? 'bg-[#0284C7]/10' : 'bg-[#F0F9FF]') : ''}
                            >
                              <td
                                className="px-3 py-3 align-top"
                                dir={isRtlCode(row.sourceLanguage) ? 'rtl' : 'ltr'}
                              >
                                <div className="text-[11px] text-[#64748B] mb-1" dir="ltr">
                                  {row.speaker} · <span className="font-mono tabular-nums">{row.timestamp}</span>
                                </div>
                                <div className="leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                                  {row.original}
                                </div>
                              </td>
                              <td
                                className="px-3 py-3 align-top font-medium leading-relaxed"
                                dir={isRtlCode(row.targetLanguage) ? 'rtl' : 'ltr'}
                              >
                                {row.translation}
                              </td>
                              <td
                                className={`px-3 py-3 align-top border-l ${
                                  isDark
                                    ? 'bg-[#0F172A] border-white/10 text-[#7DD3FC]'
                                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0369A1]'
                                }`}
                              >
                                {row.marginCue}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};

/**
 * ONE 独一出版级双语 PDF 编译工作台 — 4-Chapter Bilingual Vector PDF Studio Modal
 *
 * Strictly aligns with the 4 standard publication chapters:
 *   01 核心纪要（本场主题、核心结论、关键术语）
 *   02 知识导图高清矢量图（无损缩放的完整逻辑结构图）
 *   03 连续双语对照正稿（左右分栏或阿语优化上下双轨 + 精确 RTL/LTR 混排 + 引用角标）
 *   04 AI 查证资料与出处溯源附录（本地图书馆与网络查证原文摘录及双语对照解释）
 */
import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  Check,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  downloadSovereignPdf,
  hasArabicScript,
  isRtlCode,
  sovereignInterpreterFetch,
  type DossierCitationEntry,
  type DossierModuleSelection,
  type DualTrackLayout,
  type LiveDossierPayload,
  type MindMapBranch,
  type PublicationDossier,
  type SovereignCaptionItem,
  type StitchedManuscriptRow,
} from './types.ts';
import { oneToast } from '../../ui/interactions.tsx';

interface SovereignDossierModalProps {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  sceneType: 'classroom' | 'meeting' | 'realtime';
  defaultTitle: string;
  segments: SovereignCaptionItem[];
  stitchedManuscript: StitchedManuscriptRow[];
  citationsAppendix: DossierCitationEntry[];
  liveMindMap?: {
    centralTopic: string;
    branches: MindMapBranch[];
  };
  dualLayout: DualTrackLayout;
  isDark: boolean;
  onPdfCompilingChange?: (active: boolean, done?: boolean) => void;
}

const DEFAULT_MODULES: DossierModuleSelection = {
  includeMindMapAndHighlights: true,
  includeQaAndTimeline: true,
  includeQuizAndReviewPlan: true,
  includeGlossaryFlashcards: true,
  includeCornellParallel: true,
};

const MODULE_LABELS: Array<{ key: keyof DossierModuleSelection; title: string; desc: string }> = [
  { key: 'includeMindMapAndHighlights', title: '02 知识导图高清矢量图', desc: '无损缩放的完整逻辑结构图与考点金句' },
  { key: 'includeCornellParallel', title: '03 连续双语对照正稿', desc: 'RTL 阿语与 LTR 中英精准混排对齐及引用角标' },
  { key: 'includeGlossaryFlashcards', title: '关键术语词典与闪卡', desc: '本场核心术语定义并支持一键导入 FSRS 复习' },
  { key: 'includeQaAndTimeline', title: '问答记录与行动时间轴', desc: '课堂师生问答、会议决议与责任人时间轴' },
  { key: 'includeQuizAndReviewPlan', title: '随堂自测与复习计划', desc: '巩固自测题与间隔重复复习日程' },
];

const BRANCH_COLORS = ['#0071E3', '#0369A1', '#0F766E', '#334155', '#4F46E5', '#475569'];

const SOURCE_KIND_LABELS: Record<DossierCitationEntry['sourceKind'], string> = {
  local_library: '本地数字图书馆',
  web: '权威网络查证',
  classical_knowledge: '经典文献核验',
};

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
      className="w-full h-auto block rounded-xl border border-[var(--nh-border)] bg-[var(--nh-canvas)]"
      role="img"
      aria-label={`知识导图：${mindMap.centralTopic}`}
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
              strokeWidth="1.6"
              strokeOpacity="0.78"
            />
            <rect
              x={brX}
              y={cy - 21}
              width={brW}
              height={42}
              rx={8}
              fill="var(--nh-surface)"
              stroke={color}
              strokeWidth="1.3"
            />
            <circle cx={brX + 14} cy={cy} r={4} fill={color} />
            <text
              x={brX + 26}
              y={cy + 4}
              fontSize="12.5"
              fontWeight="600"
              fill="var(--nh-ink)"
            >
              {b.title.length > 15 ? `${b.title.slice(0, 14)}…` : b.title}
            </text>

            <path
              d={`M ${brX + brW} ${cy} C ${brX + brW + 22} ${cy}, ${lfX - 22} ${cy}, ${lfX} ${cy}`}
              fill="none"
              stroke="var(--nh-border-strong)"
              strokeWidth="1.2"
            />
            <rect
              x={lfX}
              y={cy - 18}
              width={lfW}
              height={36}
              rx={7}
              fill="var(--nh-surface-muted)"
              stroke="var(--nh-border)"
              strokeWidth="1"
            />
            <text
              x={lfX + 12}
              y={cy + 4}
              fontSize="11"
              fill="var(--nh-ink-muted)"
            >
              {leafSummary.length > 32 ? `${leafSummary.slice(0, 31)}…` : leafSummary}
            </text>
          </g>
        );
      })}

      <rect x={rootX} y={rootY} width={rootW} height={rootH} rx={10} fill="var(--nh-ink)" />
      <rect x={rootX + 10} y={rootY + 12} width={4} height={rootH - 24} rx={2} fill="#0071E3" />
      <text x={rootX + 24} y={rootY + 31} fontSize="13.5" fontWeight="700" fill="var(--nh-surface)">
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
  stitchedManuscript,
  citationsAppendix,
  liveMindMap,
  dualLayout,
  onPdfCompilingChange,
}) => {
  const [title, setTitle] = useState(defaultTitle);
  const [modules, setModules] = useState<DossierModuleSelection>(DEFAULT_MODULES);
  const [pdfDualLayout, setPdfDualLayout] = useState<DualTrackLayout>(dualLayout);
  const [dossier, setDossier] = useState<PublicationDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [stageHint, setStageHint] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [importingCards, setImportingCards] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const livePayload = useMemo<LiveDossierPayload>(
    () => ({
      stitchedManuscript,
      citationsAppendix,
      liveMindMap: liveMindMap && liveMindMap.branches.length > 0 ? liveMindMap : undefined,
      dualLayout: pdfDualLayout,
    }),
    [stitchedManuscript, citationsAppendix, liveMindMap, pdfDualLayout],
  );

  React.useEffect(() => {
    setPdfDualLayout(dualLayout);
  }, [dualLayout]);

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
      setErrorMsg('请先开始同传或输入至少一段文本记录。');
      return;
    }
    setLoading(true);
    onPdfCompilingChange?.(true, false);
    setErrorMsg(null);
    setStageHint('正在编译四章出版级双语结构（核心纪要 + 矢量导图 + 连续正稿 + 溯源附录）…');
    try {
      const res = await sovereignInterpreterFetch<{ ok: boolean; dossier: PublicationDossier }>(
        `/api/interpreter/sovereign/sessions/${encodeURIComponent(sessionId)}/dossier`,
        {
          method: 'POST',
          body: JSON.stringify({
            customTitle: title.trim() || undefined,
            sceneType,
            forceRegenerate,
            ...livePayload,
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
        onPdfCompilingChange?.(false, true);
      }
    } catch (err: any) {
      setErrorMsg(String(err?.message || '出版级讲义编译失败，请稍后重试。'));
      onPdfCompilingChange?.(false, false);
    } finally {
      setLoading(false);
      setStageHint('');
    }
  };

  const handleDownloadPdf = async () => {
    if (!sessionId) return;
    setExportingPdf(true);
    onPdfCompilingChange?.(true, false);
    setErrorMsg(null);
    try {
      const res = await downloadSovereignPdf(
        sessionId,
        modules,
        title.trim() || dossier?.title,
        false,
        livePayload,
      );
      onPdfCompilingChange?.(false, true);
      oneToast(`出版级四章双语矢量 PDF 已下载（共 ${res.pageCount} 页）`);
    } catch (err: any) {
      const msg = String(err?.message || 'PDF 编译导出失败');
      setErrorMsg(msg);
      onPdfCompilingChange?.(false, false);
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

  const displayManuscript = useMemo(() => {
    if (dossier?.stitchedManuscript && dossier.stitchedManuscript.length > 0) {
      return dossier.stitchedManuscript;
    }
    return stitchedManuscript;
  }, [dossier, stitchedManuscript]);

  const displayCitations = useMemo(() => {
    if (dossier?.citationsAppendix && dossier.citationsAppendix.length > 0) {
      return dossier.citationsAppendix;
    }
    return citationsAppendix;
  }, [dossier, citationsAppendix]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="出版级双语 PDF 编译引擎"
    >
      <div className="w-full max-w-6xl h-[90dvh] rounded-2xl border border-[var(--nh-border)] bg-[var(--nh-canvas)] text-[var(--nh-ink)] shadow-2xl overflow-hidden flex flex-col">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[var(--nh-border)] bg-[var(--nh-surface)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-[var(--nh-signal)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold truncate">L4 出版级中阿/中英双语 PDF 编译引擎</h2>
              <p className="text-xs text-[var(--nh-ink-muted)] truncate">
                原生矢量排版 · 严格 RTL 阿拉伯语与 LTR 中英混排对齐 · 四大标准出版章节
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleSynthesize(true)}
              disabled={loading || !sessionId}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border border-[var(--nh-border)] hover:bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新编译
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={loading || exportingPdf || !dossier}
              className="min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold bg-[var(--nh-signal)] hover:bg-[var(--nh-signal-strong)] text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              导出出版级 PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭编译台"
              className="min-h-[38px] min-w-[38px] rounded-lg inline-flex items-center justify-center text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body: Left Compiler Controls + Right 4-Chapter Editorial Preview */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <aside className="w-full lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--nh-border)] bg-[var(--nh-surface-muted)] p-4 overflow-y-auto space-y-4">
            <div>
              <label className="block text-xs font-medium text-[var(--nh-ink-muted)] mb-1.5">
                出版文档标题
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入正式讲义或归档标题"
                className="w-full px-3 py-2 text-sm rounded-lg border outline-none transition-colors bg-[var(--nh-surface)] border-[var(--nh-border)] text-[var(--nh-ink)] focus:border-[var(--nh-signal)]"
              />
            </div>

            <div>
              <div className="text-xs font-medium text-[var(--nh-ink-muted)] mb-1.5">
                双语正稿混排板式
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPdfDualLayout('side_by_side')}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    pdfDualLayout === 'side_by_side'
                      ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)]'
                  }`}
                >
                  左右双栏对齐
                </button>
                <button
                  type="button"
                  onClick={() => setPdfDualLayout('stacked_arabic')}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    pdfDualLayout === 'stacked_arabic'
                      ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)]'
                  }`}
                >
                  阿语上下双轨
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                <Layers className="w-3.5 h-3.5 text-[var(--nh-signal)]" />
                <span>章节与模块开关</span>
              </div>
              <div className="space-y-2">
                {MODULE_LABELS.map((item) => {
                  const active = modules[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => toggleModule(item.key)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2.5 cursor-pointer ${
                        active
                          ? 'bg-[var(--nh-signal-soft)] border-[var(--nh-signal-border)]'
                          : 'bg-[var(--nh-surface)] border-[var(--nh-border)] hover:border-[var(--nh-border-strong)]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          active
                            ? 'bg-[var(--nh-signal)] border-[var(--nh-signal)] text-white'
                            : 'border-[var(--nh-border-strong)]'
                        }`}
                      >
                        {active && <Check className="w-3 h-3" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold leading-snug text-[var(--nh-ink)]">{item.title}</span>
                        <span className="block text-[11px] text-[var(--nh-ink-muted)] mt-0.5 leading-snug">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {dossier && dossier.glossary.length > 0 && (
              <div className="p-3 rounded-lg border bg-[var(--nh-surface)] border-[var(--nh-border)]">
                <div className="text-xs font-semibold mb-1">术语同步至记忆库</div>
                <p className="text-[11px] text-[var(--nh-ink-muted)] mb-2.5">
                  已提炼 {dossier.glossary.length} 条关键术语，支持一键推送至 FSRS 间隔复习词卡库。
                </p>
                <button
                  type="button"
                  onClick={handleImportFlashcards}
                  disabled={importingCards}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 border border-[var(--nh-signal-border)] text-[var(--nh-signal)] hover:bg-[var(--nh-signal-soft)] transition-colors cursor-pointer"
                >
                  {importingCards ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookMarked className="w-3.5 h-3.5" />}
                  {importedCount !== null ? `已导入 ${importedCount} 条词卡` : '一键导入 FSRS 闪卡'}
                </button>
              </div>
            )}
          </aside>

          {/* Right Canvas: 4-Chapter Editorial Publication Preview */}
          <main className="flex-1 min-w-0 overflow-y-auto bg-[var(--nh-surface)] p-5 sm:p-8 select-text">
            {errorMsg && (
              <div className="mb-4 px-4 py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300 text-xs">
                {errorMsg}
              </div>
            )}

            {loading ? (
              <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center gap-3">
                <Loader2 className="w-8 h-8 text-[var(--nh-signal)] animate-spin" />
                <div className="text-sm font-semibold">正在编译出版级双语四章手稿</div>
                <p className="text-xs text-[var(--nh-ink-muted)] max-w-md">{stageHint}</p>
              </div>
            ) : !dossier ? (
              <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center gap-3">
                <Cpu className="w-7 h-7 text-[var(--nh-signal)]" />
                <div className="text-sm font-medium">点击下方按钮立即编译四章出版级双语 PDF</div>
                <button
                  type="button"
                  onClick={() => handleSynthesize(false)}
                  className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-[var(--nh-signal)] text-white hover:bg-[var(--nh-signal-strong)] cursor-pointer transition-colors"
                >
                  开始编译
                </button>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-8">
                {/* Publication Cover Masthead */}
                <div className="border-t-2 border-[var(--nh-ink)] pt-5 pb-4 border-b border-b-[var(--nh-border)]">
                  <div className="text-xs font-semibold tracking-wider text-[var(--nh-signal)] mb-1.5">
                    ONE 独一智声 · 出版级双语知识档案
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-snug">
                    {title || dossier.title}
                  </h1>
                  <p className="text-sm text-[var(--nh-ink-muted)] mt-1">{dossier.subtitle}</p>
                  <div className="mt-3 text-xs text-[var(--nh-ink-muted)] flex flex-wrap items-center gap-2 tabular-nums">
                    <span>{new Date(dossier.generatedAt).toLocaleDateString('zh-CN')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{dossier.durationLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{displayManuscript.length} 连续段落</span>
                    <span aria-hidden="true">·</span>
                    <span>{displayCitations.length} 条查证溯源</span>
                  </div>
                </div>

                {/* CHAPTER 01: 核心纪要（本场主题、核心结论、关键术语） */}
                <section className="space-y-4">
                  <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[var(--nh-border)] pb-2">
                    <span className="font-mono text-xs text-[var(--nh-signal)]">01</span>
                    <span>核心纪要 · 主题、核心结论与关键术语</span>
                  </h3>
                  <div className="p-4 rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/70 space-y-2.5">
                    {dossier.executiveSummary.map((p, i) => (
                      <p key={i} className="text-sm leading-relaxed text-[var(--nh-ink)]">
                        {p}
                      </p>
                    ))}
                    {dossier.coreTakeaways.length > 0 && (
                      <div className="pt-3 mt-2 border-t border-[var(--nh-border)] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {dossier.coreTakeaways.map((t, i) => (
                          <div key={i} className="text-xs leading-relaxed">
                            <span className="font-mono font-bold text-[var(--nh-signal)] mr-1.5">0{i + 1}.</span>
                            {t}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {modules.includeGlossaryFlashcards && dossier.glossary.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-[var(--nh-border)]">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[var(--nh-surface-muted)]">
                          <tr>
                            <th className="px-3 py-2">关键术语</th>
                            <th className="px-3 py-2">精准译法</th>
                            <th className="px-3 py-2">语境定义</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--nh-border)]">
                          {dossier.glossary.slice(0, 12).map((g, i) => (
                            <tr key={i}>
                              <td className="px-3 py-2 font-semibold">{g.term}</td>
                              <td className="px-3 py-2 font-semibold text-[var(--nh-signal)]">{g.translation}</td>
                              <td className="px-3 py-2 text-[var(--nh-ink-muted)]">{g.definition}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* CHAPTER 02: 知识导图高清矢量图 */}
                {modules.includeMindMapAndHighlights && dossier.mindMap.branches.length > 0 && (
                  <section className="space-y-3">
                    <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[var(--nh-border)] pb-2">
                      <span className="font-mono text-xs text-[var(--nh-signal)]">02</span>
                      <span>知识导图高清矢量图（无损缩放）</span>
                    </h3>
                    <InteractiveMindMapSvg mindMap={dossier.mindMap} />
                  </section>
                )}

                {/* CHAPTER 03: 连续双语对照正稿 */}
                {modules.includeCornellParallel && (
                  <section className="space-y-3">
                    <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[var(--nh-border)] pb-2">
                      <span className="font-mono text-xs text-[var(--nh-signal)]">03</span>
                      <span>
                        连续双语对照正稿（{pdfDualLayout === 'stacked_arabic' ? '阿语优化上下双轨' : '左右精准对齐'}）
                      </span>
                    </h3>

                    {pdfDualLayout === 'stacked_arabic' ? (
                      <div className="divide-y divide-[var(--nh-border)] border border-[var(--nh-border)] rounded-xl px-5 py-2">
                        {displayManuscript.map((row, idx) => {
                          const srcRtl = isRtlCode(row.sourceLanguage) || hasArabicScript(row.sourceText);
                          const tgtRtl = isRtlCode(row.targetLanguage) || hasArabicScript(row.translatedText);
                          return (
                            <div key={row.paragraphId || idx} className="py-4 space-y-1.5">
                              <div className="text-[11px] font-mono tabular-nums text-[var(--nh-ink-subtle)]">
                                {row.timestamp} · {row.speaker}
                              </div>
                              <p
                                dir={srcRtl ? 'rtl' : 'ltr'}
                                className={`text-sm text-[var(--nh-ink-muted)] leading-relaxed ${
                                  srcRtl ? 'font-serif text-base text-right leading-loose' : ''
                                }`}
                              >
                                {row.sourceText}
                              </p>
                              <p
                                dir={tgtRtl ? 'rtl' : 'ltr'}
                                className={`text-[15px] font-medium text-[var(--nh-ink)] leading-relaxed ${
                                  tgtRtl ? 'font-serif text-lg text-right leading-loose' : ''
                                }`}
                              >
                                {row.translatedText}
                                {row.citationIndices && row.citationIndices.length > 0 && (
                                  <sup className="ml-1 text-[11px] text-[var(--nh-signal)] font-semibold">
                                    {row.citationIndices.map((n) => `[${n}]`).join('')}
                                  </sup>
                                )}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-[var(--nh-border)]">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-[var(--nh-surface-muted)]">
                            <tr>
                              <th className="px-4 py-2.5 w-1/2 border-r border-[var(--nh-border)]">原文连续轨</th>
                              <th className="px-4 py-2.5 w-1/2">流畅译文正稿</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--nh-border)]">
                            {displayManuscript.map((row, idx) => {
                              const srcRtl = isRtlCode(row.sourceLanguage) || hasArabicScript(row.sourceText);
                              const tgtRtl = isRtlCode(row.targetLanguage) || hasArabicScript(row.translatedText);
                              return (
                                <tr key={row.paragraphId || idx}>
                                  <td
                                    className="px-4 py-3 align-top border-r border-[var(--nh-border)]"
                                    dir={srcRtl ? 'rtl' : 'ltr'}
                                  >
                                    <div className="text-[10.5px] font-mono tabular-nums text-[var(--nh-ink-subtle)] mb-1" dir="ltr">
                                      {row.timestamp} · {row.speaker}
                                    </div>
                                    <div className={`leading-relaxed text-[var(--nh-ink-muted)] ${srcRtl ? 'font-serif text-sm text-right leading-loose' : ''}`}>
                                      {row.sourceText}
                                    </div>
                                  </td>
                                  <td
                                    className="px-4 py-3 align-top font-medium leading-relaxed text-[var(--nh-ink)]"
                                    dir={tgtRtl ? 'rtl' : 'ltr'}
                                  >
                                    <span className={tgtRtl ? 'font-serif text-sm block text-right leading-loose' : ''}>
                                      {row.translatedText}
                                      {row.citationIndices && row.citationIndices.length > 0 && (
                                        <sup className="ml-1 text-[10px] text-[var(--nh-signal)] font-semibold">
                                          {row.citationIndices.map((n) => `[${n}]`).join('')}
                                        </sup>
                                      )}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {/* CHAPTER 04: AI 查证资料与出处溯源附录 */}
                <section className="space-y-3">
                  <h3 className="text-base font-bold flex items-baseline gap-2 border-b border-[var(--nh-border)] pb-2">
                    <span className="font-mono text-xs text-[var(--nh-signal)]">04</span>
                    <span>AI 查证资料与出处溯源附录 ({displayCitations.length})</span>
                  </h3>
                  {displayCitations.length === 0 ? (
                    <p className="text-xs text-[var(--nh-ink-muted)] py-3">
                      本场暂未触发典籍/论文引用溯源条目。当讲者提及经典书名、人名、历史事件或论文定论时，L3 引擎将自动查证并编入本章附录。
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {displayCitations.map((cit) => {
                        const excerptRtl = hasArabicScript(cit.originalExcerpt);
                        return (
                          <article
                            key={cit.index}
                            className="p-4 rounded-xl border border-[var(--nh-border)] bg-[var(--nh-canvas)] space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2 text-xs">
                              <div className="font-semibold text-[var(--nh-ink)]">
                                <span className="font-mono text-[var(--nh-signal)] mr-1.5">[{cit.index}]</span>
                                <span>{cit.bookTitle}</span>
                                {cit.author && <span className="font-normal text-[var(--nh-ink-muted)]"> · {cit.author}</span>}
                              </div>
                              <span className="font-mono tabular-nums text-[11px] text-[var(--nh-ink-subtle)] shrink-0">
                                {cit.timestamp}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--nh-ink-muted)] flex flex-wrap items-center gap-1.5">
                              <span className="text-[var(--nh-signal)] font-medium">
                                {SOURCE_KIND_LABELS[cit.sourceKind]}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{cit.locationDetail}</span>
                            </div>
                            {cit.originalExcerpt && (
                              <blockquote
                                dir={excerptRtl ? 'rtl' : 'ltr'}
                                className={`rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] px-3 py-2 text-xs leading-relaxed ${
                                  excerptRtl ? 'font-serif text-sm text-right leading-loose' : ''
                                }`}
                              >
                                {cit.originalExcerpt}
                              </blockquote>
                            )}
                            <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                              {cit.bilingualExplanation}
                            </p>
                            {cit.sourceUrl && (
                              <a
                                href={cit.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[var(--nh-signal)] hover:underline"
                              >
                                <span>查证原始链接</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};

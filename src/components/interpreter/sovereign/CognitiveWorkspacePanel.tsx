/**
 * ONE 独一智声 · 右侧可折叠三合一认知面板 (3-in-1 Parallel Cognitive Engine Panel)
 *
 * Houses the 3 real-time background cognitive streams:
 *   1. 实时文档 (`document`): Filler-free live structured H1/H2 notes, definition cards (with Arabic root),
 *      clickable keywords, plus optional Classroom "问本节课" copilot.
 *   2. 知识导图 (`mindmap`): Interactive zoomable Vector SVG Knowledge Graph growing live;
 *      EVERY branch & leaf node is bound to `paragraphId` + `timestampMs` for one-click jump-back!
 *   3. 引用溯源 (`citations`): Silent L3 verification appendix linking Local Digital Library + Web Search
 *      with verbatim excerpts, bilingual notes, and one-click jump-back to the exact dual-track paragraph.
 */
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Cpu,
  ExternalLink,
  FileText,
  Loader2,
  Maximize2,
  MessageSquareText,
  Network,
  Plus,
  RefreshCw,
  SearchCheck,
  Send,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { UliAnalyzeArabicResponse } from '../../../services/uli/client.ts';
import {
  formatMmSs,
  hasArabicScript,
  sovereignInterpreterFetch,
  type CognitiveTab,
  type DynamicKnowledgeMindMap,
  type LiveCognitiveState,
  type SovereignCoreMode,
  type StitchedParagraph,
  type UserGlossaryItem,
  type VerifiedCitationEntry,
} from './types.ts';

interface CognitiveWorkspacePanelProps {
  activeTab: CognitiveTab;
  onChangeTab: (tab: CognitiveTab) => void;
  coreMode: SovereignCoreMode;
  cognitive: LiveCognitiveState;
  compilingCognitive: boolean;
  citations: VerifiedCitationEntry[];
  verifyingCitations: boolean;
  activeCitationId: string | null;
  paragraphs: StitchedParagraph[];
  glossary: UserGlossaryItem[];
  targetLanguage: string;
  onJumpToParagraph: (paragraphId: string) => void;
  onRefreshCognitive: () => void;
  onScanCitationsNow: () => void;
  onAddGlossaryTerm: (source: string, target: string) => void;
  onOpenPdfStudio: () => void;
  inspectedUliAnalysis?: UliAnalyzeArabicResponse | null;
  inspectedSourceText?: string;
  onOpenFullUliStudio?: () => void;
  onClose?: () => void;
}

const LEAF_KIND_STYLES: Record<string, { dot: string; label: string }> = {
  argument: { dot: '#0071E3', label: '论点' },
  term: { dot: '#0F766E', label: '术语' },
  root: { dot: '#4F46E5', label: '词根' },
  citation: { dot: '#B45309', label: '典籍' },
};

const SOURCE_KIND_LABELS: Record<VerifiedCitationEntry['sourceKind'], string> = {
  local_library: '本地数字图书馆',
  web: '权威网络查证',
  classical_knowledge: '经典文献核验',
};

const InteractiveDynamicMindMap: React.FC<{
  mindMap: DynamicKnowledgeMindMap;
  onJumpToParagraph: (paragraphId: string) => void;
}> = ({ mindMap, onJumpToParagraph }) => {
  const [zoom, setZoom] = useState<number>(1);
  const branches = mindMap.branches || [];

  const layoutData = useMemo(() => {
    const svgW = 680;
    const rootX = 16;
    const rootW = 148;
    const rootH = 48;
    const branchX = 204;
    const branchW = 186;
    const branchH = 40;
    const leafX = 434;
    const leafW = 228;
    const leafH = 32;
    const leafGap = 8;
    const branchPad = 18;

    let currentY = 20;
    const placedBranches = branches.map((br) => {
      const leaves = (br.nodes || []).slice(0, 5);
      const blockH = Math.max(branchH, leaves.length * (leafH + leafGap) - leafGap);
      const cy = currentY + blockH / 2;

      const placedLeaves = leaves.map((lf, li) => {
        const totalLeavesH = leaves.length * leafH + Math.max(0, leaves.length - 1) * leafGap;
        const startY = cy - totalLeavesH / 2;
        const ly = startY + li * (leafH + leafGap) + leafH / 2;
        return { leaf: lf, cy: ly };
      });

      currentY += blockH + branchPad;
      return { branch: br, cy, leaves: placedLeaves };
    });

    const svgH = Math.max(240, currentY + 12);
    const rootY = Math.round((svgH - rootH) / 2);

    return {
      svgW,
      svgH,
      rootX,
      rootY,
      rootW,
      rootH,
      branchX,
      branchW,
      branchH,
      leafX,
      leafW,
      leafH,
      placedBranches,
    };
  }, [branches]);

  if (branches.length === 0) {
    return (
      <div className="py-12 px-4 text-center space-y-2">
        <Network className="w-6 h-6 mx-auto text-[var(--nh-ink-subtle)]" />
        <div className="text-xs font-medium text-[var(--nh-ink-muted)]">动态知识导图随说随长</div>
        <p className="text-[11px] text-[var(--nh-ink-subtle)] leading-relaxed">
          当对话或课堂产生完整语义段落后，AI 将自动抽取核心主题、分支论点、术语词根与引用节点，点击任意节点即可一键跳回对应译文。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Zoom & Legend Toolbar */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--nh-ink-subtle)]">
        <div className="flex items-center gap-2.5 flex-wrap">
          {Object.entries(LEAF_KIND_STYLES).map(([k, v]) => (
            <span key={k} className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: v.dot }} />
              <span>{v.label}</span>
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
            aria-label="缩小导图"
            className="p-1 rounded border border-[var(--nh-border)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="px-1.5 py-0.5 rounded border border-[var(--nh-border)] font-mono tabular-nums hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            aria-label="放大导图"
            className="p-1 rounded border border-[var(--nh-border)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Vector Canvas */}
      <div className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-canvas)] overflow-auto max-h-[54vh]">
        <svg
          width={Math.round(layoutData.svgW * zoom)}
          height={Math.round(layoutData.svgH * zoom)}
          viewBox={`0 0 ${layoutData.svgW} ${layoutData.svgH}`}
          className="block"
          role="img"
          aria-label={`动态知识导图：${mindMap.centralTopic}`}
        >
          {/* Curves & Branches */}
          {layoutData.placedBranches.map(({ branch, cy, leaves }) => (
            <g key={branch.id}>
              {/* Root -> Branch curve */}
              <path
                d={`M ${layoutData.rootX + layoutData.rootW} ${layoutData.rootY + layoutData.rootH / 2} C ${
                  layoutData.rootX + layoutData.rootW + 22
                } ${layoutData.rootY + layoutData.rootH / 2}, ${layoutData.branchX - 22} ${cy}, ${layoutData.branchX} ${cy}`}
                fill="none"
                stroke="var(--nh-signal)"
                strokeOpacity="0.5"
                strokeWidth="1.4"
              />

              {/* Clickable Branch Node */}
              <g
                onClick={() => onJumpToParagraph(branch.paragraphId)}
                className="cursor-pointer group"
                role="button"
                tabIndex={0}
              >
                <rect
                  x={layoutData.branchX}
                  y={cy - layoutData.branchH / 2}
                  width={layoutData.branchW}
                  height={layoutData.branchH}
                  rx={8}
                  fill="var(--nh-surface)"
                  stroke="var(--nh-signal)"
                  strokeOpacity="0.65"
                  strokeWidth="1.2"
                />
                <text
                  x={layoutData.branchX + 10}
                  y={cy + 3}
                  fontSize="11.5"
                  fontWeight="600"
                  fill="var(--nh-ink)"
                >
                  {branch.title.length > 12 ? `${branch.title.slice(0, 11)}…` : branch.title}
                </text>
                <text
                  x={layoutData.branchX + layoutData.branchW - 8}
                  y={cy + 3}
                  fontSize="9.5"
                  textAnchor="end"
                  fill="var(--nh-signal)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatMmSs(branch.timestampMs)}
                </text>
              </g>

              {/* Branch -> Leaf curves & Clickable Leaf Nodes */}
              {leaves.map(({ leaf, cy: ly }) => {
                const style = LEAF_KIND_STYLES[leaf.kind] || LEAF_KIND_STYLES.argument;
                return (
                  <g key={leaf.id}>
                    <path
                      d={`M ${layoutData.branchX + layoutData.branchW} ${cy} C ${
                        layoutData.branchX + layoutData.branchW + 20
                      } ${cy}, ${layoutData.leafX - 20} ${ly}, ${layoutData.leafX} ${ly}`}
                      fill="none"
                      stroke="var(--nh-border-strong)"
                      strokeWidth="1.1"
                    />
                    <g
                      onClick={() => onJumpToParagraph(leaf.paragraphId)}
                      className="cursor-pointer"
                      role="button"
                      tabIndex={0}
                    >
                      <title>{`${leaf.label}${leaf.detail ? ` — ${leaf.detail}` : ''} · 点击回溯 ${formatMmSs(leaf.timestampMs)}`}</title>
                      <rect
                        x={layoutData.leafX}
                        y={ly - layoutData.leafH / 2}
                        width={layoutData.leafW}
                        height={layoutData.leafH}
                        rx={7}
                        fill="var(--nh-surface)"
                        stroke="var(--nh-border-strong)"
                        strokeWidth="1"
                      />
                      <circle cx={layoutData.leafX + 12} cy={ly} r={3.2} fill={style.dot} />
                      <text
                        x={layoutData.leafX + 22}
                        y={ly + 3.5}
                        fontSize="10.5"
                        fill="var(--nh-ink)"
                      >
                        {leaf.label.length > 16 ? `${leaf.label.slice(0, 15)}…` : leaf.label}
                      </text>
                      <text
                        x={layoutData.leafX + layoutData.leafW - 8}
                        y={ly + 3.5}
                        fontSize="9"
                        textAnchor="end"
                        fill="var(--nh-ink-subtle)"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatMmSs(leaf.timestampMs)}
                      </text>
                    </g>
                  </g>
                );
              })}
            </g>
          ))}

          {/* Central Topic Root Node */}
          <rect
            x={layoutData.rootX}
            y={layoutData.rootY}
            width={layoutData.rootW}
            height={layoutData.rootH}
            rx={10}
            fill="var(--nh-ink)"
          />
          <text
            x={layoutData.rootX + layoutData.rootW / 2}
            y={layoutData.rootY + layoutData.rootH / 2 + 4}
            fontSize="12"
            fontWeight="700"
            textAnchor="middle"
            fill="var(--nh-surface)"
          >
            {mindMap.centralTopic.length > 10 ? `${mindMap.centralTopic.slice(0, 9)}…` : mindMap.centralTopic}
          </text>
        </svg>
      </div>

      <p className="text-[11px] text-[var(--nh-ink-subtle)]">
        点击任意分支或叶子节点，左侧双轨正稿将自动滚动并高亮定位到对应时间戳段落。
      </p>
    </div>
  );
};

export const CognitiveWorkspacePanel: React.FC<CognitiveWorkspacePanelProps> = ({
  activeTab,
  onChangeTab,
  coreMode,
  cognitive,
  compilingCognitive,
  citations,
  verifyingCitations,
  activeCitationId,
  paragraphs,
  glossary,
  targetLanguage,
  onJumpToParagraph,
  onRefreshCognitive,
  onScanCitationsNow,
  onAddGlossaryTerm,
  onOpenPdfStudio,
  inspectedUliAnalysis,
  inspectedSourceText,
  onOpenFullUliStudio,
  onClose,
}) => {
  // Optional Classroom/Meeting "Ask This Session" Copilot
  const [questionDraft, setQuestionDraft] = useState('');
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [termSrc, setTermSrc] = useState('');
  const [termTgt, setTermTgt] = useState('');
  const [showGlossaryAdd, setShowGlossaryAdd] = useState(false);

  const handleAskSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionDraft.trim();
    if (!q || asking || paragraphs.length === 0) return;
    setAsking(true);
    try {
      const res = await sovereignInterpreterFetch<{ ok: boolean; answer: string }>(
        '/api/interpreter/sovereign/ask',
        {
          method: 'POST',
          body: JSON.stringify({
            question: q,
            targetLanguage,
            topicHint: cognitive.topicTitle,
            segments: paragraphs.slice(-30).map((p) => ({
              speakerLabel: p.speakerLabel,
              sourceText: p.sourceText,
              translatedText: p.translatedText,
              startMs: p.startMs,
            })),
          }),
        },
      );
      setQaHistory((prev) => [...prev, { q, a: res.answer || '暂未在当前上下文中检索到相关论述。' }]);
      setQuestionDraft('');
    } catch (err: any) {
      setQaHistory((prev) => [...prev, { q, a: String(err?.message || '追问暂时失败，请稍后重试。') }]);
    } finally {
      setAsking(false);
    }
  };

  const handleAddTerm = (e: React.FormEvent) => {
    e.preventDefault();
    const s = termSrc.trim();
    const t = termTgt.trim();
    if (!s || !t) return;
    onAddGlossaryTerm(s, t);
    setTermSrc('');
    setTermTgt('');
    setShowGlossaryAdd(false);
  };

  return (
    <aside
      aria-label="后台三路并行认知面板"
      className="w-full lg:w-[390px] xl:w-[430px] h-full border-t lg:border-t-0 lg:border-l border-[var(--nh-border)] bg-[var(--nh-surface)] flex flex-col shrink-0 overflow-hidden"
    >
      {/* Top Segmented Tab Switcher */}
      <div className="px-3 py-2.5 border-b border-[var(--nh-border)] flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] flex-1 min-w-0 overflow-x-auto">
          {(
            [
              { id: 'uli' as CognitiveTab, label: '语义·词根', icon: Cpu, count: inspectedUliAnalysis?.usir.arabicMorphology.length ?? 0 },
              { id: 'document' as CognitiveTab, label: '笔记', icon: FileText, count: cognitive.sections.length },
              { id: 'mindmap' as CognitiveTab, label: '导图', icon: Network, count: cognitive.mindMap.branches.length },
              { id: 'citations' as CognitiveTab, label: '溯源', icon: BookOpenCheck, count: citations.length },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`flex-1 min-h-[30px] px-1.5 py-1 rounded-md text-[11.5px] font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)] font-semibold shadow-xs'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--nh-signal)]' : ''}`} />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="font-mono tabular-nums text-[10px] text-[var(--nh-signal)]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={activeTab === 'citations' ? onScanCitationsNow : onRefreshCognitive}
          disabled={compilingCognitive || verifyingCitations || paragraphs.length === 0}
          title={activeTab === 'citations' ? '立即查证最新段落引用' : '立即同步文档与导图'}
          aria-label={activeTab === 'citations' ? '立即查证最新段落引用' : '立即同步文档与导图'}
          className="min-h-[30px] min-w-[30px] rounded-lg border border-[var(--nh-border)] hover:bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] inline-flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${compilingCognitive || verifyingCitations ? 'animate-spin text-[var(--nh-signal)]' : ''}`} />
        </button>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="收起侧栏"
            title="收起侧栏"
            className="min-h-[30px] min-w-[30px] rounded-lg hover:bg-[var(--nh-surface-muted)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Main Scrollable Cognitive Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-5 select-text">
        {activeTab === 'uli' && (
          <div className="space-y-4">
            {!inspectedUliAnalysis ? (
              <div className="py-10 px-3 text-center space-y-2.5">
                <Cpu className="w-6 h-6 mx-auto text-[var(--nh-signal)]" />
                <div className="text-xs font-semibold text-[var(--nh-ink)]">ONE-ULI 实时语义与阿语词根解剖</div>
                <p className="text-[11.5px] text-[var(--nh-ink-subtle)] leading-relaxed">
                  开始同传或输入句子后，点击任意译文卡片的「语义解剖」，这里将即时呈现方言判别、MSA 标准阿语对照、否定/歧义 USIR 校验与三辅音词根。
                </p>
                {onOpenFullUliStudio && (
                  <button
                    type="button"
                    onClick={onOpenFullUliStudio}
                    className="mt-1 px-3.5 py-1.5 rounded-full border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] text-xs font-medium cursor-pointer hover:opacity-90"
                  >
                    进入完整语言实验室 →
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Source & USIR Polarity Summary */}
                <section className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[var(--ink-primary)]">USIR 跨语言语义快照</span>
                    <span className="px-2 py-0.5 rounded-[5px] text-[10px] font-medium bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/28">
                      {inspectedUliAnalysis.usir.detectedDialect} · {Math.round(inspectedUliAnalysis.usir.dialectConfidence * 100)}%
                    </span>
                  </div>
                  <p
                    dir={hasArabicScript(inspectedSourceText || inspectedUliAnalysis.usir.sourceText) ? 'rtl' : 'ltr'}
                    className="text-sm text-[var(--ink-primary)] leading-relaxed atelier-arabic"
                  >
                    {inspectedSourceText || inspectedUliAnalysis.usir.sourceText}
                  </p>
                  {inspectedUliAnalysis.msaContrastive.changed && (
                    <div className="pt-2 border-t border-[var(--hairline)] space-y-0.5">
                      <div className="text-[10px] font-semibold text-[var(--accent-brass)]">标准阿语对照 (MSA)</div>
                      <p dir="rtl" className="text-sm text-[var(--ink-primary)] atelier-arabic text-right">
                        {inspectedUliAnalysis.msaContrastive.msaNormalizedText}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <span className="px-2 py-0.5 rounded-[5px] text-[10px] bg-[var(--bg-elevated)] border border-[var(--hairline-strong)] text-[var(--ink-stone)]">
                      {inspectedUliAnalysis.usir.negation.isDoubleNegation
                        ? '双重否定 → 肯定极性'
                        : inspectedUliAnalysis.usir.negation.effectivePolarity === 'negative'
                          ? `否定 (${inspectedUliAnalysis.usir.negation.markers.join(', ')})`
                          : '肯定极性'}
                    </span>
                    {inspectedUliAnalysis.usir.conditional.isConditional && (
                      <span className="px-2 py-0.5 rounded-[5px] text-[10px] bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] border border-[var(--accent-brass)]/28">
                        条件从句
                      </span>
                    )}
                  </div>
                </section>

                {/* Uncertainty / Homograph Alerts */}
                {inspectedUliAnalysis.usir.uncertaintyMarkers.length > 0 && (
                  <section className="rounded-[10px] border border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion-soft)] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold text-[var(--accent-vermilion)] inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      不确定性与多义词提醒
                    </div>
                    {inspectedUliAnalysis.usir.uncertaintyMarkers.map((u, idx) => (
                      <div key={idx} className="text-[11px] text-[var(--ink-stone)] space-y-1">
                        <div className="font-medium text-[var(--ink-primary)]">「{u.span}」</div>
                        {u.candidates && u.candidates.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {u.candidates.map((c) => (
                              <span key={c} className="px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--accent-vermilion)]/25 text-[10px] text-[var(--ink-primary)]">
                                {c}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </section>
                )}

                {/* Arabic Root & Wazn Morphology Cards */}
                {inspectedUliAnalysis.usir.arabicMorphology.length > 0 && (
                  <section className="space-y-2">
                    <div className="text-[11px] font-semibold text-[var(--nh-ink-muted)]">
                      阿拉伯语词根、词型 (Wazn) 与方言 G2P
                    </div>
                    <div className="space-y-1.5">
                      {inspectedUliAnalysis.usir.arabicMorphology.map((m, idx) => (
                        <div
                          key={`${m.surface}_${idx}`}
                          className="rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/50 px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span dir="rtl" className="font-[Amiri,Noto_Naskh_Arabic,serif] text-base font-semibold text-[var(--nh-ink)]">
                                {m.diacritizedHint || m.surface}
                              </span>
                              <span className="text-[10px] font-mono text-[var(--nh-ink-subtle)]">{m.g2pPhonetic}</span>
                            </div>
                            <div className="text-[10.5px] text-[var(--nh-ink-muted)] truncate">
                              词根 <b className="text-[var(--nh-ink)]">{m.root || '—'}</b>
                              {m.patternWazn ? ` · ${m.patternWazn}` : ''}
                              {m.msaEquivalent ? ` · MSA: ${m.msaEquivalent}` : ''}
                            </div>
                          </div>
                          {m.msaEquivalent && (
                            <button
                              type="button"
                              onClick={() => onAddGlossaryTerm(m.surface, m.msaEquivalent!)}
                              className="px-2 py-0.5 rounded text-[10px] border border-[var(--nh-border)] hover:border-[var(--nh-signal-border)] text-[var(--nh-signal)] shrink-0 cursor-pointer"
                            >
                              +术语
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {onOpenFullUliStudio && (
                  <button
                    type="button"
                    onClick={onOpenFullUliStudio}
                    className="w-full py-2 rounded-xl border border-[var(--nh-border)] hover:border-[var(--nh-signal-border)] text-xs font-medium text-[var(--nh-signal)] bg-[var(--nh-surface-muted)]/50 cursor-pointer transition-colors"
                  >
                    打开完整 ONE-ULI 实验室（黑板接地 / 知识库 / 路由监控）→
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {activeTab === 'document' && (
          <>
            {/* Live Executive Summary */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--nh-ink)] truncate">
                  {cognitive.topicTitle || '实时结构化笔记'}
                </h3>
                <span className="text-[10.5px] text-[var(--nh-ink-subtle)] shrink-0">
                  {compilingCognitive ? '去口水话成稿中…' : '自动过滤赘词'}
                </span>
              </div>
              {cognitive.rollingSummary ? (
                <p className="text-xs leading-relaxed text-[var(--nh-ink-muted)] bg-[var(--nh-surface-muted)]/75 rounded-lg p-3 border border-[var(--nh-border)]">
                  {cognitive.rollingSummary}
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-[var(--nh-ink-subtle)]">
                  随着讲话推进，后台自动剔除“那个、也就是说、嗯啊”等口水话，实时提炼一级/二级标题、论点、定义卡与关键词。
                </p>
              )}
            </section>

            {/* Structured H1 / H2 Live Sections */}
            {cognitive.sections.length > 0 && (
              <section className="space-y-3">
                <div className="text-[11px] font-semibold tracking-wider text-[var(--nh-ink-subtle)]">
                  结构化章节提炼
                </div>
                <div className="space-y-3">
                  {cognitive.sections.map((sec) => (
                    <article
                      key={sec.id}
                      className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-canvas)]/70 p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4
                          className={`font-semibold text-[var(--nh-ink)] leading-snug ${
                            sec.level === 1 ? 'text-[13px]' : 'text-[12.5px]'
                          }`}
                        >
                          {sec.heading}
                        </h4>
                        <button
                          type="button"
                          onClick={() => onJumpToParagraph(sec.paragraphId)}
                          className="font-mono tabular-nums text-[10.5px] text-[var(--nh-signal)] hover:underline shrink-0 cursor-pointer"
                          title="跳回双轨正稿对应段落"
                        >
                          {formatMmSs(sec.timestampMs)} ↗
                        </button>
                      </div>
                      {sec.summary && (
                        <p className="text-xs leading-relaxed text-[var(--nh-ink-muted)]">
                          {sec.summary}
                        </p>
                      )}
                      {sec.keyPoints.length > 0 && (
                        <ul className="space-y-1 pt-1 text-xs text-[var(--nh-ink)]">
                          {sec.keyPoints.map((pt, idx) => (
                            <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                              <span className="text-[var(--nh-signal)] mt-0.5 shrink-0">•</span>
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Definition & Root Cards */}
            {cognitive.definitions.length > 0 && (
              <section className="space-y-2.5">
                <div className="text-[11px] font-semibold tracking-wider text-[var(--nh-ink-subtle)]">
                  定义卡片与术语词根
                </div>
                <div className="space-y-2">
                  {cognitive.definitions.map((def) => (
                    <div
                      key={def.id}
                      className="rounded-xl border border-[var(--nh-border)] bg-[var(--nh-canvas)]/60 p-3 space-y-1"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="text-xs font-semibold text-[var(--nh-ink)]">
                          <span>{def.term}</span>
                          {def.translation && (
                            <span className="text-[var(--nh-signal)] ml-1.5 font-medium">
                              {def.translation}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onJumpToParagraph(def.paragraphId)}
                          className="font-mono tabular-nums text-[10px] text-[var(--nh-ink-subtle)] hover:text-[var(--nh-signal)] cursor-pointer shrink-0"
                        >
                          {formatMmSs(def.timestampMs)}
                        </button>
                      </div>
                      {def.rootOrEtymology && (
                        <div className="text-[11px] text-[var(--nh-ink-subtle)] font-mono">
                          词根 / 溯源：{def.rootOrEtymology}
                        </div>
                      )}
                      <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                        {def.explanation}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Keywords (Clean unboxed clickable text tokens with dot separators) */}
            {cognitive.keywords.length > 0 && (
              <section className="space-y-1.5">
                <div className="text-[11px] font-semibold tracking-wider text-[var(--nh-ink-subtle)]">
                  本场关键词（点击回溯）
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  {cognitive.keywords.map((kw, i) => (
                    <React.Fragment key={`${kw.word}-${i}`}>
                      {i > 0 && <span aria-hidden="true" className="text-[var(--nh-border-strong)]">·</span>}
                      <button
                        type="button"
                        onClick={() => onJumpToParagraph(kw.paragraphId)}
                        className="text-[var(--nh-ink)] hover:text-[var(--nh-signal)] underline decoration-[var(--nh-border-strong)] underline-offset-4 hover:decoration-[var(--nh-signal)] transition-colors cursor-pointer"
                      >
                        {kw.word}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              </section>
            )}

            {/* Custom Domain Glossary Memory */}
            <section className="pt-3 border-t border-[var(--nh-border)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--nh-ink-subtle)]">
                  专属术语表 ({glossary.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowGlossaryAdd((v) => !v)}
                  className="text-[11px] font-medium text-[var(--nh-signal)] inline-flex items-center gap-0.5 hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> 添加术语
                </button>
              </div>
              {showGlossaryAdd && (
                <form onSubmit={handleAddTerm} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={termSrc}
                    onChange={(e) => setTermSrc(e.target.value)}
                    placeholder="原词"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-canvas)] outline-none focus:border-[var(--nh-signal)]"
                  />
                  <input
                    type="text"
                    value={termTgt}
                    onChange={(e) => setTermTgt(e.target.value)}
                    placeholder="固定译法"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-canvas)] outline-none focus:border-[var(--nh-signal)]"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-[7px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] text-xs font-semibold cursor-pointer shrink-0"
                  >
                    保存
                  </button>
                </form>
              )}
              {glossary.length > 0 && (
                <div className="text-xs text-[var(--nh-ink-muted)] space-y-1 max-h-28 overflow-y-auto">
                  {glossary.slice(0, 12).map((g, idx) => (
                    <div key={`${g.source}-${idx}`} className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="truncate text-[var(--nh-ink)]">{g.source}</span>
                      <span className="truncate text-[var(--nh-signal)] font-medium">{g.target}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Classroom / Meeting Instant Context Q&A */}
            {coreMode === 'classroom' && (
              <section className="pt-3 border-t border-[var(--nh-border)] space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--nh-ink-subtle)]">
                  <MessageSquareText className="w-3.5 h-3.5 text-[var(--nh-signal)]" />
                  <span>追问本场内容（不打断实时翻译）</span>
                </div>
                {qaHistory.length > 0 && (
                  <div className="space-y-2">
                    {qaHistory.slice(-4).map((item, idx) => (
                      <div key={idx} className="rounded-lg border border-[var(--nh-border)] bg-[var(--nh-canvas)] p-2.5 space-y-1 text-xs">
                        <div className="font-semibold text-[var(--nh-ink)]">问：{item.q}</div>
                        <div className="text-[var(--nh-ink-muted)] leading-relaxed">{item.a}</div>
                      </div>
                    ))}
                  </div>
                )}
                <form onSubmit={handleAskSession} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={questionDraft}
                    onChange={(e) => setQuestionDraft(e.target.value)}
                    placeholder="例如：刚才老师提到的核心概念是什么？"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-canvas)] text-[var(--nh-ink)] focus:border-[var(--nh-signal)] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={asking || !questionDraft.trim() || paragraphs.length === 0}
                    className="h-8 px-3 rounded-[7px] bg-[var(--accent-brass)] text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {asking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3 h-3" />}
                  </button>
                </form>
              </section>
            )}
          </>
        )}

        {activeTab === 'mindmap' && (
          <InteractiveDynamicMindMap
            mindMap={cognitive.mindMap}
            onJumpToParagraph={onJumpToParagraph}
          />
        )}

        {activeTab === 'citations' && (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--nh-ink)]">
                参考溯源附录 ({citations.length})
              </span>
              <button
                type="button"
                onClick={onScanCitationsNow}
                disabled={verifyingCitations || paragraphs.length === 0}
                className="text-[11px] font-medium text-[var(--nh-signal)] hover:underline inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                {verifyingCitations ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <SearchCheck className="w-3.5 h-3.5" />
                )}
                <span>{verifyingCitations ? '后台查证中…' : '查证最新段落'}</span>
              </button>
            </div>

            {citations.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <BookOpenCheck className="w-6 h-6 mx-auto text-[var(--nh-ink-subtle)]" />
                <div className="text-xs font-medium text-[var(--nh-ink-muted)]">
                  自动引用溯源与资料查证待命中
                </div>
                <p className="text-[11px] text-[var(--nh-ink-subtle)] leading-relaxed">
                  当讲者提及经典书名、人名、诗词章句、历史事件、学术论文或定理时，L3 引擎将静默并发检索本地数字图书馆与权威网络，在译文右上角自动挂载角标并生成完整溯源卡片。
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {citations.map((cit, idx) => {
                  const num = cit.index ?? idx + 1;
                  const isFocused = activeCitationId === cit.id;
                  const excerptRtl = hasArabicScript(cit.originalExcerpt);

                  return (
                    <article
                      key={cit.id}
                      className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                        isFocused
                          ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)]'
                          : 'border-[var(--nh-border)] bg-[var(--nh-canvas)]/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--nh-ink)] leading-snug">
                            <span className="font-mono text-[var(--nh-signal)] mr-1.5">[{num}]</span>
                            <span>{cit.bookTitle}</span>
                            {cit.author && (
                              <span className="font-normal text-[var(--nh-ink-muted)]"> · {cit.author}</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--nh-ink-subtle)] mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-[var(--nh-signal)] font-medium">
                              {SOURCE_KIND_LABELS[cit.sourceKind]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{cit.locationDetail}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onJumpToParagraph(cit.paragraphId)}
                          className="font-mono tabular-nums text-[10.5px] text-[var(--nh-signal)] hover:underline shrink-0 cursor-pointer"
                          title="跳转回译文对应句子"
                        >
                          {formatMmSs(cit.timestampMs)} ↗
                        </button>
                      </div>

                      {cit.originalExcerpt && (
                        <blockquote
                          dir={excerptRtl ? 'rtl' : 'ltr'}
                          className={`rounded-lg bg-[var(--nh-surface)] border border-[var(--nh-border)] px-3 py-2 text-xs text-[var(--nh-ink)] leading-relaxed ${
                            excerptRtl ? 'font-serif text-sm text-right leading-loose' : ''
                          }`}
                        >
                          {cit.originalExcerpt}
                        </blockquote>
                      )}

                      {cit.bilingualExplanation && (
                        <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                          {cit.bilingualExplanation}
                        </p>
                      )}

                      <div className="flex items-center justify-between pt-1 text-[11px]">
                        <span className="text-[var(--nh-ink-subtle)] truncate max-w-[65%]">
                          捕捉词：{cit.matchedPhrase}
                        </span>
                        {cit.sourceUrl && (
                          <a
                            href={cit.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--nh-signal)] hover:underline shrink-0"
                          >
                            <span>查看来源</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Publication PDF Quick Action Rail */}
      <div className="px-4 py-2.5 border-t border-[var(--nh-border)] bg-[var(--nh-surface-muted)]/60 flex items-center justify-between gap-2 shrink-0">
        <div className="text-[11px] text-[var(--nh-ink-muted)] truncate tabular-nums">
          四章出版级排版 · {paragraphs.length} 段 · {citations.length} 条溯源
        </div>
        <button
          type="button"
          onClick={onOpenPdfStudio}
          disabled={paragraphs.length === 0}
          className="px-3 py-1.5 rounded-[7px] bg-[var(--accent-brass)] hover:opacity-90 text-[var(--i2-on-brand)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 transition-opacity cursor-pointer shrink-0"
        >
          <Maximize2 className="w-3 h-3" />
          <span>出版级 PDF</span>
        </button>
      </div>
    </aside>
  );
};

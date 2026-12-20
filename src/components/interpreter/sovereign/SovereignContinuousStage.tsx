import React, { useMemo, useState } from 'react';
import { ArrowUpRight, BookOpen, FileText, Maximize2, Minimize2, Volume2 } from 'lucide-react';
import type { LiveKnowledgeRelation, LiveOutlinePoint, LiveStructuredNotes, SovereignCaptionItem, SovereignLiveReference } from './types.ts';
import { findLangLabel, formatMmSs, isRtlCode } from './types.ts';
import { stitchSemanticParagraphs, type SemanticParagraph, type SemanticTextRun } from './semanticStitch.ts';
import { SovereignLinguaOverview } from './SovereignLinguaOverview.tsx';

export type SovereignDisplayMode = 'compare' | 'immersive';

interface ContinuousBilingualStageProps {
  segments: SovereignCaptionItem[];
  livePartial: SovereignCaptionItem | null;
  sourceLanguage: string;
  targetLanguage: string;
  isRecording: boolean;
  isPaused: boolean;
  elapsedSec: number;
  audioLevel: number;
  statusMessage: string;
  outlinePoints: LiveOutlinePoint[];
  knowledgeRelations: LiveKnowledgeRelation[];
  structuredNotes: LiveStructuredNotes | null;
  rollingSummary: string;
  evolvingOutline: boolean;
  references: SovereignLiveReference[];
  referenceScanStatus: 'idle' | 'scanning' | 'ready' | 'error';
  onOpenDossier: () => void;
  onBookmarkSegment: (segmentId: string, kind: 'highlight' | 'question' | 'action') => void;
  onSpeakSegment: (segment: SovereignCaptionItem) => void;
  onRefreshOutline: () => void;
}

const TRACK_SURFACE = 'min-h-0 min-w-0 flex flex-col overflow-hidden border border-white/[0.075] bg-[#080B11]/90';
const MICRO_LABEL = 'font-mono text-[9px] uppercase tracking-[0.18em] text-white/35';

function joinNeedsSpace(left: string, right: string): boolean {
  const a = left.slice(-1);
  const b = right.slice(0, 1);
  if (!a || !b || /\s/u.test(a) || /^[,.;:!?，。！？；：、؟؛…)}\]]/u.test(b)) return false;
  const cjk = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u;
  return !(cjk.test(a) && cjk.test(b));
}
function renderTextRuns(runs: SemanticTextRun[], track: 'source' | 'translation'): React.ReactNode {
  let previous = '';
  return runs.map((run, index) => {
    const text = track === 'source' ? run.text : String(run.segment.translatedText || '');
    const stable = track === 'translation' ? String(run.stableText || '') : '';
    const draft = track === 'translation' ? String(run.draftText || '') : '';
    const separator = index > 0 && joinNeedsSpace(previous, text) ? ' ' : '';
    previous = text;
    return (
      <React.Fragment key={run.id}>
        {separator}
        {run.partial && stable && track === 'translation' ? (
          <>
            <span className="text-white/90">{stable}</span>
            <span className="text-white/35 transition-colors duration-300">{draft || text.slice(stable.length)}</span>
          </>
        ) : (
          <span className={run.partial ? 'text-white/38 transition-colors duration-300' : 'text-white/90'}>
            {text}
          </span>
        )}
      </React.Fragment>
    );
  });
}

function ParagraphTrack({
  paragraphs,
  track,
  language,
  referencesBySegment,
  onBookmarkSegment,
  onSpeakSegment,
  onOpenReferences,
}: {
  paragraphs: SemanticParagraph[];
  track: 'source' | 'translation';
  language: string;
  referencesBySegment: Map<string, SovereignLiveReference[]>;
  onBookmarkSegment: ContinuousBilingualStageProps['onBookmarkSegment'];
  onSpeakSegment: ContinuousBilingualStageProps['onSpeakSegment'];
  onOpenReferences: () => void;
}) {
  const rtl = isRtlCode(language);
  return (
    <section className={TRACK_SURFACE} aria-label={track === 'source' ? '连续原文轨道' : '连续译文轨道'}>
      <header className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3 sm:px-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-[10px] tracking-[0.18em] text-[#FF6038]">{track === 'source' ? '01' : '02'}</span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-[0.14em] text-white/80 uppercase">
              {track === 'source' ? 'Original stream' : 'Interpretation stream'}
            </div>
            <div className="text-[10px] text-white/35">{track === 'source' ? '原始语流 · 保留语境' : '连续译文 · 原地定稿'}</div>
          </div>
        </div>
        <span className="font-mono text-[10px] text-white/40 shrink-0">{findLangLabel(language)}</span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
        {paragraphs.length === 0 ? (
          <div className="flex h-full min-h-44 items-center justify-center">
            <div className="max-w-xs text-center">
              <div className={MICRO_LABEL}>{track === 'source' ? 'SOURCE BUFFER / READY' : 'TARGET BUFFER / READY'}</div>
              <p className="mt-3 text-sm leading-7 text-white/35">
                {track === 'source' ? '开始拾音后，原始语流会在这里连续展开。' : '译文将在同一段落中逐步稳定，不再生成碎片气泡。'}
              </p>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl">
            {paragraphs.map((paragraph) => {
              const runs = track === 'source' ? paragraph.sourceRuns : paragraph.translationRuns;
              const anchorSegment = paragraph.sourceRuns[0]?.segment;
              const actionSegment = paragraph.sourceRuns[paragraph.sourceRuns.length - 1]?.segment;
              const markers = paragraph.segmentIds.flatMap((id) => referencesBySegment.get(id) || []);
              const marked = Array.from(new Map(markers.map((ref) => [ref.id, ref])).values());
              return (
                <article
                  key={paragraph.id}
                  data-segment-anchor={paragraph.id}
                  data-segment-ids={paragraph.segmentIds.join('|')}
                  data-track={track}
                  className="group relative border-b border-white/[0.055] py-5 first:pt-1 last:border-b-0"
                >
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof document === 'undefined') return;
                        document.querySelectorAll('[data-segment-anchor]').forEach((node) => {
                          if (node.getAttribute('data-segment-anchor') === paragraph.id) {
                            node.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }
                        });
                      }}
                      className="flex min-w-0 items-center gap-2 font-mono text-[9px] tracking-[0.12em] text-white/30 hover:text-[#FF704D] transition-colors"
                      title="定位到本段原始转录"
                    >
                      <span>{formatMmSs(paragraph.startMs)}</span>
                      <span className="text-white/15">/</span>
                      <span className="truncate">{paragraph.speakerLabel || anchorSegment?.speakerLabel || '发言人'}</span>
                      {paragraph.isLive && <span className="text-[#FF704D]">LIVE</span>}
                      {marked.length > 0 && <sup className="text-[#FF704D]">{marked.map((_, i) => i + 1).join(',')}</sup>}
                    </button>
                    {!paragraph.isLive && actionSegment && (
                      <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => onBookmarkSegment(actionSegment.id, 'highlight')}
                          title="标记为重点"
                          aria-label="标记为重点"
                          className="rounded-sm p-1 text-white/35 hover:text-[#FF704D]"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpeakSegment(actionSegment)}
                          title="播报本段译文"
                          aria-label="播报本段译文"
                          className="rounded-sm p-1 text-white/35 hover:text-white/90"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p
                    dir={rtl ? 'rtl' : 'ltr'}
                    lang={language}
                    className={track === 'source'
                      ? 'whitespace-pre-wrap break-words text-[17px] leading-[1.95] text-white/72 sm:text-[19px]'
                      : 'whitespace-pre-wrap break-words text-[21px] font-medium leading-[1.82] tracking-[0.005em] text-white/95 sm:text-[25px]'}
                    style={{ textAlign: rtl ? 'right' : 'left' }}
                  >
                    {renderTextRuns(runs, track)}
                    {track === 'translation' && marked.map((ref) => (
                      <button
                        key={ref.id}
                        type="button"
                        onClick={onOpenReferences}
                        className="ml-0.5 inline-block align-super text-[10px] font-semibold text-[#FF704D] hover:text-white"
                        title={`查看来源：${ref.title}`}
                        aria-label={`查看来源：${ref.title}`}
                      >
                        {ref.status === 'matched' ? '†' : '‡'}
                      </button>
                    ))}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function PipelineRail({
  isRecording,
  isPaused,
  audioLevel,
  elapsedSec,
  evolvingOutline,
  outlinePoints,
  referenceScanStatus,
  references,
  segmentCount,
  onOpenDossier,
  onRefreshOutline,
  immersive,
}: {
  isRecording: boolean;
  isPaused: boolean;
  audioLevel: number;
  elapsedSec: number;
  evolvingOutline: boolean;
  outlinePoints: LiveOutlinePoint[];
  referenceScanStatus: ContinuousBilingualStageProps['referenceScanStatus'];
  references: SovereignLiveReference[];
  segmentCount: number;
  onOpenDossier: () => void;
  onRefreshOutline: () => void;
  immersive: boolean;
}) {
  const l1 = isRecording ? (isPaused ? 'PAUSED' : 'LIVE') : segmentCount > 0 ? 'CAPTURED' : 'STANDBY';
  const l2 = evolvingOutline ? 'COMPILING' : outlinePoints.length > 0 ? 'EVOLVING' : 'ARMED';
  const l3 = referenceScanStatus === 'scanning' ? 'RETRIEVING' : referenceScanStatus === 'error' ? 'DEGRADED' : references.length > 0 ? 'SOURCES' : 'WATCHING';
  const l4 = segmentCount > 0 ? 'READY' : 'STANDBY';

  return (
    <div className={immersive ? 'shrink-0 border-t border-white/[0.06] bg-[#05070B]/95 px-4 py-2.5' : 'shrink-0 border-t border-white/[0.07] bg-[#06080D] px-4 py-3'}>
      {!immersive && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <div className={MICRO_LABEL}>ONE / PARALLEL COGNITION FABRIC</div>
          <button
            type="button"
            onClick={onOpenDossier}
            disabled={segmentCount === 0}
            className="inline-flex items-center gap-1.5 text-[10px] text-white/45 hover:text-[#FF704D] disabled:opacity-30"
          >
            <FileText className="h-3 w-3" />
            出版编译
          </button>
        </div>
      )}
      <div className="relative grid grid-cols-4 gap-2">
        <div className="absolute left-[12.5%] right-[12.5%] top-[5px] h-px bg-white/[0.09]" aria-hidden="true" />
        {[
          { id: 'L1', name: 'ACOUSTIC / SEMANTIC', state: l1, detail: isRecording && !isPaused ? `${Math.round(audioLevel * 100)}% · ${formatMmSs(elapsedSec * 1000)}` : '声学与语义缝合' },
          { id: 'L2', name: 'DOCUMENT / GRAPH', state: l2, detail: evolvingOutline ? '结构化笔记写入中' : `${outlinePoints.length} 个知识节点` },
          { id: 'L3', name: 'REFERENCE TRACE', state: l3, detail: `${references.length} 条来源线索` },
          { id: 'L4', name: 'BILINGUAL PRESS', state: l4, detail: 'RTL / LTR 出版排版' },
        ].map((item, index) => (
          <div key={item.id} className="relative min-w-0">
            <div className="relative z-[1] mb-1.5 flex items-center gap-1.5">
              <span className={`h-[9px] w-[9px] rounded-full border ${item.state === 'LIVE' || item.state === 'COMPILING' || item.state === 'RETRIEVING' ? 'border-[#FF704D] bg-[#FF704D] shadow-[0_0_12px_rgba(255,96,56,.35)]' : 'border-white/25 bg-[#10141D]'}`} />
              <span className="font-mono text-[9px] text-white/50">{item.id}</span>
              <span className="hidden sm:inline font-mono text-[8px] text-white/25">{item.name}</span>
            </div>
            <div className="truncate text-[9px] font-medium tracking-[0.08em] text-white/70">{item.state}</div>
            {!immersive && <div className="mt-0.5 truncate text-[9px] text-white/30">{item.detail}</div>}
          </div>
        ))}
      </div>
      {immersive && (
        <div className="mt-2 flex items-center justify-between gap-3 font-mono text-[8px] tracking-[0.1em] text-white/25">
          <span>ONE / L1→L2→L3→L4 / {l1} · {l2} · {l3} · {l4}</span>
          <span>{formatMmSs(elapsedSec * 1000)}</span>
        </div>
      )}
      <div className="mt-2 h-px overflow-hidden bg-white/[0.06]">
        <div
          className="h-full origin-left bg-gradient-to-r from-[#FF704D]/20 via-[#FF704D] to-white/70 transition-transform duration-100"
          style={{ transform: `scaleX(${isRecording && !isPaused ? Math.max(0.035, Math.min(1, audioLevel * 1.9)) : 0.025})` }}
        />
      </div>
    </div>
  );
}

export const SovereignContinuousStage: React.FC<ContinuousBilingualStageProps> = ({
  segments,
  livePartial,
  sourceLanguage,
  targetLanguage,
  isRecording,
  isPaused,
  elapsedSec,
  audioLevel,
  statusMessage,
  outlinePoints,
  knowledgeRelations,
  structuredNotes,
  rollingSummary,
  evolvingOutline,
  references,
  referenceScanStatus,
  onOpenDossier,
  onBookmarkSegment,
  onSpeakSegment,
  onRefreshOutline,
}) => {
  const [displayMode, setDisplayMode] = useState<SovereignDisplayMode>('compare');
  const [showReferences, setShowReferences] = useState(false);
  const [showKnowledge, setShowKnowledge] = useState(false);
  const items = useMemo(() => livePartial ? [...segments, livePartial] : segments, [segments, livePartial]);
  const paragraphs = useMemo(() => stitchSemanticParagraphs(items), [items]);
  const referencesBySegment = useMemo(() => {
    const map = new Map<string, SovereignLiveReference[]>();
    for (const reference of references) {
      const current = map.get(reference.segmentId) || [];
      current.push(reference);
      map.set(reference.segmentId, current);
    }
    return map;
  }, [references]);
  const latestSourceLanguage = items[items.length - 1]?.sourceLanguage || sourceLanguage;
  const latestTargetLanguage = items[items.length - 1]?.targetLanguage || targetLanguage;
  const useVerticalTracks = isRtlCode(latestSourceLanguage) || isRtlCode(latestTargetLanguage);
  const immersive = displayMode === 'immersive';

  const stage = (
    <div
      title={rollingSummary || undefined}
      className={immersive
        ? 'fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[#04060A] text-white'
        : 'flex min-h-0 flex-1 flex-col overflow-hidden bg-[#04060A] text-white'}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#070A10] px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <div className={MICRO_LABEL}>ONE / CONTINUOUS INTERPRETATION STAGE</div>
          {!immersive && <div className="mt-1 text-[11px] text-white/55">{statusMessage || '原文与译文持续缝合 · 不按停顿生成气泡'}</div>}
          {immersive && (
            <div className="mt-1 font-mono text-[9px] tracking-[0.12em] text-white/30">
              {isRecording ? (isPaused ? 'PAUSED' : 'LIVE') : 'STANDBY'} · {formatMmSs(elapsedSec * 1000)} · {paragraphs.length} SEMANTIC PARAGRAPHS
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!immersive ? (
            <>
              <button
                type="button"
                onClick={() => setShowReferences((value) => !value)}
                className={`min-h-8 px-2.5 text-[10px] border transition-colors ${showReferences ? 'border-[#FF704D]/50 text-[#FF704D]' : 'border-white/10 text-white/50 hover:text-white/85'}`}
              >
                溯源 {references.length > 0 ? references.length : ''}
              </button>
              <button
                type="button"
                onClick={() => setShowKnowledge((value) => !value)}
                className={`min-h-8 px-2.5 text-[10px] border transition-colors ${showKnowledge ? 'border-[#FF704D]/50 text-[#FF704D]' : 'border-white/10 text-white/50 hover:text-white/85'}`}
              >
                知识图谱 {outlinePoints.length > 0 ? outlinePoints.length : ''}
              </button>
<button
                type="button"
                onClick={onRefreshOutline}
                disabled={evolvingOutline || segments.length === 0}
                className="min-h-8 px-2.5 text-[10px] text-white/45 hover:text-[#FF704D] disabled:opacity-30"
                title="提炼本场结构化笔记与知识脉络"
              >
                {evolvingOutline ? '整理中…' : '重整脉络'}
              </button>
              <button
                type="button"
                onClick={onOpenDossier}
                disabled={segments.length === 0}
                className="inline-flex min-h-8 items-center gap-1.5 border border-white/10 px-2.5 text-[10px] text-white/55 hover:border-[#FF704D]/50 hover:text-[#FF704D] disabled:opacity-30"
              >
                <FileText className="h-3 w-3" /> PDF
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('immersive')}
                className="inline-flex min-h-8 items-center gap-1.5 border border-[#FF704D]/45 px-2.5 text-[10px] text-[#FF704D] hover:bg-[#FF704D]/10"
              >
                <Maximize2 className="h-3 w-3" /> 沉浸
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setDisplayMode('compare')}
              className="inline-flex min-h-8 items-center gap-1.5 border border-white/15 px-3 text-[10px] text-white/65 hover:text-white"
            >
              <Minimize2 className="h-3 w-3" /> 退出沉浸
            </button>
          )}
        </div>
      </header>

      {!immersive && (
        <SovereignLinguaOverview
          isRecording={isRecording}
          isPaused={isPaused}
          elapsedSec={elapsedSec}
          audioLevel={audioLevel}
          sourceLanguage={latestSourceLanguage}
          targetLanguage={latestTargetLanguage}
          outlinePoints={outlinePoints}
          relations={knowledgeRelations}
          summary={rollingSummary}
          documentTitle={structuredNotes?.documentTitle}
          documentSummary={structuredNotes?.executiveSummary}
          referenceCount={references.length}
          onOpenKnowledge={() => setShowKnowledge((value) => !value)}
          onOpenReferences={() => setShowReferences((value) => !value)}
          onOpenDossier={onOpenDossier}
        />
      )}
      {immersive ? (
        <section className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,.055),transparent_55%),#05070A] px-5 py-8 text-center">
          <div className="mb-6 flex items-center gap-2 font-mono text-[8px] tracking-[0.18em] text-white/30">
            <span>IMMERSIVE</span><span>·</span><span>{latestSourceLanguage.toUpperCase()} → {latestTargetLanguage.toUpperCase()}</span><span>·</span><span className={isRecording && !isPaused ? 'text-[#FF704D]' : ''}>{isRecording ? (isPaused ? 'PAUSED' : 'LIVE') : 'STANDBY'}</span>
          </div>
          {paragraphs.length > 0 ? (
            <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-4">
              <p dir={isRtlCode(latestSourceLanguage) ? 'rtl' : 'ltr'} lang={latestSourceLanguage} className="max-w-4xl text-[clamp(22px,4vw,38px)] font-semibold leading-[1.8] text-white/95">
                {renderTextRuns(paragraphs[paragraphs.length - 1].sourceRuns, 'source')}
              </p>
              <p dir={isRtlCode(latestTargetLanguage) ? 'rtl' : 'ltr'} lang={latestTargetLanguage} className="max-w-4xl text-[clamp(17px,3vw,27px)] leading-[1.8] text-white/75">
                {renderTextRuns(paragraphs[paragraphs.length - 1].translationRuns, 'translation')}
              </p>
            </div>
          ) : (
            <div className="text-sm text-white/30">{isRecording ? '正在聆听，等待语音识别…' : '启动实时翻译后，双语字幕将在此呈现。'}</div>
          )}
          <svg viewBox="0 0 260 32" className="mt-9 h-8 w-64 max-w-[75vw]" aria-label="实时音频波形">
            <path d="M0 16 Q12 16 18 16 T34 16 Q42 16 46 8 Q51 1 56 16 T68 16 Q78 16 83 11 Q89 5 94 16 T108 16 Q116 16 122 4 Q128 -2 134 16 T148 16 Q157 16 162 10 Q168 3 174 16 T188 16 Q198 16 204 13 Q211 8 216 16 T230 16 Q242 16 260 16" fill="none" stroke={isRecording && !isPaused ? '#FF704D' : 'rgba(255,255,255,.38)'} strokeWidth="1.2" />
          </svg>
          <div className="mt-8 font-mono text-[8px] tracking-[0.16em] text-white/25">ONE · LINGUA / LIVE SEMANTIC STREAM / {formatMmSs(elapsedSec * 1000)}</div>
        </section>
      ) : (
        <div className={`grid min-h-[280px] flex-1 gap-px bg-white/[0.07] p-px ${useVerticalTracks ? 'grid-cols-1 grid-rows-2' : 'grid-cols-1 lg:grid-cols-2'}`}>
          <ParagraphTrack
            paragraphs={paragraphs}
            track="source"
            language={latestSourceLanguage}
            referencesBySegment={referencesBySegment}
            onBookmarkSegment={onBookmarkSegment}
            onSpeakSegment={onSpeakSegment}
            onOpenReferences={() => setShowReferences(true)}
          />
          <ParagraphTrack
            paragraphs={paragraphs}
            track="translation"
            language={latestTargetLanguage}
            referencesBySegment={referencesBySegment}
            onBookmarkSegment={onBookmarkSegment}
            onSpeakSegment={onSpeakSegment}
            onOpenReferences={() => setShowReferences(true)}
          />
        </div>
      )}

      {!immersive && showKnowledge && (
        <aside className="max-h-[38vh] shrink-0 overflow-y-auto border-t border-white/[0.07] bg-[#070A10] px-4 py-3 sm:px-6">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className={MICRO_LABEL}>L2 / LIVE KNOWLEDGE GRAPH</div>
              <div className="mt-1 text-[11px] text-white/75">{rollingSummary || '正在等待足够的语义上下文形成核心主题…'}</div>
            </div>
            <span className="shrink-0 font-mono text-[9px] text-white/30">{knowledgeRelations.length} RELATIONS</span>
          </div>
          {structuredNotes && (
            <section className="mb-3 border border-white/[0.07] bg-white/[0.02] px-3 py-3 sm:px-4">
              <div className="mb-2 flex items-center justify-between gap-3">
                <div className={MICRO_LABEL}>L2 / EDITORIAL DOCUMENT · CLEANED SPEECH</div>
                <span className="font-mono text-[8px] text-white/25">{structuredNotes.keywords.length} KEYWORDS</span>
              </div>
              <div className="text-xs font-semibold text-white/85">{structuredNotes.documentTitle}</div>
              <p className="mt-1 text-[10px] leading-5 text-white/45">{structuredNotes.executiveSummary}</p>
              {structuredNotes.sections.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {structuredNotes.sections.map((section, index) => (
                    <div key={`${section.timeLabel}-${section.heading}-${index}`} className="border-l border-[#FF704D]/40 pl-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          const nodes = Array.from(document.querySelectorAll('[data-segment-anchor][data-track="translation"]'));
                          const target = nodes.find((node) => (node.getAttribute('data-segment-ids') || '').split('|').includes(String(section.segmentId || '')));
                          target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                        className="text-left text-[10px] font-semibold text-white/75 hover:text-[#FF704D]"
                      >
                        {section.heading} <span className="ml-1 font-mono text-[8px] font-normal text-white/25">{section.timeLabel}</span>
                      </button>
                      <p className="mt-1 text-[10px] leading-5 text-white/40">{section.thesis}</p>
                      {section.details.length > 0 && (
                        <ul className="mt-1 list-disc pl-4 text-[9px] leading-5 text-white/35">
                          {section.details.map((detail, detailIndex) => <li key={detailIndex}>{detail}</li>)}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {structuredNotes.definitions.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {structuredNotes.definitions.map((definition, index) => (
                    <div key={`${definition.term}-${index}`} className="max-w-full border border-white/[0.07] px-2 py-1 text-[9px]">
                      <span className="text-[#FF704D]">{definition.term}</span>
                      <span className="ml-1 text-white/40">{definition.definition}</span>
                    </div>
                  ))}
                </div>
              )}
              {structuredNotes.keywords.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {structuredNotes.keywords.map((keyword, index) => <span key={`${keyword}-${index}`} className="border border-white/[0.06] px-1.5 py-0.5 font-mono text-[8px] text-white/35">{keyword}</span>)}
                </div>
              )}
            </section>
          )}
          {outlinePoints.length === 0 ? (
            <p className="py-4 text-xs text-white/35">正在积累连续语境。语义节点生成后会自动出现，并绑定本场字幕时间戳。</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="relative space-y-2 border-l border-[#FF704D]/35 pl-4">
                {outlinePoints.map((point, index) => (
                  <button
                    key={`${point.segmentId || point.timeLabel}-${point.heading}-${index}`}
                    type="button"
                    onClick={() => {
                      const nodes = Array.from(document.querySelectorAll('[data-segment-anchor][data-track="translation"]'));
                      const target = nodes.find((node) => (node.getAttribute('data-segment-ids') || '').split('|').includes(String(point.segmentId || '')));
                      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    className="group relative block w-full border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-left transition-colors hover:border-[#FF704D]/45 hover:bg-[#FF704D]/[0.045]"
                    title="跳转到该知识节点对应的实时译文"
                  >
                    <span className="absolute -left-[21px] top-3 h-2 w-2 rounded-full border border-[#FF704D]/70 bg-[#080B11]" />
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] font-medium text-white/80 group-hover:text-white">{point.heading}</span>
                      <span className="shrink-0 font-mono text-[9px] text-white/30">{point.timeLabel}</span>
                    </span>
                    <span className="mt-1 block text-[10px] leading-5 text-white/40">{point.detail}</span>
                    {point.isExamFocus && <span className="mt-1 inline-block text-[8px] tracking-[0.12em] text-[#FF704D]">KEY POINT</span>}
                  </button>
                ))}
              </div>
              <div className="min-w-0 border-l border-white/[0.06] pl-4">
                <div className={MICRO_LABEL}>CAUSAL / CONCEPT LINKS</div>
                {knowledgeRelations.length > 0 ? (
                  <div className="mt-2 space-y-2">
                    {knowledgeRelations.map((edge, index) => (
                      <div key={`${edge.fromHeading}-${edge.toHeading}-${index}`} className="border-b border-white/[0.05] pb-2 text-[10px] leading-5">
                        <span className="text-white/65">{edge.fromHeading}</span>
                        <span className="mx-2 text-[#FF704D]">{edge.relation}</span>
                        <span className="text-white/85">{edge.toHeading}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-[10px] leading-5 text-white/35">当前段落尚未形成可由原文支持的因果或对比关系；不会为了填满图谱而虚构连线。</p>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {!immersive && showReferences && (
        <aside className="max-h-48 shrink-0 overflow-y-auto border-t border-white/[0.07] bg-[#070A10] px-4 py-3 sm:px-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className={MICRO_LABEL}>REFERENCE TRACE / 来源溯源</div>
            <span className="text-[9px] text-white/30">
              {referenceScanStatus === 'scanning' ? '正在检索本地图书馆与公开网页…' : '本地页码仅在命中真实书库原文时显示；网络结果仅作为候选线索。'}
            </span>
          </div>
          {references.length === 0 ? (
            <p className="text-xs text-white/35">尚未发现可关联的引用。出现书名、人名或典籍线索时会在后台并发检索，不影响实时字幕。</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {references.map((ref) => (
                <div key={ref.id} className="min-w-0 border-l border-[#FF704D]/45 pl-2.5">
                  <div className="truncate text-[11px] text-white/75">{ref.title}</div>
                  <div className="mt-0.5 truncate text-[9px] text-white/35">
                    {ref.source === 'library'
                      ? `本地图书馆 · ${ref.chapterTitle || '章节未标注'}${ref.page ? ` · 第 ${ref.page} 页` : ''}`
                      : '公开网页候选 · 尚未核实精确页码'}
                    {ref.status === 'matched' ? ' · 本地片段命中' : ' · 候选（未核验）'}
                  </div>
                  {ref.url && (
                    <a href={ref.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[9px] text-[#FF704D]">
                      查看来源 <ArrowUpRight className="h-2.5 w-2.5" />
                    </a>
                  )}
                  {ref.quote && <p className="mt-1 line-clamp-2 text-[10px] leading-5 text-white/40">{ref.quote}</p>}
                </div>
              ))}
            </div>
          )}
        </aside>
      )}

      <PipelineRail
        isRecording={isRecording}
        isPaused={isPaused}
        audioLevel={audioLevel}
        elapsedSec={elapsedSec}
        evolvingOutline={evolvingOutline}
        outlinePoints={outlinePoints}
        referenceScanStatus={referenceScanStatus}
        references={references}
        segmentCount={segments.length}
        onOpenDossier={onOpenDossier}
        onRefreshOutline={onRefreshOutline}
        immersive={immersive}
      />
    </div>
  );

  return stage;
};

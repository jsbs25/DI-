/**
 * ONE 独一智声 · 连续双轨对照舞台 (Bubble-Free Continuous Dual-Track Stage)
 *
 * Strictly zero chat bubbles:
 *  - Supports two clean editorial layouts:
 *      1. `side_by_side`: Continuous two-column manuscript (Source Left | Translation Right)
 *      2. `stacked_arabic`: Arabic-optimized continuous top/bottom dual track with native RTL alignment
 *  - In-Place Finalization: Active streaming words flow inline in light gray right at the end of
 *    the active paragraph and settle seamlessly into crisp primary ink once semantically closed.
 *  - Subtle Superscript Citations (`¹`, `²`): Verified citations quietly surface inline in the
 *    translated manuscript without interrupting translation; clicking jumps straight to the appendix card.
 *  - Timestamp Jump-Back: Clicking any node in the Knowledge Mind Map or Live Document smoothly
 *    scrolls to and gently illuminates the corresponding stitched paragraph.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import {
  BookmarkPlus,
  Sparkles,
  Star,
  Volume2,
} from 'lucide-react';
import {
  findLangLabel,
  formatMmSs,
  hasArabicScript,
  isRtlCode,
  type ClassroomSubMode,
  type DualTrackLayout,
  type SovereignCoreMode,
  type SpeakerRoleKey,
  type StitchedParagraph,
  type VerifiedCitationEntry,
} from './types.ts';

interface ContinuousDualTrackStageProps {
  coreMode: SovereignCoreMode;
  classroomSubMode: ClassroomSubMode;
  onChangeClassroomSubMode: (sub: ClassroomSubMode) => void;
  topicHint: string;
  onChangeTopicHint: (val: string) => void;
  activeSpeakerRole: SpeakerRoleKey;
  onSelectActiveRole: (role: SpeakerRoleKey) => void;
  paragraphs: StitchedParagraph[];
  layout: DualTrackLayout;
  sourceLang: string;
  targetLang: string;
  citations: VerifiedCitationEntry[];
  highlightedParagraphId: string | null;
  statusMessage?: string;
  isRecording: boolean;
  onSelectCitation: (citationId: string) => void;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onToggleParagraphRole?: (para: StitchedParagraph) => void;
}

const SUPERSCRIPT_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];

function toSuperscriptNum(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUPERSCRIPT_DIGITS[Number(ch)] || ch)
    .join('');
}

interface TextSegmentWithCitation {
  text: string;
  citationsAfter: Array<{ id: string; index: number; title: string; location: string }>;
}

function injectInlineCitations(
  text: string,
  paraCitations: Array<{ id: string; index: number; matchedPhrase: string; bookTitle: string; locationDetail: string }>,
): TextSegmentWithCitation[] {
  if (!text) return [];
  if (!paraCitations.length) {
    return [{ text, citationsAfter: [] }];
  }

  // Find non-overlapping anchor offsets for matched phrases; unmatched citations attach to end of paragraph.
  const placements: Array<{ offset: number; citation: { id: string; index: number; title: string; location: string } }> = [];
  const trailing: Array<{ id: string; index: number; title: string; location: string }> = [];

  for (const c of paraCitations) {
    const meta = {
      id: c.id,
      index: c.index,
      title: c.bookTitle,
      location: c.locationDetail,
    };
    const phrase = (c.matchedPhrase || '').trim();
    if (phrase.length >= 2) {
      const idx = text.toLowerCase().indexOf(phrase.toLowerCase());
      if (idx >= 0) {
        placements.push({ offset: idx + phrase.length, citation: meta });
        continue;
      }
    }
    trailing.push(meta);
  }

  if (placements.length === 0) {
    return [{ text, citationsAfter: trailing }];
  }

  placements.sort((a, b) => a.offset - b.offset);
  const segments: TextSegmentWithCitation[] = [];
  let cursor = 0;

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (p.offset > cursor) {
      const grouped = [p.citation];
      while (i + 1 < placements.length && placements[i + 1].offset === p.offset) {
        i++;
        grouped.push(placements[i].citation);
      }
      segments.push({
        text: text.slice(cursor, p.offset),
        citationsAfter: grouped,
      });
      cursor = p.offset;
    } else if (segments.length > 0) {
      segments[segments.length - 1].citationsAfter.push(p.citation);
    }
  }

  if (cursor < text.length) {
    segments.push({
      text: text.slice(cursor),
      citationsAfter: trailing,
    });
  } else if (trailing.length > 0 && segments.length > 0) {
    segments[segments.length - 1].citationsAfter.push(...trailing);
  }

  return segments;
}

export const ContinuousDualTrackStage: React.FC<ContinuousDualTrackStageProps> = ({
  coreMode,
  classroomSubMode,
  onChangeClassroomSubMode,
  topicHint,
  onChangeTopicHint,
  activeSpeakerRole,
  onSelectActiveRole,
  paragraphs,
  layout,
  sourceLang,
  targetLang,
  citations,
  highlightedParagraphId,
  statusMessage,
  isRecording,
  onSelectCitation,
  onSpeakParagraph,
  onCaptureVocab,
  onBookmarkParagraph,
  onToggleParagraphRole,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const paraRefs = useRef<Map<string, HTMLElement>>(new Map());
  const userScrolledUpRef = useRef<boolean>(false);

  // Map citations by paragraphId with stable 1-based footnote index
  const citationsByParagraph = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; index: number; matchedPhrase: string; bookTitle: string; locationDetail: string }>
    >();
    citations.forEach((c, idx) => {
      const list = map.get(c.paragraphId) || [];
      list.push({
        id: c.id,
        index: c.index ?? idx + 1,
        matchedPhrase: c.matchedPhrase,
        bookTitle: c.bookTitle,
        locationDetail: c.locationDetail,
      });
      map.set(c.paragraphId, list);
    });
    return map;
  }, [citations]);

  // Smooth jump-back when user clicks a Knowledge Mind Map node or Live Document timestamp
  useEffect(() => {
    if (!highlightedParagraphId) return;
    const node = paraRefs.current.get(highlightedParagraphId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedParagraphId]);

  // Gentle auto-follow at bottom during live speech unless user scrolled up to read earlier paragraphs
  useEffect(() => {
    if (highlightedParagraphId) return;
    const el = scrollContainerRef.current;
    if (!el || userScrolledUpRef.current) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [
    paragraphs.length,
    paragraphs[paragraphs.length - 1]?.translatedText.length,
    paragraphs[paragraphs.length - 1]?.draftTranslatedTail,
    highlightedParagraphId,
  ]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distFromBottom > 120;
  };

  const renderTranslatedContent = (para: StitchedParagraph) => {
    const paraCits = citationsByParagraph.get(para.id) || [];
    const chunks = injectInlineCitations(para.translatedText, paraCits);
    const hasDraft = Boolean(para.isLiveStreaming && (para.draftTranslatedStable || para.draftTranslatedTail));

    return (
      <>
        {chunks.map((chunk, ci) => (
          <React.Fragment key={ci}>
            <span>{chunk.text}</span>
            {chunk.citationsAfter.map((cit) => (
              <sup key={cit.id} className="inline-block ml-0.5 align-super">
                <button
                  type="button"
                  onClick={() => onSelectCitation(cit.id)}
                  title={`[${cit.index}] ${cit.title} · ${cit.location}`}
                  aria-label={`查看参考溯源 ${cit.index}：${cit.title}`}
                  className="text-[11px] font-semibold text-[var(--nh-signal)] hover:underline px-0.5 rounded transition-colors cursor-pointer"
                >
                  {toSuperscriptNum(cit.index)}
                </button>
              </sup>
            ))}
          </React.Fragment>
        ))}

        {hasDraft ? (
          <>
            {para.translatedText ? ' ' : ''}
            {para.draftTranslatedStable && (
              <span className="text-[var(--nh-ink)]">{para.draftTranslatedStable}</span>
            )}
            {para.draftTranslatedTail && (
              <span className="text-[var(--nh-ink-subtle)] font-normal transition-colors duration-200">
                {para.draftTranslatedTail}
              </span>
            )}
            <span
              aria-hidden="true"
              className="inline-block w-[2px] h-[0.95em] ml-1 align-middle bg-[var(--nh-signal)]/75"
            />
          </>
        ) : para.isLiveStreaming && para.draftSourceTail ? (
          <>
            {para.translatedText ? ' ' : ''}
            <span className="text-[var(--nh-ink-subtle)] font-normal text-[0.92em]">
              正在同步译文…
            </span>
            <span
              aria-hidden="true"
              className="inline-block w-[2px] h-[0.95em] ml-1 align-middle bg-[var(--nh-signal)]/75"
            />
          </>
        ) : null}
      </>
    );
  };

  const renderSourceContent = (para: StitchedParagraph) => {
    return (
      <>
        {para.sourceText && <span>{para.sourceText}</span>}
        {para.isLiveStreaming && para.draftSourceTail && (
          <span className="text-[var(--nh-ink-subtle)] transition-colors duration-200">
            {para.sourceText ? ' ' : ''}
            {para.draftSourceTail}
          </span>
        )}
      </>
    );
  };

  const isArabicOptimal =
    layout === 'stacked_arabic' ||
    isRtlCode(sourceLang) ||
    isRtlCode(targetLang);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--nh-canvas)] overflow-hidden">
      {/* Classroom / Meeting Compact Context Strip (only in classroom mode) */}
      {coreMode === 'classroom' && (
        <div className="px-4 sm:px-6 py-2 border-b border-[var(--nh-border)] bg-[var(--nh-surface)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] shrink-0">
              <button
                type="button"
                onClick={() => onChangeClassroomSubMode('classroom')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  classroomSubMode === 'classroom'
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)] shadow-xs'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                大学课堂
              </button>
              <button
                type="button"
                onClick={() => onChangeClassroomSubMode('meeting')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  classroomSubMode === 'meeting'
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)] shadow-xs'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                商务会议
              </button>
            </div>

            <input
              type="text"
              value={topicHint}
              onChange={(e) => onChangeTopicHint(e.target.value)}
              placeholder={
                classroomSubMode === 'classroom'
                  ? '输入课程主题（帮助 AI 精准对齐专业术语与典籍溯源）…'
                  : '输入会议议题（帮助 AI 提炼决议与责任人）…'
              }
              className="flex-1 min-w-[160px] max-w-md px-3 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] focus:bg-[var(--nh-surface)] outline-none"
            />
          </div>

          {/* Active Speaker Role Switch */}
          <div className="flex items-center gap-1 text-xs shrink-0">
            <span className="text-[var(--nh-ink-subtle)] mr-1">当前发言</span>
            {(classroomSubMode === 'classroom'
              ? ([
                  { key: 'teacher' as SpeakerRoleKey, label: '主讲老师' },
                  { key: 'student' as SpeakerRoleKey, label: '学生提问' },
                ] as const)
              : ([
                  { key: 'host' as SpeakerRoleKey, label: '会议主讲' },
                  { key: 'participant' as SpeakerRoleKey, label: '参会发言' },
                ] as const)
            ).map((role) => (
              <button
                key={role.key}
                type="button"
                onClick={() => onSelectActiveRole(role.key)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeSpeakerRole === role.key
                    ? 'bg-[var(--nh-signal)] text-white'
                    : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                {role.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Dual-Track Column Masthead (Strictly clean editorial rail header) */}
      {layout === 'side_by_side' ? (
        <div className="hidden md:grid grid-cols-2 border-b border-[var(--nh-border)] bg-[var(--nh-surface)]/80 text-[11px] font-medium text-[var(--nh-ink-subtle)] shrink-0">
          <div className="px-6 lg:px-8 py-2 flex items-center justify-between border-r border-[var(--nh-border)]">
            <span>连续原文轨 · {findLangLabel(sourceLang)}</span>
            <span className="tabular-nums">{paragraphs.length} 逻辑段</span>
          </div>
          <div className="px-6 lg:px-8 py-2 flex items-center justify-between">
            <span className="text-[var(--nh-ink-muted)]">连续译文正稿 · {findLangLabel(targetLang)}</span>
            <span className="tabular-nums">原地语义定稿 · 自动挂载角标</span>
          </div>
        </div>
      ) : (
        <div className="px-5 sm:px-8 py-2 border-b border-[var(--nh-border)] bg-[var(--nh-surface)]/80 text-[11px] font-medium text-[var(--nh-ink-subtle)] flex items-center justify-between shrink-0">
          <span>
            上下双轨连续正稿（RTL 阿拉伯语优化）· {findLangLabel(sourceLang)} → {findLangLabel(targetLang)}
          </span>
          <span className="tabular-nums">{paragraphs.length} 逻辑段</span>
        </div>
      )}

      {/* Live Status / Error Strip (stays visible even after paragraphs exist) */}
      {statusMessage && paragraphs.length > 0 && (
        <div className="px-5 sm:px-8 py-1.5 border-b border-[var(--nh-border)]/70 bg-[var(--nh-signal-soft)] text-[11.5px] text-[var(--nh-signal)] shrink-0 truncate">
          {statusMessage}
        </div>
      )}

      {/* Continuous Scrollable Manuscript Canvas (ZERO Chat Bubbles) */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto select-text"
      >
        {paragraphs.length === 0 ? (
          <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center px-6 py-16">
            <div className="max-w-lg space-y-3.5">
              <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--nh-signal)]">
                CONTINUOUS SEMANTIC MANUSCRIPT · 无气泡连续双轨舞台
              </div>
              <h1 className="text-2xl sm:text-[28px] font-semibold tracking-tight text-[var(--nh-ink)] leading-snug text-balance">
                {coreMode === 'classroom'
                  ? '听课记重点，实时成稿与溯源'
                  : '开口即流畅成篇，告别碎片气泡'}
              </h1>
              <p className="text-sm text-[var(--nh-ink-muted)] leading-relaxed">
                系统按语义完整度自动缝合连续语句，说话中浅灰预流、语义闭合原地定稿。
                后台同步提炼结构化笔记、可回溯知识导图，并静默查证典籍与文献出处。
              </p>
              {statusMessage && (
                <p className="text-xs font-medium text-[var(--nh-signal)] pt-1">{statusMessage}</p>
              )}
              {!isRecording && (
                <p className="text-xs text-[var(--nh-ink-subtle)] pt-2">
                  点击下方「{coreMode === 'classroom' ? '开始听课' : '开始同传'}」或展开右侧键盘输入句子即可立即体验
                </p>
              )}
            </div>
          </div>
        ) : layout === 'side_by_side' ? (
          /* Layout A: Continuous Left / Right Two-Column Editorial Manuscript */
          <div className="min-h-full divide-y divide-[var(--nh-border)]/70">
            {paragraphs.map((para) => {
              const isHighlighted = highlightedParagraphId === para.id;
              const srcRtl = isRtlCode(para.sourceLanguage) || hasArabicScript(para.sourceText || para.draftSourceTail || '');
              const tgtRtl = isRtlCode(para.targetLanguage) || hasArabicScript(para.translatedText || para.draftTranslatedTail || '');

              return (
                <article
                  key={para.id}
                  ref={(el) => {
                    if (el) paraRefs.current.set(para.id, el);
                    else paraRefs.current.delete(para.id);
                  }}
                  className={`group grid grid-cols-1 md:grid-cols-2 transition-colors duration-300 ${
                    isHighlighted ? 'bg-[var(--nh-signal-soft)]' : 'hover:bg-[var(--nh-surface)]/55'
                  }`}
                >
                  {/* Left Track: Continuous Source Prose */}
                  <div className="px-5 sm:px-8 py-5 md:border-r md:border-[var(--nh-border)]">
                    <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-[var(--nh-ink-subtle)]">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono tabular-nums">{formatMmSs(para.startMs)}</span>
                        <span aria-hidden="true">·</span>
                        {coreMode === 'classroom' && onToggleParagraphRole ? (
                          <button
                            type="button"
                            onClick={() => onToggleParagraphRole(para)}
                            title="点击切换发言角色"
                            className="font-medium text-[var(--nh-ink-muted)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                          >
                            {para.speakerLabel}
                          </button>
                        ) : (
                          <span className="font-medium text-[var(--nh-ink-muted)]">{para.speakerLabel}</span>
                        )}
                        {para.bookmarkKind === 'highlight' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[var(--nh-signal)] font-medium">重点</span>
                          </>
                        )}
                      </div>
                      <span className="md:hidden text-[10px]">{findLangLabel(para.sourceLanguage)}</span>
                    </div>

                    <p
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className={`text-[15px] sm:text-[16px] leading-[1.85] text-[var(--nh-ink-muted)] whitespace-pre-wrap break-words ${
                        srcRtl ? 'font-serif text-[18px] leading-[2.05] text-right' : ''
                      }`}
                    >
                      {renderSourceContent(para)}
                    </p>
                  </div>

                  {/* Right Track: Continuous Finalized Bilingual Prose with Inline Superscript Citations */}
                  <div className="px-5 sm:px-8 py-5 pt-2 md:pt-5 relative">
                    <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-[var(--nh-ink-subtle)]">
                      <span className="md:hidden text-[10px] text-[var(--nh-signal)]">
                        {findLangLabel(para.targetLanguage)}
                      </span>
                      <span className="hidden md:inline text-[11px] text-[var(--nh-ink-subtle)]">
                        {para.isLiveStreaming ? '正在语义缝合…' : '已原地定稿'}
                      </span>

                      {!para.isLiveStreaming && (
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onBookmarkParagraph(para, 'highlight')}
                            aria-label="标记重点段落"
                            title="标记重点段落"
                            className={`p-1 rounded hover:bg-[var(--nh-surface-muted)] cursor-pointer ${
                              para.bookmarkKind === 'highlight'
                                ? 'text-[var(--nh-signal)]'
                                : 'text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)]'
                            }`}
                          >
                            <Star className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onCaptureVocab(para)}
                            aria-label="收入语言中心词库"
                            title="收入语言中心词库"
                            className="p-1 rounded text-[var(--nh-ink-subtle)] hover:text-[var(--nh-signal)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSpeakParagraph(para)}
                            aria-label="朗读本段译文"
                            title="朗读本段译文"
                            className="p-1 rounded text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`text-[17px] sm:text-[18.5px] font-medium leading-[1.82] tracking-[-0.005em] text-[var(--nh-ink)] whitespace-pre-wrap break-words ${
                        tgtRtl ? 'font-serif text-[20px] leading-[2.05] text-right' : ''
                      }`}
                    >
                      {renderTranslatedContent(para)}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          /* Layout B: Arabic-Optimized Top/Bottom Continuous Dual-Track Manuscript */
          <div className="max-w-4xl mx-auto px-5 sm:px-10 py-6 divide-y divide-[var(--nh-border)]/70">
            {paragraphs.map((para) => {
              const isHighlighted = highlightedParagraphId === para.id;
              const srcRtl = isRtlCode(para.sourceLanguage) || hasArabicScript(para.sourceText || para.draftSourceTail || '');
              const tgtRtl = isRtlCode(para.targetLanguage) || hasArabicScript(para.translatedText || para.draftTranslatedTail || '');

              return (
                <article
                  key={para.id}
                  ref={(el) => {
                    if (el) paraRefs.current.set(para.id, el);
                    else paraRefs.current.delete(para.id);
                  }}
                  className={`group py-6 first:pt-2 px-3 -mx-3 rounded-xl transition-colors duration-300 ${
                    isHighlighted ? 'bg-[var(--nh-signal-soft)]' : ''
                  }`}
                >
                  {/* Quiet Inline Paragraph Header */}
                  <div className="flex items-center justify-between gap-2 mb-2.5 text-[11px] text-[var(--nh-ink-subtle)]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums">{formatMmSs(para.startMs)}</span>
                      <span aria-hidden="true">·</span>
                      {coreMode === 'classroom' && onToggleParagraphRole ? (
                        <button
                          type="button"
                          onClick={() => onToggleParagraphRole(para)}
                          className="font-medium text-[var(--nh-ink-muted)] hover:text-[var(--nh-signal)] cursor-pointer"
                        >
                          {para.speakerLabel}
                        </button>
                      ) : (
                        <span className="font-medium text-[var(--nh-ink-muted)]">{para.speakerLabel}</span>
                      )}
                      {para.bookmarkKind === 'highlight' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--nh-signal)] font-medium inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> 重点
                          </span>
                        </>
                      )}
                      {para.isLiveStreaming && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--nh-signal)]">流式定稿中</span>
                        </>
                      )}
                    </div>

                    {!para.isLiveStreaming && (
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => onBookmarkParagraph(para, 'highlight')}
                          aria-label="标记重点段落"
                          className={`p-1 rounded hover:bg-[var(--nh-surface-muted)] cursor-pointer ${
                            para.bookmarkKind === 'highlight' ? 'text-[var(--nh-signal)]' : 'text-[var(--nh-ink-subtle)]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onCaptureVocab(para)}
                          aria-label="收入语言中心词库"
                          className="p-1 rounded text-[var(--nh-ink-subtle)] hover:text-[var(--nh-signal)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSpeakParagraph(para)}
                          aria-label="朗读本段译文"
                          className="p-1 rounded text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Upper Track: Continuous Source */}
                  <p
                    dir={srcRtl ? 'rtl' : 'ltr'}
                    className={`leading-[1.9] text-[var(--nh-ink-muted)] mb-3 whitespace-pre-wrap break-words ${
                      srcRtl
                        ? 'font-serif text-[21px] sm:text-[23px] leading-[2.1] text-right'
                        : 'text-[15.5px] sm:text-[16.5px]'
                    }`}
                  >
                    {renderSourceContent(para)}
                  </p>

                  {/* Lower Track: Continuous Translation with In-Place Finalization & Superscripts */}
                  <p
                    dir={tgtRtl ? 'rtl' : 'ltr'}
                    className={`font-medium text-[var(--nh-ink)] whitespace-pre-wrap break-words ${
                      tgtRtl
                        ? 'font-serif text-[23px] sm:text-[26px] leading-[2.05] text-right'
                        : isArabicOptimal
                          ? 'text-[18.5px] sm:text-[20px] leading-[1.82]'
                          : 'text-[18px] sm:text-[19.5px] leading-[1.82]'
                    }`}
                  >
                    {renderTranslatedContent(para)}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

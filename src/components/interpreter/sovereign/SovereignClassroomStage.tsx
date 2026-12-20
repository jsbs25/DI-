/**
 * ONE 独一智声 · 课堂与开会专属舞台 — Sovereign Classroom & Meeting Stage
 *
 * Every control revolves around Teacher/Host vs. Students/Participants:
 *  - Instant toggle between 大学课堂 (主讲老师 / 学生提问) & 商务会议 (主持人 / 参会发言)
 *  - Optional topic & terminology pre-warming before or during the session
 *  - Large centered bilingual captions with clickable Speaker Role switching
 *  - Rapid single-row bookmark bar (划重点 · 记问答 · 存术语)
 *  - Collapsible Live Knowledge Outline & "向本堂课提问" AI Copilot Drawer
 *  - Primary CTA to launch the Publication-Grade PDF Knowledge Dossier Studio
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  FileText,
  GraduationCap,
  HelpCircle,
  Loader2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Send,
  Cpu,
  Users,
  Volume2,
} from 'lucide-react';
import {
  findLangLabel,
  formatMmSs,
  isRtlCode,
  sovereignInterpreterFetch,
  type ClassroomSubMode,
  type LiveOutlinePoint,
  type SovereignCaptionItem,
  type SpeakerRoleKey,
  type UserGlossaryItem,
} from './types.ts';

interface SovereignClassroomStageProps {
  subMode: ClassroomSubMode;
  onChangeSubMode: (m: ClassroomSubMode) => void;
  topicHint: string;
  onChangeTopicHint: (v: string) => void;
  segments: SovereignCaptionItem[];
  livePartial: SovereignCaptionItem | null;
  activeSpeakerRole: SpeakerRoleKey;
  onSelectActiveRole: (role: SpeakerRoleKey) => void;
  onToggleSegmentRole: (segId: string) => void;
  onBookmarkSegment: (segId: string, kind: 'highlight' | 'question' | 'action') => void;
  onSpeakSegment: (seg: SovereignCaptionItem) => void;
  outlinePoints: LiveOutlinePoint[];
  rollingSummary: string;
  glossary: UserGlossaryItem[];
  onAddGlossaryTerm: (source: string, target: string) => void;
  onRefreshOutline: () => void;
  evolvingOutline: boolean;
  onOpenDossier: () => void;
  isRecording: boolean;
  targetLanguage: string;
  isDark: boolean;
}

export const SovereignClassroomStage: React.FC<SovereignClassroomStageProps> = ({
  subMode,
  onChangeSubMode,
  topicHint,
  onChangeTopicHint,
  segments,
  livePartial,
  activeSpeakerRole,
  onSelectActiveRole,
  onToggleSegmentRole,
  onBookmarkSegment,
  onSpeakSegment,
  outlinePoints,
  rollingSummary,
  glossary,
  onAddGlossaryTerm,
  onRefreshOutline,
  evolvingOutline,
  onOpenDossier,
  isRecording,
  targetLanguage,
  isDark,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'outline' | 'glossary' | 'ask'>('outline');
  const [askInput, setAskInput] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [termSrc, setTermSrc] = useState('');
  const [termTgt, setTermTgt] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const primaryRole: SpeakerRoleKey = subMode === 'classroom' ? 'teacher' : 'host';
  const secondaryRole: SpeakerRoleKey = subMode === 'classroom' ? 'student' : 'participant';
  const primaryRoleLabel = subMode === 'classroom' ? '主讲老师' : '会议主讲';
  const secondaryRoleLabel = subMode === 'classroom' ? '学生提问' : '参会发言';

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [segments.length, livePartial?.translatedText]);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = askInput.trim();
    if (!q || askBusy) return;
    setAskBusy(true);
    setAskInput('');
    try {
      const res = await sovereignInterpreterFetch<{ ok: boolean; answer: string }>(
        '/api/interpreter/sovereign/ask',
        {
          method: 'POST',
          body: JSON.stringify({
            question: q,
            mode: subMode,
            targetLanguage,
            segments: segments.map((s) => ({
              speakerLabel: s.speakerLabel,
              sourceText: s.sourceText,
              translatedText: s.translatedText,
              startMs: s.startMs,
            })),
          }),
        },
      );
      setQaHistory((prev) => [...prev, { q, a: res.answer || '暂未检索到相关内容。' }]);
    } catch (err: any) {
      setQaHistory((prev) => [...prev, { q, a: String(err?.message || '提问失败，请稍后重试。') }]);
    } finally {
      setAskBusy(false);
    }
  };

  const handleTermSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!termSrc.trim() || !termTgt.trim()) return;
    onAddGlossaryTerm(termSrc.trim(), termTgt.trim());
    setTermSrc('');
    setTermTgt('');
  };

  const allItems = livePartial ? [...segments, livePartial] : segments;
  const latestFinalId = segments[segments.length - 1]?.id;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--nh-canvas)] text-[var(--nh-ink)]">
      {/* Compact Classroom / Meeting Context Bar */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-[var(--nh-border)] bg-[var(--nh-surface-muted)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Sub-scene Switcher */}
          <div className="inline-flex p-0.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)]">
            <button
              type="button"
              onClick={() => onChangeSubMode('classroom')}
              className={`min-h-[32px] px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                subMode === 'classroom'
                  ? 'bg-[var(--nh-signal)] text-[#08090C] font-semibold'
                  : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" />
              大学课堂
            </button>
            <button
              type="button"
              onClick={() => onChangeSubMode('meeting')}
              className={`min-h-[32px] px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                subMode === 'meeting'
                  ? 'bg-[var(--nh-signal)] text-[#08090C] font-semibold'
                  : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              商务会议
            </button>
          </div>

          {/* Active Speaker Role Toggle */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[var(--nh-ink-muted)] hidden sm:inline">当前发言：</span>
            <button
              type="button"
              onClick={() => onSelectActiveRole(primaryRole)}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeSpeakerRole === primaryRole
                  ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                  : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              {primaryRoleLabel}
            </button>
            <button
              type="button"
              onClick={() => onSelectActiveRole(secondaryRole)}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeSpeakerRole === secondaryRole
                  ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                  : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
              }`}
            >
              {secondaryRoleLabel}
            </button>
          </div>

          {/* Topic Hint Input */}
          <input
            type="text"
            value={topicHint}
            onChange={(e) => onChangeTopicHint(e.target.value)}
            placeholder={subMode === 'classroom' ? '输入课程主题以预热术语…' : '输入会议议题以预热术语…'}
            className="hidden md:block w-52 px-3 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] outline-none transition-colors"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className={`min-h-[34px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              drawerOpen
                ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
            }`}
          >
            {drawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            实时脉络{outlinePoints.length > 0 ? ` (${outlinePoints.length})` : ''}
          </button>

          <button
            type="button"
            onClick={onOpenDossier}
            disabled={segments.length === 0}
            className="min-h-[34px] px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--nh-signal)] hover:bg-[var(--nh-signal-strong)] text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            整理出版级 PDF
          </button>
        </div>
      </div>

      {/* Main Split: Centered Large Bilingual Captions + Optional Collapsible Knowledge Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={scrollRef}
          className={`flex-1 min-w-0 overflow-y-auto px-4 sm:px-8 py-6 ${
            allItems.length === 0 ? 'nh-grid-surface' : ''
          }`}
        >
          <div className="max-w-3xl mx-auto">
            {allItems.length === 0 ? (
              <div className="py-16 sm:py-24 text-center space-y-3">
                <div className="nh-mono text-xs font-medium tracking-[0.14em] uppercase text-[var(--nh-signal)]">
                  {subMode === 'classroom' ? 'CLASSROOM RELAY · 课堂沉浸同传' : 'MEETING RELAY · 会议同传与决议'}
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
                  {subMode === 'classroom'
                    ? '听懂每一句外语授课，下课即得出版级讲义'
                    : '精准捕捉每位发言人要点，会后一键生成精编纪要'}
                </h2>
                <p className="text-sm text-[var(--nh-ink-muted)] max-w-xl mx-auto leading-relaxed">
                  支持全球多语种自动识别、{primaryRoleLabel}与{secondaryRoleLabel}角色实时区分、专业术语自学习沉淀，以及知识脉络与 PDF 合成。
                </p>
                {isRecording && (
                  <p className="text-xs text-[var(--nh-signal)] pt-2">正在敏锐拾音中，请主讲人开始发言…</p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[var(--nh-border)]">
                {allItems.map((seg) => {
                  const isPartial = seg.status === 'partial';
                  const isTeacher = seg.speakerRole === 'teacher' || seg.speakerRole === 'host';
                  return (
                    <article
                      key={seg.id}
                      className={`py-5 first:pt-1 transition-opacity ${
                        seg.bookmarkKind === 'highlight'
                          ? 'bg-[var(--nh-signal-soft)] -mx-3 px-3 rounded-xl'
                          : ''
                      }`}
                    >
                      {/* Unboxed Metadata Line */}
                      <div className="flex items-center justify-between gap-3 mb-2 text-xs text-[var(--nh-ink-muted)]">
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={() => !isPartial && onToggleSegmentRole(seg.id)}
                            title="点击切换主讲/互动角色"
                            className={`font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              isTeacher ? 'text-[var(--nh-signal)]' : 'text-[var(--nh-ink)]'
                            }`}
                          >
                            {seg.speakerLabel}
                          </button>
                          <span aria-hidden="true">·</span>
                          <span className="nh-mono">{formatMmSs(seg.startMs)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{findLangLabel(seg.sourceLanguage)}</span>
                          {seg.bookmarkKind && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--nh-signal)] font-medium">
                                {seg.bookmarkKind === 'highlight'
                                  ? '已划重点'
                                  : seg.bookmarkKind === 'question'
                                    ? '问答标记'
                                    : '行动待办'}
                              </span>
                            </>
                          )}
                        </div>

                        {!isPartial && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onBookmarkSegment(seg.id, 'highlight')}
                              title="划重点（将突出收录进 PDF 考点）"
                              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                                seg.bookmarkKind === 'highlight'
                                  ? 'text-[var(--nh-signal)]'
                                  : 'text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)]'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onBookmarkSegment(seg.id, 'question')}
                              title="标记为师生问答 / 关键提问"
                              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                                seg.bookmarkKind === 'question'
                                  ? 'text-[var(--nh-signal)]'
                                  : 'text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)]'
                              }`}
                            >
                              <HelpCircle className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSpeakSegment(seg)}
                              title="朗读本句译文"
                              className="p-1.5 rounded-md text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Source Speech */}
                      <p
                        dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                        className="text-sm sm:text-[15px] leading-relaxed text-[var(--nh-ink-muted)] mb-1.5"
                      >
                        {seg.sourceText}
                      </p>

                      {/* Centered High-Contrast Translated Caption */}
                      <p
                        dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                        className="text-xl sm:text-2xl font-semibold leading-snug tracking-tight text-[var(--nh-ink)]"
                      >
                        {isPartial && seg.stablePrefix ? (
                          <>
                            <span>{seg.stablePrefix}</span>
                            <span className="text-[var(--nh-ink-subtle)] font-normal">
                              {seg.draftSuffix}
                            </span>
                          </>
                        ) : (
                          <span className={isPartial ? 'text-[var(--nh-ink-muted)]' : ''}>
                            {seg.translatedText || '正在同步语义译出…'}
                          </span>
                        )}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Quick Rapid Tagging Strip for latest utterance */}
            {latestFinalId && (
              <div className="mt-4 pt-3 border-t border-[var(--nh-border)] flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'highlight')}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                  >
                    划重点
                  </button>
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'question')}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                  >
                    记问答
                  </button>
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'action')}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                  >
                    {subMode === 'classroom' ? '记课后作业' : '记决议待办'}
                  </button>
                </div>
                <span className="text-[var(--nh-ink-muted)] nh-mono">
                  共 {segments.length} 段
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Right Knowledge Drawer */}
        {drawerOpen && (
          <aside className="w-full sm:w-88 shrink-0 border-l border-[var(--nh-border)] bg-[var(--nh-surface)] flex flex-col overflow-hidden">
            <div className="p-2.5 border-b border-[var(--nh-border)] flex items-center gap-1">
              {[
                { id: 'outline' as const, label: '实时大纲', icon: Cpu },
                { id: 'glossary' as const, label: `术语 (${glossary.length})`, icon: BookOpen },
                { id: 'ask' as const, label: '向本场提问', icon: MessageSquare },
              ].map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className={`flex-1 min-h-[34px] px-2 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
                      drawerTab === tab.id
                        ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]'
                        : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {drawerTab === 'outline' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">动态知识脉络</span>
                    <button
                      type="button"
                      onClick={onRefreshOutline}
                      disabled={evolvingOutline || segments.length === 0}
                      className="text-xs text-[var(--nh-signal)] hover:underline disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {evolvingOutline && <Loader2 className="w-3 h-3 animate-spin" />}
                      立即刷新提炼
                    </button>
                  </div>
                  {rollingSummary && (
                    <p className="text-xs leading-relaxed text-[var(--nh-ink-muted)] pb-3 border-b border-[var(--nh-border)]">
                      {rollingSummary}
                    </p>
                  )}
                  {outlinePoints.length === 0 ? (
                    <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                      开讲后系统每沉淀数句即自动提炼主题大纲与核心考点，也可随时点击“立即刷新提炼”。
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {outlinePoints.map((pt, i) => (
                        <div key={i} className="space-y-0.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xs font-semibold">
                              {pt.isExamFocus && <span className="text-[var(--nh-signal)] mr-1">★</span>}
                              {pt.heading}
                            </span>
                            <span className="nh-mono text-[11px] text-[var(--nh-ink-subtle)] shrink-0">
                              {pt.timeLabel}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                            {pt.detail}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {drawerTab === 'glossary' && (
                <>
                  <p className="text-xs text-[var(--nh-ink-muted)] leading-relaxed">
                    自学习术语库会实时反哺给听写与同声翻译模型，听得越久专业词汇越精准。
                  </p>
                  <form onSubmit={handleTermSubmit} className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={termSrc}
                        onChange={(e) => setTermSrc(e.target.value)}
                        placeholder="外语原词"
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] focus:border-[var(--nh-signal)] outline-none"
                      />
                      <input
                        type="text"
                        value={termTgt}
                        onChange={(e) => setTermTgt(e.target.value)}
                        placeholder="精准中文译法"
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] focus:border-[var(--nh-signal)] outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full min-h-[34px] rounded-lg text-xs font-medium border border-[var(--nh-signal-border)] bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] hover:bg-[var(--nh-signal)] hover:text-[#08090C] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      添加并立即生效
                    </button>
                  </form>
                  <div className="divide-y divide-[var(--nh-border)]">
                    {glossary.map((g, i) => (
                      <div key={`${g.source}-${i}`} className="py-2 text-xs flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{g.source}</span>
                        <span className="text-[var(--nh-signal)]">{g.target}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {drawerTab === 'ask' && (
                <div className="flex flex-col h-full gap-3">
                  <div className="flex-1 space-y-3 overflow-y-auto">
                    {qaHistory.length === 0 ? (
                      <div className="text-xs text-[var(--nh-ink-muted)] space-y-2">
                        <p>基于本场真实语音记录即时发问，回答自动附带精确时间戳。</p>
                        <button
                          type="button"
                          onClick={() => setAskInput('请用三句话总结老师刚才讲的最核心观点')}
                          className="block text-left text-[var(--nh-signal)] hover:underline cursor-pointer"
                        >
                          · 请用三句话总结刚才讲的最核心观点
                        </button>
                        <button
                          type="button"
                          onClick={() => setAskInput('刚才有哪些容易考到的关键概念和公式？')}
                          className="block text-left text-[var(--nh-signal)] hover:underline cursor-pointer"
                        >
                          · 刚才有哪些容易考到的关键概念？
                        </button>
                      </div>
                    ) : (
                      qaHistory.map((item, idx) => (
                        <div key={idx} className="space-y-1.5 text-xs">
                          <div className="font-semibold">问：{item.q}</div>
                          <div className="text-[var(--nh-ink-muted)] leading-relaxed whitespace-pre-wrap">
                            {item.a}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <form onSubmit={handleAsk} className="flex items-center gap-1.5 pt-2 border-t border-[var(--nh-border)]">
                    <input
                      type="text"
                      value={askInput}
                      onChange={(e) => setAskInput(e.target.value)}
                      placeholder="问本堂课/本场会议…"
                      className="flex-1 min-w-0 px-2.5 py-2 text-xs rounded-lg border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] focus:border-[var(--nh-signal)] outline-none"
                    />
                    <button
                      type="submit"
                      disabled={askBusy || !askInput.trim()}
                      className="min-h-[34px] min-w-[34px] rounded-lg bg-[var(--nh-signal)] text-[#08090C] inline-flex items-center justify-center disabled:opacity-45 cursor-pointer"
                    >
                      {askBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    </button>
                  </form>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

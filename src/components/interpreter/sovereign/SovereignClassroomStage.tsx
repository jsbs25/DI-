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
  Sparkles,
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
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Compact Classroom / Meeting Context Bar */}
      <div
        className={`px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
          isDark ? 'border-white/10 bg-[#121419]' : 'border-[#E6E1D8] bg-[#FAF9F6]'
        }`}
      >
        <div className="flex items-center gap-2 flex-wrap">
          {/* Sub-scene Switcher */}
          <div className={`inline-flex p-0.5 rounded-lg ${isDark ? 'bg-white/8' : 'bg-black/5'}`}>
            <button
              type="button"
              onClick={() => onChangeSubMode('classroom')}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                subMode === 'classroom'
                  ? isDark
                    ? 'bg-[#232732] text-white'
                    : 'bg-white text-[#1B1E23] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" />
              大学课堂
            </button>
            <button
              type="button"
              onClick={() => onChangeSubMode('meeting')}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                subMode === 'meeting'
                  ? isDark
                    ? 'bg-[#232732] text-white'
                    : 'bg-white text-[#1B1E23] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              商务会议
            </button>
          </div>

          {/* Active Speaker Role Toggle */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[#6B7280] dark:text-[#9CA3AF] hidden sm:inline">当前发言：</span>
            <button
              type="button"
              onClick={() => onSelectActiveRole(primaryRole)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                activeSpeakerRole === primaryRole
                  ? 'border-[#D94221] bg-[#D94221]/10 text-[#C83E21] dark:text-[#F49A83]'
                  : isDark
                    ? 'border-white/12 text-[#9CA3AF] hover:text-white'
                    : 'border-[#DDD7CD] text-[#4B5563] hover:text-[#1B1E23]'
              }`}
            >
              {primaryRoleLabel}
            </button>
            <button
              type="button"
              onClick={() => onSelectActiveRole(secondaryRole)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                activeSpeakerRole === secondaryRole
                  ? 'border-[#D94221] bg-[#D94221]/10 text-[#C83E21] dark:text-[#F49A83]'
                  : isDark
                    ? 'border-white/12 text-[#9CA3AF] hover:text-white'
                    : 'border-[#DDD7CD] text-[#4B5563] hover:text-[#1B1E23]'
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
            className={`hidden md:block w-52 px-3 py-1.5 text-xs rounded-lg border outline-none transition-colors ${
              isDark
                ? 'bg-[#1A1D24] border-white/10 text-white placeholder:text-[#6B7280] focus:border-[#D94221]'
                : 'bg-white border-[#DFDAD0] text-[#1B1E23] placeholder:text-[#9CA3AF] focus:border-[#D94221]'
            }`}
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              drawerOpen
                ? 'border-[#D94221] text-[#C83E21] dark:text-[#F49A83]'
                : isDark
                  ? 'border-white/12 text-[#D1D5DB] hover:bg-white/5'
                  : 'border-[#DDD7CD] text-[#2B303A] hover:bg-black/5'
            }`}
          >
            {drawerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
            实时脉络{outlinePoints.length > 0 ? ` (${outlinePoints.length})` : ''}
          </button>

          <button
            type="button"
            onClick={onOpenDossier}
            disabled={segments.length === 0}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#D94221] hover:bg-[#C23819] text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-45"
          >
            <FileText className="w-3.5 h-3.5" />
            整理出版级 PDF
          </button>
        </div>
      </div>

      {/* Main Split: Centered Large Bilingual Captions + Optional Collapsible Knowledge Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div ref={scrollRef} className="flex-1 min-w-0 overflow-y-auto px-4 sm:px-8 py-6">
          <div className="max-w-3xl mx-auto">
            {allItems.length === 0 ? (
              <div className="py-16 sm:py-24 text-center space-y-3">
                <div className="text-xs font-semibold tracking-wider text-[#D94221]">
                  {subMode === 'classroom' ? '课堂沉浸同传与知识重构' : '高层会议同传与决议追踪'}
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                  {subMode === 'classroom'
                    ? '听懂每一句外语授课，下课即得出版级讲义'
                    : '精准捕捉每位发言人要点，会后一键生成精编纪要'}
                </h2>
                <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] max-w-xl mx-auto leading-relaxed">
                  支持全球多语种自动识别、{primaryRoleLabel}与{secondaryRoleLabel}角色实时区分、专业术语自学习沉淀，以及思维导图与随堂自测 PDF 合成。
                </p>
                {isRecording && (
                  <p className="text-xs text-[#D94221] pt-2">正在敏锐拾音中，请主讲人开始发言…</p>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E8E4DC] dark:divide-white/8">
                {allItems.map((seg) => {
                  const isPartial = seg.status === 'partial';
                  const isTeacher = seg.speakerRole === 'teacher' || seg.speakerRole === 'host';
                  return (
                    <article
                      key={seg.id}
                      className={`py-5 first:pt-1 transition-opacity ${
                        seg.bookmarkKind === 'highlight'
                          ? isDark
                            ? 'bg-[#D94221]/6 -mx-3 px-3 rounded-xl'
                            : 'bg-[#FDF6F3] -mx-3 px-3 rounded-xl'
                          : ''
                      }`}
                    >
                      {/* Unboxed Metadata Line */}
                      <div className="flex items-center justify-between gap-3 mb-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={() => !isPartial && onToggleSegmentRole(seg.id)}
                            title="点击切换主讲/互动角色"
                            className={`font-semibold transition-colors whitespace-nowrap ${
                              isTeacher
                                ? 'text-[#C83E21] dark:text-[#F49A83]'
                                : 'text-[#2B5B84] dark:text-[#93C5FD]'
                            }`}
                          >
                            {seg.speakerLabel}
                          </button>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatMmSs(seg.startMs)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{findLangLabel(seg.sourceLanguage)}</span>
                          {seg.bookmarkKind && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#D94221] font-medium">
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
                              className={`p-1.5 rounded-md transition-colors ${
                                seg.bookmarkKind === 'highlight'
                                  ? 'text-[#D94221]'
                                  : 'text-[#8C93A0] hover:text-[#1B1E23] dark:hover:text-white'
                              }`}
                            >
                              <Bookmark className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onBookmarkSegment(seg.id, 'question')}
                              title="标记为师生问答 / 关键提问"
                              className={`p-1.5 rounded-md transition-colors ${
                                seg.bookmarkKind === 'question'
                                  ? 'text-[#D94221]'
                                  : 'text-[#8C93A0] hover:text-[#1B1E23] dark:hover:text-white'
                              }`}
                            >
                              <HelpCircle className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSpeakSegment(seg)}
                              title="朗读本句译文"
                              className="p-1.5 rounded-md text-[#8C93A0] hover:text-[#1B1E23] dark:hover:text-white transition-colors"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Source Speech */}
                      <p
                        dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                        className="text-sm sm:text-[15px] leading-relaxed text-[#5C6370] dark:text-[#9CA3AF] mb-1.5"
                      >
                        {seg.sourceText}
                      </p>

                      {/* Centered High-Contrast Translated Caption with LocalAgreement-2 Rendering */}
                      <p
                        dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                        className="text-xl sm:text-2xl font-semibold leading-snug tracking-tight"
                      >
                        {isPartial && seg.stablePrefix ? (
                          <>
                            <span>{seg.stablePrefix}</span>
                            <span className="text-[#8B929E] dark:text-[#6B7280] font-normal">
                              {seg.draftSuffix}
                            </span>
                          </>
                        ) : (
                          <span className={isPartial ? 'text-[#737A87] dark:text-[#9CA3AF]' : ''}>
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
              <div className="mt-4 pt-3 border-t border-[#E8E4DC] dark:border-white/8 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'highlight')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg border transition-colors ${
                      isDark
                        ? 'border-white/12 hover:bg-white/5 text-[#E5E7EB]'
                        : 'border-[#DDD7CD] hover:bg-black/5 text-[#1B1E23]'
                    }`}
                  >
                    划重点
                  </button>
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'question')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg border transition-colors ${
                      isDark
                        ? 'border-white/12 hover:bg-white/5 text-[#E5E7EB]'
                        : 'border-[#DDD7CD] hover:bg-black/5 text-[#1B1E23]'
                    }`}
                  >
                    记问答
                  </button>
                  <button
                    type="button"
                    onClick={() => onBookmarkSegment(latestFinalId, 'action')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg border transition-colors ${
                      isDark
                        ? 'border-white/12 hover:bg-white/5 text-[#E5E7EB]'
                        : 'border-[#DDD7CD] hover:bg-black/5 text-[#1B1E23]'
                    }`}
                  >
                    {subMode === 'classroom' ? '记课后作业' : '记决议待办'}
                  </button>
                </div>
                <span className="text-[#6B7280] font-mono tabular-nums">
                  共 {segments.length} 段
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Right Knowledge Drawer (Live Outline + Self-Learned Glossary + Ask Class) */}
        {drawerOpen && (
          <aside
            className={`w-full sm:w-88 shrink-0 border-l flex flex-col overflow-hidden ${
              isDark ? 'border-white/10 bg-[#121419]' : 'border-[#E3DED5] bg-white'
            }`}
          >
            <div className="p-2.5 border-b border-[#E8E4DC] dark:border-white/10 flex items-center gap-1">
              {[
                { id: 'outline' as const, label: '实时大纲', icon: Sparkles },
                { id: 'glossary' as const, label: `术语 (${glossary.length})`, icon: BookOpen },
                { id: 'ask' as const, label: '向本场提问', icon: MessageSquare },
              ].map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className={`flex-1 min-h-[36px] px-2 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                      drawerTab === tab.id
                        ? isDark
                          ? 'bg-[#232732] text-white'
                          : 'bg-[#F3EFE7] text-[#1B1E23]'
                        : 'text-[#6B7280] dark:text-[#9CA3AF]'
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
                      className="text-xs text-[#D94221] hover:underline disabled:opacity-45 inline-flex items-center gap-1"
                    >
                      {evolvingOutline && <Loader2 className="w-3 h-3 animate-spin" />}
                      立即刷新提炼
                    </button>
                  </div>
                  {rollingSummary && (
                    <p className="text-xs leading-relaxed text-[#4B5563] dark:text-[#CBD5E1] pb-3 border-b border-[#ECE8DF] dark:border-white/10">
                      {rollingSummary}
                    </p>
                  )}
                  {outlinePoints.length === 0 ? (
                    <p className="text-xs text-[#6B7280] leading-relaxed">
                      开讲后系统每沉淀数句即自动提炼主题大纲与核心考点，也可随时点击“立即刷新提炼”。
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {outlinePoints.map((pt, i) => (
                        <div key={i} className="space-y-0.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xs font-semibold">
                              {pt.isExamFocus && <span className="text-[#D94221] mr-1">★</span>}
                              {pt.heading}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#7A818E] shrink-0">
                              {pt.timeLabel}
                            </span>
                          </div>
                          <p className="text-xs text-[#5C6370] dark:text-[#9CA3AF] leading-relaxed">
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
                  <p className="text-xs text-[#6B7280] leading-relaxed">
                    自学习术语库会实时反哺给听写与同声翻译模型，听得越久专业词汇越精准。
                  </p>
                  <form onSubmit={handleTermSubmit} className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={termSrc}
                        onChange={(e) => setTermSrc(e.target.value)}
                        placeholder="外语原词"
                        className={`px-2.5 py-1.5 text-xs rounded-lg border outline-none ${
                          isDark
                            ? 'bg-[#1A1D24] border-white/12 text-white'
                            : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#1B1E23]'
                        }`}
                      />
                      <input
                        type="text"
                        value={termTgt}
                        onChange={(e) => setTermTgt(e.target.value)}
                        placeholder="精准中文译法"
                        className={`px-2.5 py-1.5 text-xs rounded-lg border outline-none ${
                          isDark
                            ? 'bg-[#1A1D24] border-white/12 text-white'
                            : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#1B1E23]'
                        }`}
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full min-h-[36px] rounded-lg text-xs font-medium border border-[#D94221]/40 text-[#C83E21] hover:bg-[#D94221]/10 inline-flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      添加并立即生效
                    </button>
                  </form>
                  <div className="divide-y divide-[#ECE8DF] dark:divide-white/10">
                    {glossary.map((g, i) => (
                      <div key={`${g.source}-${i}`} className="py-2 text-xs flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{g.source}</span>
                        <span className="text-[#C83E21] dark:text-[#F49A83]">{g.target}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {drawerTab === 'ask' && (
                <div className="flex flex-col h-full gap-3">
                  <div className="flex-1 space-y-3 overflow-y-auto">
                    {qaHistory.length === 0 ? (
                      <div className="text-xs text-[#6B7280] space-y-2">
                        <p>基于本场真实语音记录即时发问，回答自动附带精确时间戳。</p>
                        <button
                          type="button"
                          onClick={() => setAskInput('请用三句话总结老师刚才讲的最核心观点')}
                          className="block text-left text-[#C83E21] hover:underline"
                        >
                          · 请用三句话总结刚才讲的最核心观点
                        </button>
                        <button
                          type="button"
                          onClick={() => setAskInput('刚才有哪些容易考到的关键概念和公式？')}
                          className="block text-left text-[#C83E21] hover:underline"
                        >
                          · 刚才有哪些容易考到的关键概念？
                        </button>
                      </div>
                    ) : (
                      qaHistory.map((item, idx) => (
                        <div key={idx} className="space-y-1.5 text-xs">
                          <div className="font-semibold">问：{item.q}</div>
                          <div className="text-[#3C424D] dark:text-[#CBD5E1] leading-relaxed whitespace-pre-wrap">
                            {item.a}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <form onSubmit={handleAsk} className="flex items-center gap-1.5 pt-2 border-t border-[#ECE8DF] dark:border-white/10">
                    <input
                      type="text"
                      value={askInput}
                      onChange={(e) => setAskInput(e.target.value)}
                      placeholder="问本堂课/本场会议…"
                      className={`flex-1 min-w-0 px-2.5 py-2 text-xs rounded-lg border outline-none ${
                        isDark
                          ? 'bg-[#1A1D24] border-white/12 text-white'
                          : 'bg-[#FAF9F6] border-[#DFDAD0] text-[#1B1E23]'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={askBusy || !askInput.trim()}
                      className="min-h-[36px] min-w-[36px] rounded-lg bg-[#D94221] text-white inline-flex items-center justify-center disabled:opacity-45"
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

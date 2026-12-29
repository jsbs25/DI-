// ONE LIBRARY INTELLIGENCE —— 研究室（跨书研究：建主题 / 选书 / 任务进度 / 四栏报告 / 追问）
// 接入说明：将来在 LibraryIntelHome 的 onOpenResearch 处或图书馆「研究」页签挂载；
// 任务经服务端 Agent Runtime 后台运行（可暂停/恢复/取消），本面板轮询 /research/:id 呈现进度，
// 关页面不影响任务（服务端续跑）。报告严格四栏区分：原文事实 / 作者观点 / AI 分析 / 未证实推论，
// 每条带 Citation；无依据时服务端返回 noEvidence，前端原样呈现诚实提示，不编造结论。
// RTL：主题、摘录、回答为阿拉伯语时自动 dir=rtl。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, FlaskConical, Loader2, Pause, Play, Send, Square, X } from 'lucide-react';
import {
  ARABIC_TEXT_CLASS,
  errorMessage,
  formatCitationLine,
  formatDateTime,
  isRtlText,
  libraryIntelApi,
  type Citation,
  type LibDocument,
  type LibResearch,
  type ResearchReportSection,
  type ResearchStatus,
} from './api.ts';

export interface ResearchRoomProps {
  /** 打开时直达某个研究（可选） */
  researchId?: string;
  onClose?: () => void;
  onOpenDoc?: (docId: string, locator?: Record<string, unknown>) => void;
  theme?: 'light' | 'dark';
}

const STATUS_LABEL: Record<ResearchStatus, string> = {
  queued: '排队中',
  running: '研究中',
  paused: '已暂停',
  done: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const REPORT_COLUMNS: { key: 'facts' | 'opinions' | 'analysis' | 'inferences'; label: string; hint: string; cls: string }[] = [
  { key: 'facts', label: '原文事实', hint: '书中明文记载', cls: 'text-[var(--i2-brand)] dark:text-[#C6CCD5]' },
  { key: 'opinions', label: '作者观点', hint: '作者的主张与判断', cls: 'text-[var(--i2-text-secondary)]' },
  { key: 'analysis', label: 'AI 分析', hint: '基于原文的归纳比较', cls: 'text-[var(--i2-success)]' },
  { key: 'inferences', label: '未证实推论', hint: '尚无原文直接证据，仅供参考', cls: 'text-[var(--i2-warning)] dark:text-[var(--i2-warning)]' },
];

function CitationList({ citations, onOpenDoc }: { citations: Citation[]; onOpenDoc?: ResearchRoomProps['onOpenDoc'] }) {
  if (citations.length === 0) return null;
  return (
    <div className="mt-2 space-y-1.5">
      {citations.map((c, i) => {
        const rtl = isRtlText(c.quote);
        return (
          <figure key={`${c.chunkId ?? c.docId}-${i}`} className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-grouped)]/80 p-2.5 dark:border-[var(--i2-border)]">
            <figcaption className="text-[11px] font-medium text-[var(--i2-brand)] dark:text-[#C6CCD5]">{formatCitationLine(c)}</figcaption>
            <blockquote dir={rtl ? 'rtl' : 'ltr'} className={`mt-1 line-clamp-3 text-[12px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)] ${rtl ? ARABIC_TEXT_CLASS : ''}`}>
              「{c.quote}」
            </blockquote>
            {onOpenDoc && (
              <button
                type="button"
                onClick={() =>
                  onOpenDoc(c.docId, {
                    chapterId: c.chapterId,
                    chapterTitle: c.chapterTitle,
                    page: c.page,
                    quote: c.quote,
                    charStart: c.charStart,
                  })
                }
                className="mt-1 text-[11px] font-medium text-[var(--i2-brand)] underline-offset-2 hover:underline dark:text-[#C6CCD5]"
              >
                打开原书
              </button>
            )}
          </figure>
        );
      })}
    </div>
  );
}

function SectionBlock({ section, onOpenDoc }: { section: ResearchReportSection; onOpenDoc?: ResearchRoomProps['onOpenDoc'] }) {
  const rtl = isRtlText(section.body);
  return (
    <div className="rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3 dark:border-[var(--i2-border)]">
      {section.title && <h4 className="text-[13px] font-semibold">{section.title}</h4>}
      <p dir={rtl ? 'rtl' : 'ltr'} className={`mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)] ${rtl ? ARABIC_TEXT_CLASS : ''}`}>
        {section.body}
      </p>
      <CitationList citations={section.citations} onOpenDoc={onOpenDoc} />
    </div>
  );
}

export const ResearchRoom: React.FC<ResearchRoomProps> = ({ researchId, onClose, onOpenDoc, theme = 'light' }) => {
  const [docs, setDocs] = useState<LibDocument[]>([]);
  const [list, setList] = useState<LibResearch[]>([]);
  const [topic, setTopic] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<LibResearch | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [followUps, setFollowUps] = useState<{ question: string; answer: string; citations: Citation[]; noEvidence?: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pollTimer = useRef<number>(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [docRes, researchRes] = await Promise.all([libraryIntelApi.listDocs({ pageSize: 60 }), libraryIntelApi.listResearch()]);
      setDocs(docRes.items);
      setList(researchRes.items);
      setError(null);
      if (researchId) {
        const one = await libraryIntelApi.getResearch(researchId);
        setCurrent(one);
        setFollowUps(one.followUps ?? []);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [researchId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 任务进度轮询：仅当当前研究在跑/排队时每 4 秒刷新一次
  useEffect(() => {
    window.clearInterval(pollTimer.current);
    if (!current || (current.status !== 'running' && current.status !== 'queued')) return;
    pollTimer.current = window.setInterval(async () => {
      try {
        const fresh = await libraryIntelApi.getResearch(current.id);
        setCurrent(fresh);
        setFollowUps(fresh.followUps ?? []);
        setList((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
      } catch {
        /* 轮询失败静默，下轮再试 */
      }
    }, 4000);
    return () => window.clearInterval(pollTimer.current);
  }, [current?.id, current?.status]);

  const toggleDoc = (id: string) => {
    setSelectedDocs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const create = async () => {
    if (!topic.trim()) {
      setNotice('先写下研究主题。');
      return;
    }
    if (selectedDocs.size === 0) {
      setNotice('至少选一本书。');
      return;
    }
    setBusy(true);
    try {
      const created = await libraryIntelApi.createResearch(topic.trim(), Array.from(selectedDocs));
      setCurrent(created);
      setFollowUps([]);
      setList((prev) => [created, ...prev]);
      setNotice('研究已开始，在后台运行，关页面也会继续。');
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const control = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!current) return;
    setBusy(true);
    try {
      const updated =
        action === 'pause'
          ? await libraryIntelApi.pauseResearch(current.id)
          : action === 'resume'
            ? await libraryIntelApi.resumeResearch(current.id)
            : await libraryIntelApi.cancelResearch(current.id);
      setCurrent(updated);
      setList((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openResearch = async (id: string) => {
    try {
      const one = await libraryIntelApi.getResearch(id);
      setCurrent(one);
      setFollowUps(one.followUps ?? []);
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const askFollowUp = async () => {
    if (!current || !followUp.trim() || busy) return;
    const q = followUp.trim();
    setBusy(true);
    try {
      const res = await libraryIntelApi.followUpResearch(current.id, q);
      setFollowUps((prev) => [...prev, { question: q, answer: res.answer, citations: res.citations, noEvidence: res.noEvidence }]);
      setFollowUp('');
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const surface = theme === 'dark' ? 'bg-[#14110C] text-[#F5F3EE]' : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';
  const card = 'i2-card';
  const muted = 'text-[var(--i2-text-tertiary)]';
  const running = current && (current.status === 'running' || current.status === 'queued');

  return (
    <div className={`min-h-full ${surface}`}>
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6">
        <header className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">研究室</h1>
            <p className={`mt-0.5 text-[13px] ${muted}`}>选几本书，围绕一个主题跨书比较，得出带出处的报告。</p>
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="关闭" className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] p-1.5 dark:border-[var(--i2-border)]">
              <X className="h-4 w-4" />
            </button>
          )}
        </header>

        {error && <p className="mb-4 rounded-lg border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-4 py-3 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">{error}</p>}
        {notice && (
          <p className="mb-4 flex items-center justify-between rounded-lg border border-[var(--i2-brand)]/25 bg-[var(--i2-brand-soft)] px-4 py-3 text-[13px] text-[var(--i2-brand)] dark:border-[var(--i2-brand)]/20 dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
            {notice}
            <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}>
              <X className="h-4 w-4" />
            </button>
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
          {/* 左：新建 + 历史 */}
          <div className="space-y-4">
            <section className={`${card} p-4`} aria-label="新建研究">
              <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">
                <FlaskConical className="h-4 w-4 text-[var(--i2-brand)]" /> 新建研究
              </h2>
              <input
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="研究主题，如：比较三本书对「正义」的论述"
                className="mt-3 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-3 py-2.5 text-[14px] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]"
              />
              <p className={`mt-3 text-[12px] font-medium ${muted}`}>选择书籍（可多选，已选 {selectedDocs.size}）</p>
              <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {loading ? (
                  <p className="flex items-center gap-2 py-4 text-[13px] text-[var(--i2-text-tertiary)]">
                    <Loader2 className="h-4 w-4 animate-spin" /> 加载书架…
                  </p>
                ) : docs.length === 0 ? (
                  <p className={`py-3 text-[13px] ${muted}`}>书架里还没有书。</p>
                ) : (
                  docs.map((d) => {
                    const picked = selectedDocs.has(d.id);
                    return (
                      <button key={d.id} type="button" onClick={() => toggleDoc(d.id)} className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-[13px] transition ${picked ? 'border-[var(--i2-brand)]/50 bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]' : 'border-[var(--i2-border)] dark:border-[var(--i2-border)]'}`} aria-pressed={picked}>
                        <span className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border ${picked ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'border-[var(--i2-border-strong)] dark:border-[var(--i2-border-strong)]'}`} style={{ height: 18, width: 18 }}>
                          {picked && <Check className="h-3 w-3" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{d.title}</span>
                        <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-tertiary)]" />
                      </button>
                    );
                  })
                )}
              </div>
              <button type="button" disabled={busy} onClick={() => void create()} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--i2-brand)] py-2.5 text-[14px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} 开始研究
              </button>
            </section>

            <section className={`${card} p-4`} aria-label="研究历史">
              <h2 className="text-[14px] font-semibold">研究历史</h2>
              {list.length === 0 ? (
                <p className={`mt-2 text-[13px] ${muted}`}>暂无研究记录。</p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {list.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => void openResearch(r.id)} className={`w-full rounded-xl px-3 py-2 text-left text-[13px] transition ${current?.id === r.id ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]' : 'hover:bg-[var(--i2-surface-grouped)]'}`}>
                        <span className="block truncate font-medium">{r.topic}</span>
                        <span className={`mt-0.5 block text-[11px] ${muted}`}>
                          {STATUS_LABEL[r.status]} · {formatDateTime(r.updatedAt)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* 右：当前研究 */}
          <section className={`${card} p-4 sm:p-5`} aria-label="研究详情">
            {!current ? (
              <div className="py-16 text-center">
                <FlaskConical className="mx-auto h-9 w-9 text-[var(--i2-text-tertiary)]" />
                <p className="mt-3 text-[15px] font-medium">还没有打开的研究</p>
                <p className={`mt-1 text-[13px] ${muted}`}>在左侧新建一个，或从历史里打开。</p>
              </div>
            ) : (
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 dir={isRtlText(current.topic) ? 'rtl' : 'ltr'} className={`text-[17px] font-semibold ${isRtlText(current.topic) ? ARABIC_TEXT_CLASS : ''}`}>
                      {current.topic}
                    </h2>
                    <p className={`mt-1 text-[12px] ${muted}`}>
                      {STATUS_LABEL[current.status]} · 涉及 {current.docIds.length} 本书 · {formatDateTime(current.updatedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {running && (
                      <button type="button" disabled={busy} onClick={() => void control('pause')} className="flex items-center gap-1 rounded-full bg-[rgba(176,122,46,0.08)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-warning)] dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)] disabled:opacity-40">
                        <Pause className="h-3.5 w-3.5" /> 暂停
                      </button>
                    )}
                    {current.status === 'paused' && (
                      <button type="button" disabled={busy} onClick={() => void control('resume')} className="flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5] disabled:opacity-40">
                        <Play className="h-3.5 w-3.5" /> 恢复
                      </button>
                    )}
                    {(running || current.status === 'paused') && (
                      <button type="button" disabled={busy} onClick={() => void control('cancel')} className="flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5] disabled:opacity-40">
                        <Square className="h-3.5 w-3.5" /> 取消
                      </button>
                    )}
                  </div>
                </div>

                {(running || current.status === 'paused') && (
                  <div className="mt-4">
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--i2-fill)]">
                      <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${Math.max(2, Math.min(100, current.progress ?? 0)) / 100})` }} />
                    </div>
                    <p className={`mt-1.5 text-[12px] ${muted}`}>
                      {current.status === 'paused' ? '已暂停，可随时恢复。' : '正在后台研究，关页面也会继续…'}
                    </p>
                    {current.plan && current.plan.length > 0 && (
                      <ol className={`mt-2 list-decimal space-y-1 pl-5 text-[13px] ${muted}`}>
                        {current.plan.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}

                {current.status === 'failed' && (
                  <p className="mt-4 rounded-xl border border-red-200 bg-[var(--i2-brand-soft)] px-3 py-2.5 text-[13px] text-[var(--i2-brand)] dark:border-red-500/20 dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
                    研究失败{current.error ? `：${current.error}` : ''}，可重新新建研究再试。
                  </p>
                )}

                {current.status === 'done' && current.report && (
                  <div className="mt-5 space-y-6">
                    {REPORT_COLUMNS.map((col) => {
                      const sections = current.report![col.key];
                      return (
                        <div key={col.key}>
                          <h3 className={`text-[14px] font-semibold ${col.cls}`}>
                            {col.label}
                            <span className={`ml-2 text-[11px] font-normal ${muted}`}>{col.hint}</span>
                          </h3>
                          {sections.length === 0 ? (
                            <p className={`mt-2 text-[13px] ${muted}`}>本栏暂无内容。</p>
                          ) : (
                            <div className="mt-2 space-y-2.5">
                              {sections.map((s, i) => (
                                <SectionBlock key={i} section={s} onOpenDoc={onOpenDoc} />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {current.status === 'done' && (
                  <div className="mt-6 border-t border-[var(--i2-separator)] pt-4 dark:border-[var(--i2-border)]">
                    <h3 className="text-[14px] font-semibold">继续追问</h3>
                    {followUps.length > 0 && (
                      <div className="mt-3 space-y-3">
                        {followUps.map((f, i) => (
                          <div key={i}>
                            <p className="text-[13px] font-medium">问：{f.question}</p>
                            {f.noEvidence ? (
                              <p className="mt-1 rounded-xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-3 py-2 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">{f.answer || '所选书中未找到相关依据。'}</p>
                            ) : (
                              <p dir={isRtlText(f.answer) ? 'rtl' : 'ltr'} className={`mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-secondary)] ${isRtlText(f.answer) ? ARABIC_TEXT_CLASS : ''}`}>
                                {f.answer}
                              </p>
                            )}
                            <CitationList citations={f.citations} onOpenDoc={onOpenDoc} />
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex gap-2">
                      <input
                        value={followUp}
                        onChange={(e) => setFollowUp(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && void askFollowUp()}
                        placeholder="就这份报告继续问…"
                        className="flex-1 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-4 py-2.5 text-[14px] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]"
                      />
                      <button type="button" disabled={busy || !followUp.trim()} onClick={() => void askFollowUp()} className="flex items-center gap-1 rounded-full bg-[var(--i2-brand)] px-4 py-2.5 text-[13px] font-medium text-[var(--i2-on-brand)] disabled:opacity-40">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} 追问
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default ResearchRoom;

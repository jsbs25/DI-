/**
 * ONE 3.0 — Research Studio (Quiet Intelligence)
 * Real web search, safe public URL reading/extraction, source verification,
 * structured citation-backed report synthesis, and 1-click Save to Library
 * with automatic Knowledge Graph linking.
 */

import React, { useEffect, useState } from 'react';
import {
  BookPlus,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  oneCoreBus,
  recordPerfMetric,
  type ResearchReport,
} from '../../core/unifiedCore.ts';

interface OneResearchStudioProps {
  lang: Language;
  authenticated: boolean;
  onOpenBook?: (bookId: string) => void;
  onBack?: () => void;
}

export const OneResearchStudio: React.FC<OneResearchStudioProps> = ({
  lang,
  authenticated,
  onOpenBook,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  const [query, setQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [running, setRunning] = useState(false);
  const [extractingUrl, setExtractingUrl] = useState(false);
  const [savingBookId, setSavingBookId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);

  const [reports, setReports] = useState<ResearchReport[]>([]);
  const [activeReport, setActiveReport] = useState<ResearchReport | null>(null);
  const [extractedDoc, setExtractedDoc] = useState<{
    url: string;
    title: string;
    author: string;
    readTime: string;
    wordCount: number;
    content: string;
  } | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let alive = true;
    fetch('/api/unified/research/reports', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !Array.isArray(d?.reports)) return;
        setReports(d.reports);
        if (d.reports.length > 0 && !activeReport) {
          setActiveReport(d.reports[0]);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [authenticated]);

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQuery = query.trim();
    const cleanUrl = urlInput.trim();
    if (!cleanQuery && !cleanUrl) return;
    setRunning(true);
    setError(null);
    setExtractedDoc(null);
    const started = performance.now();
    try {
      const res = await fetch('/api/unified/research/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: cleanQuery,
          urls: cleanUrl ? [cleanUrl] : [],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.report) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      const elapsed = Number(data.elapsedMs || performance.now() - started);
      setLastElapsedMs(Math.round(elapsed));
      recordPerfMetric('research.run', elapsed, false);
      const rep = data.report as ResearchReport;
      setActiveReport(rep);
      setReports((prev) => [rep, ...prev.filter((r) => r.id !== rep.id)]);
    } catch (err: any) {
      setError(err?.message || (isZh ? '研究执行失败，请检查查询或链接' : 'Research failed'));
    } finally {
      setRunning(false);
    }
  };

  const handleExtractSingleUrl = async () => {
    const cleanUrl = urlInput.trim();
    if (!cleanUrl || extractingUrl) return;
    setExtractingUrl(true);
    setError(null);
    try {
      const res = await fetch('/api/unified/research/extract-url', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.page) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setExtractedDoc(data.page);
    } catch (err: any) {
      setError(err?.message || (isZh ? '网页正文提取失败' : 'URL extraction failed'));
    } finally {
      setExtractingUrl(false);
    }
  };

  const handleSaveToLibrary = async (report: ResearchReport) => {
    if (!authenticated) {
      setError(isZh ? '请先登录后再将研究报告保存到个人书库。' : 'Please sign in to save reports to your Library.');
      return;
    }
    setSavingBookId(report.id);
    setError(null);
    try {
      const res = await fetch(`/api/unified/research/reports/${encodeURIComponent(report.id)}/save-to-library`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.bookId) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      const updatedReport: ResearchReport = { ...report, savedBookId: data.bookId };
      setActiveReport(updatedReport);
      setReports((prev) => prev.map((r) => (r.id === report.id ? updatedReport : r)));
      oneCoreBus.emit('one:research:saved', {
        reportId: report.id,
        bookId: data.bookId,
        title: report.title,
      });
    } catch (err: any) {
      setError(err?.message || (isZh ? '保存到书库失败' : 'Failed to save to Library'));
    } finally {
      setSavingBookId(null);
    }
  };

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-[calc(100dvh-var(--one-topbar-h))] w-full bg-[var(--qi-bg)] text-[var(--qi-ink)]"
    >
      <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Top Editorial Header */}
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--qi-border)] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--qi-bronze)]">
              <Compass className="h-3.5 w-3.5" />
              <span>{isZh ? 'ONE 研究中心' : isAr ? 'مركز أبحاث ONE' : 'ONE Research Studio'}</span>
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--qi-ink)]">
              {isZh ? '网页检索、来源验证与研究报告' : isAr ? 'البحث والتحقق من المصادر والتقارير' : 'Web Search, Source Verification & Synthesis'}
            </h1>
          </div>
          <div className="text-xs text-[var(--qi-ink-muted)] qi-tabular">
            {lastElapsedMs !== null && (
              <span>
                {isZh ? `最近耗时 ${lastElapsedMs}ms` : `Last run ${lastElapsedMs}ms`} ·{' '}
              </span>
            )}
            <span>
              {isZh ? `${reports.length} 份已存档报告` : `${reports.length} archived reports`}
            </span>
          </div>
        </header>

        {/* Search & Safe URL Input Bar */}
        <form onSubmit={handleRunResearch} className="qi-card p-4 sm:p-5 space-y-3">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--qi-ink-subtle)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isZh
                    ? '输入研究主题，例如：约旦阿拉伯语与现代标准阿拉伯语的动词形态差异'
                    : isAr
                      ? 'أدخل موضوع البحث للتحقق من المصادر وإعداد تقرير…'
                      : 'Enter a research topic to verify sources and synthesize a report…'
                }
                className="h-11 w-full rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] ps-9 pe-3 text-sm text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)] focus:border-[var(--qi-bronze)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={running || (!query.trim() && !urlInput.trim())}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--qi-bronze)] px-5 text-sm font-medium text-white hover:bg-[var(--qi-bronze-hover)] disabled:opacity-40 transition-colors cursor-pointer"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Compass className="h-4 w-4" />}
              <span>{running ? (isZh ? '验证并生成中…' : 'Researching…') : isZh ? '开始研究' : 'Run Research'}</span>
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qi-ink-subtle)]" />
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={
                  isZh
                    ? '可选：粘贴公开网页 URL（https://...）进行来源验证与正文提取'
                    : 'Optional: paste a public https:// URL for direct extraction & verification'
                }
                className="h-9 w-full rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] ps-9 pe-3 text-xs text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)] focus:border-[var(--qi-bronze)] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleExtractSingleUrl()}
              disabled={extractingUrl || !urlInput.trim()}
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--qi-border-strong)] bg-[var(--qi-surface)] px-3.5 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] disabled:opacity-40 transition-colors cursor-pointer"
            >
              {extractingUrl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
              <span>{isZh ? '仅提取网页正文' : 'Extract Page'}</span>
            </button>
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}
        </form>

        {/* Main 2-Column Reading & Archive Workspace */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Primary Report / Extracted Document */}
          <div className="lg:col-span-8 space-y-5">
            {extractedDoc && (
              <article className="qi-card p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--qi-border)] pb-3">
                  <div>
                    <div className="text-xs font-medium text-[var(--qi-bronze)]">
                      {isZh ? '网页正文提取' : 'Extracted Source Document'}
                    </div>
                    <h2 className="mt-1 text-lg font-semibold text-[var(--qi-ink)]">{extractedDoc.title}</h2>
                    <div className="mt-1 text-xs text-[var(--qi-ink-muted)]">
                      {extractedDoc.author} · {extractedDoc.readTime} · {extractedDoc.wordCount}{' '}
                      {isZh ? '词' : 'words'}
                    </div>
                  </div>
                  <a
                    href={extractedDoc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--qi-bronze)] hover:underline"
                  >
                    <span>{isZh ? '原始来源' : 'Source'}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
                <div className="max-h-[440px] overflow-y-auto whitespace-pre-wrap text-sm leading-7 text-[var(--qi-ink)]">
                  {extractedDoc.content}
                </div>
              </article>
            )}

            {activeReport ? (
              <article className="qi-card p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--qi-border)] pb-4">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-xl font-semibold tracking-tight text-[var(--qi-ink)]">
                      {activeReport.title}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--qi-ink-muted)]">
                      <span>{activeReport.query}</span>
                      <span aria-hidden="true">·</span>
                      <span className="qi-tabular">
                        {activeReport.sources.filter((s) => s.verified).length}/{activeReport.sources.length}{' '}
                        {isZh ? '来源已验证' : 'sources verified'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeReport.savedBookId ? (
                      <button
                        type="button"
                        onClick={() => onOpenBook && onOpenBook(activeReport.savedBookId!)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--qi-bronze)] bg-[var(--qi-bronze-soft)] px-3.5 text-xs font-medium text-[var(--qi-bronze)] cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{isZh ? '已存入图书馆 · 打开阅读' : 'Saved · Open in Library'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSaveToLibrary(activeReport)}
                        disabled={savingBookId === activeReport.id}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--qi-ink)] px-3.5 text-xs font-medium text-[var(--qi-surface)] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
                      >
                        {savingBookId === activeReport.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <BookPlus className="h-3.5 w-3.5" />
                        )}
                        <span>{isZh ? '保存到图书馆' : 'Save to Library'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Executive Summary */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)]">
                    {isZh ? '核心摘要' : 'Executive Summary'}
                  </h3>
                  <p className="text-sm leading-7 text-[var(--qi-ink)]">{activeReport.summary}</p>
                </div>

                {/* Key Findings */}
                {activeReport.keyFindings.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)]">
                      {isZh ? '关键发现' : 'Key Findings'}
                    </h3>
                    <ul className="space-y-1.5 text-sm leading-6 text-[var(--qi-ink)] list-disc ps-5">
                      {activeReport.keyFindings.map((f, idx) => (
                        <li key={idx}>{f}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Detailed Sections */}
                {activeReport.sections.length > 0 && (
                  <div className="space-y-4 pt-2 border-t border-[var(--qi-border)]">
                    {activeReport.sections.map((sec, idx) => (
                      <div key={idx} className="space-y-1.5">
                        <h4 className="text-base font-semibold text-[var(--qi-ink)]">{sec.heading}</h4>
                        <p className="whitespace-pre-wrap text-sm leading-7 text-[var(--qi-ink-muted)]">
                          {sec.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Verified Sources */}
                {activeReport.sources.length > 0 && (
                  <div className="space-y-2.5 pt-4 border-t border-[var(--qi-border)]">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)]">
                      {isZh ? '引用与验证来源' : 'Verified Sources'}
                    </h3>
                    <div className="divide-y divide-[var(--qi-border)] rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)]">
                      {activeReport.sources.map((src, idx) => (
                        <div key={`${src.url}-${idx}`} className="flex items-start justify-between gap-3 px-3.5 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--qi-ink)]">
                              <span className="font-mono text-[var(--qi-bronze)]">[{idx + 1}]</span>
                              <span className="truncate">{src.title}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[var(--qi-ink-muted)]">
                              {src.domain}
                              {' · '}
                              {src.verified ? (
                                <span className="inline-flex items-center gap-0.5 text-[var(--qi-bronze)]">
                                  <ShieldCheck className="h-3 w-3" />
                                  {isZh ? '已抓取验证' : 'Verified'}
                                </span>
                              ) : (
                                <span>{isZh ? '检索摘要' : 'Indexed'}</span>
                              )}
                              {typeof src.extractedChars === 'number' && src.extractedChars > 0
                                ? ` · ${src.extractedChars} chars`
                                : ''}
                            </div>
                            {src.snippet && (
                              <p className="mt-1 line-clamp-2 text-xs text-[var(--qi-ink-muted)]">{src.snippet}</p>
                            )}
                          </div>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 rounded-md p-1.5 text-[var(--qi-ink-muted)] hover:text-[var(--qi-bronze)]"
                            aria-label="Open source"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ) : (
              !extractedDoc && (
                <div className="qi-card p-8 text-center space-y-2">
                  <FileText className="mx-auto h-7 w-7 text-[var(--qi-bronze)]" />
                  <h2 className="text-base font-semibold text-[var(--qi-ink)]">
                    {isZh ? '输入主题或公开链接，开启结构化研究' : 'Start a verified research brief'}
                  </h2>
                  <p className="mx-auto max-w-md text-xs leading-relaxed text-[var(--qi-ink-muted)]">
                    {isZh
                      ? '系统将并发检索公开资料、过滤内网不安全地址、提取正文并综合成带引用的研究报告，支持一键保存到个人图书馆并自动建立知识关联。'
                      : 'Searches public web sources, validates URL safety, extracts full text, synthesizes a cited report, and saves directly into your Library with Knowledge Links.'}
                  </p>
                </div>
              )
            )}
          </div>

          {/* Right Archive Rail */}
          <aside className="lg:col-span-4 space-y-3">
            <div className="qi-card p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[var(--qi-border)] pb-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--qi-ink-muted)]">
                  {isZh ? '历史研究档案' : 'Research Archive'}
                </h3>
                <span className="text-xs qi-tabular text-[var(--qi-ink-subtle)]">{reports.length}</span>
              </div>
              {reports.length === 0 ? (
                <p className="py-4 text-xs text-[var(--qi-ink-muted)]">
                  {authenticated
                    ? isZh
                      ? '暂无历史研究记录。'
                      : 'No archived reports yet.'
                    : isZh
                      ? '登录后可永久保存研究报告并同步到图书馆。'
                      : 'Sign in to archive reports and save them to Library.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {reports.map((rep) => {
                    const active = activeReport?.id === rep.id;
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => setActiveReport(rep)}
                        className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--qi-bronze)] bg-[var(--qi-bronze-soft)]'
                            : 'border-[var(--qi-border)] bg-[var(--qi-surface-warm)] hover:border-[var(--qi-border-strong)]'
                        }`}
                      >
                        <div className="text-xs font-semibold text-[var(--qi-ink)] line-clamp-1">{rep.title}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--qi-ink-muted)]">
                          {rep.sources.length} {isZh ? '来源' : 'sources'}
                          {rep.savedBookId ? (isZh ? ' · 已入书库' : ' · In Library') : ''}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
};

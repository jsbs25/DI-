// ONE LIBRARY INTELLIGENCE —— 智能首页（Quiet Futurism）
// 接入说明：将来在 DigitalLibrary.tsx 顶部或新「智能书库」页签中可选挂载：
//   <LibraryIntelHome onOpenDoc={(docId, locator) => 打开现有阅读器(EpubReader/AppleBookReader/PdfDocumentViewer)}
//                     onOpenResearch={(id) => 跳 ResearchRoom} onOpenStudy={() => 跳 StudyPanel} />
// 开关 ONE_LIBRARY_INTEL 默认关，挂载前由上层判断。移动端优先：单列流、横滑书卡；AI 只以「下一步推荐」
// 一行安静呈现，不常驻占屏。界面中文；书名/摘录若为阿拉伯语自动 RTL。

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  GraduationCap,
  Layers,
  Loader2,
  Microscope,
  ScanText,
  Search,
  SlidersHorizontal,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import {
  errorMessage,
  formatDateTime,
  isRtlLanguageCode,
  isRtlText,
  libraryIntelApi,
  type HomeOverview,
  type LibDocument,
  type ListDocsQuery,
  type ReadingStatus,
} from './api.ts';

export interface LibraryIntelHomeProps {
  /** 打开书：docId + 可选定位（交给现有阅读器恢复进度） */
  onOpenDoc?: (docId: string, locator?: Record<string, unknown>) => void;
  onOpenResearch?: (researchId?: string) => void;
  onOpenStudy?: () => void;
  onOpenKnowledge?: () => void;
  theme?: 'light' | 'dark';
}

const STATUS_TABS: { id: ReadingStatus | 'all'; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'reading', label: '正在阅读' },
  { id: 'want_to_read', label: '想读' },
  { id: 'finished', label: '已读完' },
  { id: 'favorite', label: '收藏' },
];

const STATUS_LABEL: Record<string, string> = {
  reading: '正在阅读',
  want_to_read: '想读',
  finished: '已读完',
  favorite: '收藏',
  none: '未开始',
};

const FORMAT_LABEL: Record<string, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  docx: 'Word',
  md: 'Markdown',
  txt: '文本',
  html: '网页',
  unknown: '未知',
};

const SORT_OPTIONS: { id: NonNullable<ListDocsQuery['sort']>; label: string }[] = [
  { id: 'recent', label: '最近阅读' },
  { id: 'created', label: '最近加入' },
  { id: 'title', label: '书名' },
  { id: 'author', label: '作者' },
  { id: 'progress', label: '阅读进度' },
];

function DocTitle({ doc, className = '' }: { doc: LibDocument; className?: string }) {
  const rtl = isRtlLanguageCode(doc.language) || isRtlText(doc.title);
  return (
    <span dir={rtl ? 'rtl' : 'ltr'} className={`${rtl ? 'leading-[1.9]' : 'qh-serif'} ${className}`}>
      {doc.title}
    </span>
  );
}

function ProgressBar({ percent }: { percent: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--i2-fill)]" aria-label={`已读 ${pct}%`}>
      <div className="h-full w-full origin-left rounded-full bg-[var(--i2-brand)] transition-transform duration-300" style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  );
}

export const LibraryIntelHome: React.FC<LibraryIntelHomeProps> = ({
  onOpenDoc,
  onOpenResearch,
  onOpenStudy,
  onOpenKnowledge,
  theme = 'light',
}) => {
  const [overview, setOverview] = useState<HomeOverview | null>(null);
  const [docs, setDocs] = useState<LibDocument[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [statusTab, setStatusTab] = useState<ReadingStatus | 'all'>('all');
  const [sort, setSort] = useState<NonNullable<ListDocsQuery['sort']>>('recent');
  const [category, setCategory] = useState('');
  const [tag, setTag] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [ocrBusyId, setOcrBusyId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const data = await libraryIntelApi.home();
      setOverview(data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await libraryIntelApi.listDocs({
        q: query.trim() || undefined,
        readingStatus: statusTab,
        sort,
        category: category || undefined,
        tag: tag || undefined,
        page: 1,
        pageSize: 60,
      });
      setDocs(data.items);
      setTotal(data.total);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [query, statusTab, sort, category, tag]);

  /** 传一本书（第 4 批）：txt/md 直传文本；pdf/epub/docx 走现有上传通道落盘后以 fileRef 入库 */
  const handleUploadFile = useCallback(
    async (file: File) => {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const title = file.name.replace(/\.[^.]+$/, '').trim() || file.name;
      if (!['txt', 'md', 'pdf', 'epub', 'docx'].includes(ext)) {
        setNotice('只支持 PDF、EPUB、Word（docx）、TXT、Markdown 文件。');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setNotice('文件太大了（上限 10MB），换一本小一点的。');
        return;
      }
      setUploading(true);
      setNotice(null);
      try {
        if (ext === 'txt' || ext === 'md') {
          const text = await file.text();
          const r = await libraryIntelApi.createDoc({ title, format: ext, contentText: text });
          setNotice(r.notice || '已入库完成，可以检索提问了。');
        } else {
          const buf = await file.arrayBuffer();
          let binary = '';
          const bytes = new Uint8Array(buf);
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          const mimeType =
            ext === 'pdf'
              ? 'application/pdf'
              : ext === 'epub'
                ? 'application/epub+zip'
                : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          const upRes = await fetch('/api/messenger/upload', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: file.name, mimeType, dataBase64: btoa(binary) }),
          });
          const upData = (await upRes.json().catch(() => null)) as {
            success?: boolean;
            attachment?: { id?: string };
            error?: string;
          } | null;
          const attId = upData?.attachment?.id;
          if (!upRes.ok || !upData?.success || !attId) {
            throw new Error(upData?.error || '文件上传没成功');
          }
          const r = await libraryIntelApi.createDoc({ title, format: ext, fileRef: attId, fileName: file.name });
          setNotice(
            r.document.status === 'needs_ocr'
              ? '这本是扫描件，已登记；点书卡上的「识别文字」就能识别。'
              : r.notice || '已入库完成，可以检索提问了。',
          );
        }
        await Promise.all([loadDocs(), loadOverview()]);
      } catch (err) {
        setNotice(errorMessage(err));
      } finally {
        setUploading(false);
      }
    },
    [loadDocs, loadOverview],
  );

  const handleTriggerOcr = useCallback(
    async (docId: string) => {
      setOcrBusyId(docId);
      try {
        await libraryIntelApi.triggerOcr(docId);
        setNotice('正在识别文字，识别完就能打开原文、检索提问了。');
        await loadDocs();
      } catch (err) {
        setNotice(errorMessage(err));
      } finally {
        setOcrBusyId(null);
      }
    },
    [loadDocs],
  );

  // 有书在识别/处理中时轮询状态（识别完自动变 ready）
  useEffect(() => {
    const busy = docs.some((d) => d.status === 'ocr_running' || d.status === 'parsing' || d.status === 'indexing');
    if (!busy) return;
    const t = window.setInterval(() => void loadDocs(), 5000);
    return () => window.clearInterval(t);
  }, [docs, loadDocs]);


  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadDocs(), query ? 350 : 0);
    return () => window.clearTimeout(t);
  }, [loadDocs, query]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    docs.forEach((d) => d.category && set.add(d.category));
    overview?.continueReading.forEach((d) => d.category && set.add(d.category));
    return Array.from(set);
  }, [docs, overview]);

  const tags = useMemo(() => {
    const set = new Set<string>();
    docs.forEach((d) => (d.tags ?? []).forEach((t) => set.add(t)));
    return Array.from(set);
  }, [docs]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBatch = async (action: 'set_status' | 'tag' | 'delete', payload?: Record<string, unknown>) => {
    if (selected.size === 0) return;
    if (action === 'delete' && !window.confirm(`确定删除选中的 ${selected.size} 本书吗？此操作不可撤销。`)) return;
    setBatchBusy(true);
    try {
      await libraryIntelApi.batchDocs(action, Array.from(selected), payload);
      setSelected(new Set());
      setBatchMode(false);
      setNotice('批量操作已完成。');
      await Promise.all([loadDocs(), loadOverview()]);
    } catch (err) {
      setNotice(errorMessage(err));
    } finally {
      setBatchBusy(false);
    }
  };

  const surface = theme === 'dark' ? 'bg-[#14110C] text-[#F5F3EE]' : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';
  const card = 'i2-card';
  const muted = 'text-[var(--i2-text-tertiary)]';

  return (
    <div className={`min-h-full ${surface}`} dir="ltr">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6">
        {/* 头部 */}
        <header className="mb-6 flex items-end justify-between gap-3">
          <div>
            <h1 className="qh-serif text-[24px] font-semibold tracking-tight">我的书库</h1>
            <p className={`mt-1 text-[13px] ${muted}`}>安静读书，智能在侧。</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded-full bg-[var(--i2-brand)] px-3 py-1.5 text-[13px] font-medium text-[var(--i2-on-brand)] disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploading ? '传书中…' : '传一本书'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.epub,.docx,.txt,.md"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleUploadFile(f);
              }}
            />
            {onOpenKnowledge && (
              <button type="button" onClick={onOpenKnowledge} className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-[13px] font-medium dark:border-[var(--i2-border)]">
                知识
              </button>
            )}
            {onOpenStudy && (
              <button type="button" onClick={onOpenStudy} className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-[13px] font-medium dark:border-[var(--i2-border)]">
                复习
              </button>
            )}
          </div>
        </header>

        {error && (
          <div className="mb-4 rounded-2xl border border-[var(--i2-warning)]/30 bg-[rgba(176,122,46,0.08)] px-4 py-3 text-[13px] text-[var(--i2-warning)] dark:border-[var(--i2-warning)]/30 dark:bg-[rgba(176,122,46,0.08)]0/10 dark:text-[var(--i2-warning)]">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 flex items-center justify-between rounded-2xl border border-[var(--i2-brand)]/25 bg-[var(--i2-brand-soft)] px-4 py-3 text-[13px] text-[var(--i2-brand)] dark:border-[var(--i2-brand)]/20 dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5]">
            <span>{notice}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* AI 下一步推荐：按需安静出现，一行即可关闭 */}
        {overview && overview.nextSteps.length > 0 && (
          <section className={`${card} mb-5 px-4 py-3`} aria-label="下一步推荐">
            <div className="flex items-start gap-2.5">
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[var(--i2-brand)]" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">下一步</p>
                {overview.nextSteps.slice(0, 2).map((step, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={!step.docId}
                    onClick={() => step.docId && onOpenDoc?.(step.docId)}
                    className="mt-1 block text-left text-[13px] leading-relaxed text-[var(--i2-text-secondary)] underline-offset-2 hover:underline disabled:no-underline dark:text-[var(--i2-text-tertiary)]"
                  >
                    {step.text}
                    {step.reason && <span className={muted}> —— {step.reason}</span>}
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* 继续阅读 */}
        {overview && overview.continueReading.length > 0 && (
          <section className="mb-6" aria-label="继续阅读">
            <h2 className="mb-3 flex items-center gap-1.5 text-[15px] font-semibold">
              <BookOpen className="h-4 w-4 text-[var(--i2-brand)]" /> 继续阅读
            </h2>
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {overview.continueReading.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onOpenDoc?.(doc.id)}
                  className={`${card} w-[240px] shrink-0 p-4 text-left transition hover:shadow-md`}
                >
                  <DocTitle doc={doc} className="block truncate text-[15px] font-medium" />
                  <p className={`mt-1 truncate text-[12px] ${muted}`}>{doc.author || '佚名'}</p>
                  <div className="mt-3">
                    <ProgressBar percent={doc.progressPercent ?? 0} />
                    <p className={`mt-1.5 text-[11px] ${muted}`}>
                      已读 {Math.round(doc.progressPercent ?? 0)}%
                      {doc.lastReadAt && ` · ${formatDateTime(doc.lastReadAt)}`}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* 学习概览 + 计划 + 研究 */}
        <section className="mb-6 grid gap-3 sm:grid-cols-3" aria-label="学习概览">
          <div className={`${card} p-4`}>
            <p className="flex items-center gap-1.5 text-[13px] font-medium">
              <GraduationCap className="h-4 w-4 text-[var(--i2-brand)]" /> 学习进度
            </p>
            {overview ? (
              <div className="mt-2 space-y-1 text-[13px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]">
                <p>待复习卡片 {overview.mastery.dueCards} 张</p>
                <p>已掌握 {overview.mastery.masteredCards} / {overview.mastery.totalCards} 张</p>
                <p>测验平均 {overview.mastery.quizCount > 0 ? `${Math.round(overview.mastery.averageScore)} 分` : '暂无'}</p>
              </div>
            ) : (
              <p className={`mt-2 text-[13px] ${muted}`}>加载中…</p>
            )}
          </div>
          <div className={`${card} p-4`}>
            <p className="flex items-center gap-1.5 text-[13px] font-medium">
              <CalendarClock className="h-4 w-4 text-[var(--i2-brand)]" /> 阅读计划
            </p>
            {overview && overview.plans.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-[13px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]">
                {overview.plans.slice(0, 3).map((plan) => (
                  <li key={plan.id} className="truncate">
                    {plan.docTitle || '一本书'} · 每天 {plan.dailyMinutes} 分钟 · {Math.round(plan.currentPercent)}%
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`mt-2 text-[13px] ${muted}`}>暂无计划，去学习页新建。</p>
            )}
          </div>
          <button type="button" onClick={() => onOpenResearch?.()} className={`${card} p-4 text-left transition hover:shadow-md`}>
            <p className="flex items-center gap-1.5 text-[13px] font-medium">
              <Microscope className="h-4 w-4 text-[var(--i2-brand)]" /> 最近研究
            </p>
            {overview && overview.recentResearch.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-[13px] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]">
                {overview.recentResearch.slice(0, 3).map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{r.topic}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--i2-text-tertiary)]" />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`mt-2 text-[13px] ${muted}`}>暂无研究，点此开始跨书研究。</p>
            )}
          </button>
        </section>

        {/* 书架工具条 */}
        <section aria-label="书架">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-[15px] font-semibold">
              <Layers className="h-4 w-4 text-[var(--i2-brand)]" /> 书架
              <span className={`text-[12px] font-normal ${muted}`}>{total} 本</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setBatchMode((v) => !v);
                setSelected(new Set());
              }}
              className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1.5 text-[12px] font-medium dark:border-[var(--i2-border)]"
            >
              {batchMode ? '退出批量' : '批量管理'}
            </button>
          </div>

          <div className="mb-3 flex gap-2">
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索书名、作者…"
                className="w-full rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] py-2.5 pl-9 pr-4 text-[14px] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]/50 dark:border-[var(--i2-border)]"
              />
            </label>
            <button
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              className="flex items-center gap-1 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 text-[13px] dark:border-[var(--i2-border)]"
              aria-expanded={filterOpen}
            >
              <SlidersHorizontal className="h-4 w-4" /> 筛选
            </button>
          </div>

          <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="阅读状态">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusTab === tab.id}
                onClick={() => setStatusTab(tab.id)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-medium transition ${
                  statusTab === tab.id
                    ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                    : 'bg-[var(--i2-fill)] text-[var(--i2-text-secondary)] dark:text-[var(--i2-text-tertiary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {filterOpen && (
            <div className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-3`}>
              <label className="text-[12px]">
                <span className={muted}>分类</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]"
                >
                  <option value="">全部分类</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[12px]">
                <span className={muted}>标签</span>
                <select
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]"
                >
                  <option value="">全部标签</option>
                  {tags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[12px]">
                <span className={muted}>排序</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as NonNullable<ListDocsQuery['sort']>)}
                  className="mt-1 w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] px-2 py-2 text-[13px] dark:border-[var(--i2-border)] dark:bg-[var(--i2-bg-tertiary)]"
                >
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {batchMode && (
            <div className={`${card} mb-4 flex flex-wrap items-center gap-2 p-3 text-[13px]`}>
              <span className={muted}>已选 {selected.size} 本</span>
              <button type="button" disabled={batchBusy || selected.size === 0} onClick={() => void runBatch('set_status', { readingStatus: 'finished' })} className="rounded-full bg-[var(--i2-fill)] px-3 py-1.5 disabled:opacity-40">
                标为已读完
              </button>
              <button type="button" disabled={batchBusy || selected.size === 0} onClick={() => void runBatch('set_status', { readingStatus: 'want_to_read' })} className="rounded-full bg-[var(--i2-fill)] px-3 py-1.5 disabled:opacity-40">
                标为想读
              </button>
              <button
                type="button"
                disabled={batchBusy || selected.size === 0}
                onClick={() => {
                  const t = window.prompt('输入要添加的标签');
                  if (t?.trim()) void runBatch('tag', { tag: t.trim() });
                }}
                className="flex items-center gap-1 rounded-full bg-[var(--i2-fill)] px-3 py-1.5 disabled:opacity-40"
              >
                <Tag className="h-3.5 w-3.5" /> 加标签
              </button>
              <button type="button" disabled={batchBusy || selected.size === 0} onClick={() => void runBatch('delete')} className="rounded-full bg-[var(--i2-brand-soft)] px-3 py-1.5 text-[var(--i2-brand)] dark:bg-[rgba(224,104,74,0.12)] dark:text-[#C6CCD5] disabled:opacity-40">
                删除
              </button>
              {batchBusy && <Loader2 className="h-4 w-4 animate-spin text-[var(--i2-text-tertiary)]" />}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-16 text-[var(--i2-text-tertiary)]">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" /> 加载书架…
            </div>
          ) : docs.length === 0 ? (
            <div className={`${card} px-4 py-12 text-center`}>
              <BookOpen className="mx-auto h-8 w-8 text-[var(--i2-text-tertiary)]" />
              <p className="mt-3 text-[14px] font-medium">这里还没有书</p>
              <p className={`mt-1 text-[13px] ${muted}`}>导入或搜索书籍后，会出现在这里。</p>
            </div>
          ) : (
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {docs.map((doc, docIdx) => {
                const checked = selected.has(doc.id);
                return (
                  <li key={doc.id} className={`${card} flex flex-wrap items-start gap-3 p-3.5`}>
                    <span className="mt-0.5 shrink-0 font-mono text-xs tabular-nums text-[var(--i2-text-tertiary)]" aria-hidden="true">{String(docIdx + 1).padStart(2, '0')}</span>
                    {batchMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelect(doc.id)}
                        aria-label={checked ? '取消选择' : '选择'}
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${checked ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] text-[var(--i2-on-brand)]' : 'border-[var(--i2-border-strong)] dark:border-[var(--i2-border-strong)]'}`}
                      >
                        {checked && <Check className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    <button type="button" onClick={() => !batchMode && onOpenDoc?.(doc.id)} className="min-w-0 flex-1 text-left">
                      <DocTitle doc={doc} className="block truncate text-[14px] font-medium" />
                      <p className={`mt-0.5 truncate text-[12px] ${muted}`}>
                        {doc.author || '佚名'} · {FORMAT_LABEL[doc.format] ?? doc.format}
                        {doc.category && ` · ${doc.category}`}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <div className="flex-1">
                          <ProgressBar percent={doc.progressPercent ?? 0} />
                        </div>
                        <span className={`shrink-0 text-[11px] ${muted}`}>{STATUS_LABEL[doc.readingStatus ?? 'none']}</span>
                      </div>
                      {(doc.tags ?? []).length > 0 && (
                        <p className="mt-1.5 flex flex-wrap gap-1">
                          {(doc.tags ?? []).slice(0, 4).map((t) => (
                            <span key={t} className="rounded-full bg-[var(--i2-fill)] px-2 py-0.5 text-[11px] text-[var(--i2-text-tertiary)] dark:text-[var(--i2-text-tertiary)]">
                              {t}
                            </span>
                          ))}
                        </p>
                      )}
                      {doc.status !== 'ready' && doc.status !== 'needs_ocr' && (
                        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-[var(--i2-warning)] dark:text-[var(--i2-warning)]">
                          <Clock className="h-3 w-3" />
                          {doc.status === 'failed'
                            ? '处理失败，可重新导入'
                            : doc.status === 'ocr_running'
                              ? '正在识别文字…'
                              : '正在处理中…'}
                        </p>
                      )}
                    </button>
                    {doc.status === 'needs_ocr' && !batchMode && (
                      <div className="flex w-full items-center justify-between gap-2 pl-0">
                        <p className="flex items-center gap-1 text-[11px] text-[var(--i2-warning)] dark:text-[var(--i2-warning)]">
                          <ScanText className="h-3 w-3" /> 扫描件，还没识别文字
                        </p>
                        <button
                          type="button"
                          disabled={ocrBusyId === doc.id}
                          onClick={() => void handleTriggerOcr(doc.id)}
                          className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--i2-brand)] px-3 py-1 text-[12px] font-medium text-[var(--i2-on-brand)] disabled:opacity-50"
                        >
                          {ocrBusyId === doc.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <ScanText className="h-3 w-3" />}
                          识别文字
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

export default LibraryIntelHome;

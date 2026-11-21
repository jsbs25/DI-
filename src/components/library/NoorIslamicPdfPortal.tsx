import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { Book, BookShelfItem, Language } from '../../types/index.ts';

export interface IslamicAttachmentItem {
  type: string;
  url: string;
  streamUrl: string;
  downloadUrl: string;
  size?: string;
  description?: string;
}

export interface IslamicPdfBookItem {
  id: string;
  title: string;
  author: string;
  description: string;
  fullText?: string;
  language: 'ar' | 'zh' | 'en';
  contentType: string;
  source: 'islamhouse' | 'archive' | 'openlibrary' | 'gutenberg' | 'local_vault' | 'noor_link' | 'shamela' | 'waqfeya' | 'dorar' | 'standardebooks' | 'oapen' | 'doab' | 'wikisource' | 'nlc' | 'zlib';

  sourceName: string;
  pdfUrl?: string;
  streamUrl?: string;
  downloadUrl?: string;
  textUrl?: string;
  attachments: IslamicAttachmentItem[];
  sourcePageUrl: string;
  fileSize?: string;
  coverImage?: string;
  year?: string;
  savedBookId?: string;
  onShelf?: boolean;
}

interface NoorIslamicPdfPortalProps {
  lang: Language;
  initialQuery?: string;
  onBack: () => void;
  onGoToShelf: () => void;
  onOpenPdf: (payload: { url: string; title: string; sourceUrl?: string }) => void;
  onOpenBook?: (book: Book) => void;
  onBookSavedToShelf: (book: Book, shelfItem?: BookShelfItem) => void;
}

const LANG_TABS: Array<{ id: 'ar' | 'zh' | 'en' | 'all'; label: string }> = [
  { id: 'ar', label: 'العربية 阿语' },
  { id: 'zh', label: '中文' },
  { id: 'en', label: 'English' },
  { id: 'all', label: '全球全部' },
];

const QUICK_BOOK_TOPICS: Array<{ label: string; q: string; lang: 'ar' | 'zh' | 'en' | 'all' }> = [
  { label: 'حصن المسلم', q: 'حصن المسلم', lang: 'ar' },
  { label: 'تفسير القرآن', q: 'تفسير', lang: 'ar' },
  { label: 'السيرة النبوية', q: 'السيرة', lang: 'ar' },
  { label: 'صحيح البخاري', q: 'البخاري', lang: 'ar' },
  { label: '穆斯林的堡垒', q: '穆斯林', lang: 'zh' },
  { label: '古兰经', q: '古兰经', lang: 'zh' },
  { label: 'Philosophy', q: 'Philosophy', lang: 'en' },
];

function containsArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export const NoorIslamicPdfPortal: React.FC<NoorIslamicPdfPortalProps> = ({
  initialQuery = '',
  onBack,
  onGoToShelf,
  onOpenPdf,
  onOpenBook,
  onBookSavedToShelf,
}) => {
  const [selectedLang, setSelectedLang] = useState<'ar' | 'zh' | 'en' | 'all'>(
    initialQuery && !containsArabic(initialQuery) && /[\u4e00-\u9fff]/.test(initialQuery) ? 'zh' : 'ar'
  );
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [activeQuery, setActiveQuery] = useState(initialQuery);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<IslamicPdfBookItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [noorBookSearchUrl, setNoorBookSearchUrl] = useState('https://www.noor-book.com/');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedMap, setSavedMap] = useState<Record<string, { localPdfUrl?: string; book: Book; isTextBook?: boolean }>>({});
  const [statusNotice, setStatusNotice] = useState<{ text: string; showShelfLink?: boolean } | null>(null);

  const [uploading, setUploading] = useState(false);
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [directPdfUrl, setDirectPdfUrl] = useState('');
  const [directPdfTitle, setDirectPdfTitle] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Strictly books only on user terminal (Quran audio / lectures / videos / articles remain backend-only)
  const fetchBooks = async (q: string, langCode: 'ar' | 'zh' | 'en' | 'all', pageNum: number) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        lang: langCode,
        type: 'books',
        page: String(pageNum),
        limit: '24',
      });
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/library/islamic/books?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || '全球书籍检索失败，请稍后重试。');
      }
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotalItems(Number(data.totalItems || 0));
      if (data.noorBookSearchUrl) setNoorBookSearchUrl(data.noorBookSearchUrl);
    } catch (err: any) {
      setError(err?.message || '网络连接异常，未能加载全球原版书籍。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchBooks(activeQuery, selectedLang, page);
  }, [activeQuery, selectedLang, page]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    setPage(1);
    setActiveQuery(searchInput.trim());
  };

  const handleDownloadToShelf = async (item: IslamicPdfBookItem) => {
    if (savingId) return;
    setSavingId(item.id);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/library/islamic/save-to-shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfUrl: item.pdfUrl,
          textUrl: item.textUrl,
          title: item.title,
          author: item.author,
          description: item.description,
          fullText: item.fullText,
          language: item.language,
          sourcePageUrl: item.sourcePageUrl,
          coverImage: item.coverImage,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data.book) {
        setStatusNotice({
          text: data?.error || '下载到原文书架失败，您仍可直接打开在线阅读。',
        });
        return;
      }
      setSavedMap((prev) => ({
        ...prev,
        [item.id]: { localPdfUrl: data.localPdfUrl, book: data.book, isTextBook: data.isTextBook },
      }));
      onBookSavedToShelf(data.book, data.shelfItem);
      setStatusNotice({
        text: `已将《${item.title}》原版文档下载到你的网站书架！翻开即可使用 AI 逐页讲解与点词查义。`,
        showShelfLink: true,
      });
    } catch (err: any) {
      setStatusNotice({ text: err?.message || '下载到原文书架失败，请稍后重试。' });
    } finally {
      setSavingId(null);
    }
  };

  const handleOpenItemReader = async (item: IslamicPdfBookItem) => {
    const saved = savedMap[item.id];
    if (saved?.localPdfUrl) {
      onOpenPdf({ url: saved.localPdfUrl, title: item.title, sourceUrl: item.sourcePageUrl });
      return;
    }
    if (saved?.isTextBook && saved.book && onOpenBook) {
      onOpenBook(saved.book);
      return;
    }
    const pdfAtt = item.attachments?.find((a) => a.type === 'PDF');
    const pdfUrl = pdfAtt?.streamUrl || (item.pdfUrl ? item.streamUrl : undefined);
    if (pdfUrl) {
      onOpenPdf({ url: pdfUrl, title: item.title, sourceUrl: item.sourcePageUrl });
      return;
    }
    // Gutenberg / text book -> save & open directly in Apple Books Reader
    await handleDownloadToShelf(item);
  };

  const handleLocalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isSupported =
      lower.endsWith('.pdf') ||
      lower.endsWith('.epub') ||
      lower.endsWith('.md') ||
      lower.endsWith('.markdown') ||
      lower.endsWith('.txt') ||
      file.type === 'application/pdf' ||
      file.type === 'application/epub+zip';
    if (!isSupported) {
      setStatusNotice({ text: '支持导入 .epub、.pdf、.md 或 .txt 原版书籍到书架。' });
      return;
    }
    if (file.size > 44 * 1024 * 1024) {
      setStatusNotice({ text: '单个文件不能超过 44MB。' });
      return;
    }

    setUploading(true);
    setStatusNotice(null);
    try {
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('读取本地文件失败'));
        reader.readAsDataURL(file);
      });

      const derivedTitle = file.name.replace(/\.(pdf|md|markdown|txt)$/i, '').trim();
      const res = await fetch('/api/library/islamic/upload-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: derivedTitle,
          author: 'مكتبة النور · 本地导入',
          language: containsArabic(derivedTitle) ? 'ar' : /[\u4e00-\u9fff]/.test(derivedTitle) ? 'zh' : 'en',
          filename: file.name,
          fileBase64: base64,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data.book) {
        setStatusNotice({ text: data?.error || '导入失败，请重试。' });
        return;
      }

      onBookSavedToShelf(data.book, data.shelfItem);
      setStatusNotice({
        text: `已将《${data.book.title}》导入你的原文书架，正在打开阅读器…`,
        showShelfLink: true,
      });
      void fetchBooks(activeQuery, selectedLang, page);
      if (data.localPdfUrl) {
        onOpenPdf({
          url: data.localPdfUrl,
          title: data.book.title,
          sourceUrl: 'https://www.noor-book.com/',
        });
      } else if ((data.isTextBook || data.isEpubBook) && onOpenBook) {
        onOpenBook(data.book);
      }
    } catch (err: any) {
      setStatusNotice({ text: err?.message || '导入失败。' });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOpenDirectUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = directPdfUrl.trim();
    if (!raw || !/^https?:\/\//i.test(raw)) {
      setStatusNotice({ text: '请输入以 https:// 开头的 PDF 直链。' });
      return;
    }
    const label = directPdfTitle.trim() || '原版 PDF 书籍';
    const stream = `/api/library/pdf-stream?url=${encodeURIComponent(raw)}&filename=${encodeURIComponent(label)}`;
    onOpenPdf({ url: stream, title: label, sourceUrl: raw });
  };

  const activeTabLabel = LANG_TABS.find((t) => t.id === selectedLang)?.label || '全部';

  return (
    <div className="mx-auto w-full max-w-7xl px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pt-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[28px] border border-[#d7cbb6] bg-[linear-gradient(180deg,#f7f3ea_0%,#efe5d2_100%)] text-[#1f2a24] shadow-sm dark:border-white/10 dark:bg-[linear-gradient(180deg,#18211d_0%,#111816_100%)] dark:text-[#f3efe6]">
        <div className="pointer-events-none absolute inset-0 opacity-[0.08] [background-image:radial-gradient(circle_at_1px_1px,#1f2a24_1px,transparent_0)] [background-size:22px_22px] dark:opacity-[0.12] dark:[background-image:radial-gradient(circle_at_1px_1px,#f3efe6_1px,transparent_0)]" />
        <div className="relative p-4 sm:p-6 lg:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-[#2d4a3d]/15 bg-white/70 px-4 text-sm font-medium text-[#2d4a3d] backdrop-blur transition hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-[#f3efe6]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>返回书架</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToShelf}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-[#247864]/25 bg-[#247864]/10 px-4 text-sm font-semibold text-[#1f6a57] transition hover:bg-[#247864]/15 dark:text-[#8fd4c1]"
                >
                  <BookMarked className="h-4 w-4" />
                  <span>我的书架</span>
                </button>
              </div>

              <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
                <h2 dir="rtl" lang="ar" className="font-arabic-book text-3xl font-bold leading-[1.5] text-[#1b332a] dark:text-[#f7f1e3] sm:text-4xl lg:text-5xl">
                  المكتبة الإسلامية
                </h2>
                <span className="pb-1 text-base font-semibold tracking-wide text-[#5b5548] dark:text-[#d2c7b2] sm:text-lg">
                  伊斯兰原版图书馆
                </span>
              </div>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#5b5548] dark:text-[#d2c7b2] sm:text-[15px]">
                面向手机与平板优化的阅读入口。优先检索阿拉伯语伊斯兰原版书，支持 PDF 原页阅读、AI 识字转排版、下载到书架与离线继续阅读。
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:w-auto sm:grid-cols-3 lg:w-[320px]">
              <div className="rounded-2xl border border-[#2d4a3d]/10 bg-white/55 px-3 py-3 backdrop-blur dark:border-white/10 dark:bg-white/5">
                <div className="text-[11px] text-[#746d60] dark:text-[#c7bcaa]">当前来源</div>
                <div className="mt-1 text-sm font-semibold">IslamHouse / Archive</div>
              </div>
              <div className="rounded-2xl border border-[#2d4a3d]/10 bg-white/55 px-3 py-3 backdrop-blur dark:border-white/10 dark:bg-white/5">
                <div className="text-[11px] text-[#746d60] dark:text-[#c7bcaa]">阅读模式</div>
                <div className="mt-1 text-sm font-semibold">原版页优先</div>
              </div>
              <div className="col-span-2 rounded-2xl border border-[#247864]/20 bg-[#247864]/10 px-3 py-3 sm:col-span-1">
                <div className="text-[11px] text-[#2f6656] dark:text-[#9ad8c7]">适配</div>
                <div className="mt-1 text-sm font-semibold text-[#1f6a57] dark:text-[#bcebdd]">手机 / 平板</div>
              </div>
            </div>
          </div>

          <form onSubmit={handleSearchSubmit} className="mt-5 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#746d60] dark:text-[#c7bcaa]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                dir={containsArabic(searchInput) ? 'rtl' : 'auto'}
                placeholder="搜索阿语书名、作者、主题… 如: تفسير ابن كثير"
                className={`min-h-12 w-full rounded-2xl border border-[#2d4a3d]/15 bg-white/85 py-3 pl-11 pr-4 text-[15px] text-[#1f2a24] placeholder:text-[#8a8376] shadow-inner focus:border-[#247864] focus:outline-none dark:border-white/10 dark:bg-[#0f1513]/70 dark:text-[#f3efe6] ${containsArabic(searchInput) ? 'font-arabic-ui' : ''}`}
              />
            </div>
            <button
              type="submit"
              className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#247864] px-6 text-sm font-semibold text-white transition hover:bg-[#1d6555]"
            >
              <Search className="h-4 w-4" />
              搜索图书
            </button>
          </form>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {LANG_TABS.map((tab) => {
                const active = selectedLang === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => { setSelectedLang(tab.id); setPage(1); }}
                    className={`min-h-10 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium transition ${
                      active
                        ? 'bg-[#1f332b] text-[#f7f1e3] dark:bg-[#efe5d2] dark:text-[#18211d]'
                        : 'bg-white/55 text-[#4f4a40] hover:bg-white dark:bg-white/5 dark:text-[#d2c7b2]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <input ref={fileInputRef} type="file" accept=".epub,.pdf,.md,.markdown,.txt,application/epub+zip,application/pdf,text/markdown,text/plain" onChange={handleLocalFileUpload} className="hidden" />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-[#2d4a3d]/15 bg-white/60 px-3.5 text-xs font-medium text-[#2d4a3d] transition hover:bg-white disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-[#f3efe6]"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{uploading ? '导入中…' : '导入书籍'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUrlImport((v) => !v)}
                className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-[#2d4a3d]/15 bg-white/60 px-3.5 text-xs font-medium text-[#2d4a3d] transition hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-[#f3efe6]"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>链接</span>
              </button>
              <a href={noorBookSearchUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#2d4a3d]/15 bg-white/60 px-3.5 text-xs font-medium text-[#2d4a3d] transition hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-[#f3efe6]">
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Noor</span>
              </a>
            </div>
          </div>

          {showUrlImport && (
            <form onSubmit={handleOpenDirectUrl} className="mt-3 grid grid-cols-1 gap-2 rounded-2xl border border-[#2d4a3d]/10 bg-white/60 p-3 backdrop-blur dark:border-white/10 dark:bg-white/5 sm:grid-cols-[1.5fr_1fr_auto]">
              <input type="url" value={directPdfUrl} onChange={(e) => setDirectPdfUrl(e.target.value)} placeholder="粘贴 https://...pdf 直链" className="min-h-11 rounded-xl border border-[#2d4a3d]/10 bg-white px-3 text-sm focus:border-[#247864] focus:outline-none dark:border-white/10 dark:bg-[#111816]" />
              <input type="text" value={directPdfTitle} onChange={(e) => setDirectPdfTitle(e.target.value)} placeholder="书名（可选）" className="min-h-11 rounded-xl border border-[#2d4a3d]/10 bg-white px-3 text-sm focus:border-[#247864] focus:outline-none dark:border-white/10 dark:bg-[#111816]" />
              <button type="submit" className="min-h-11 cursor-pointer rounded-xl bg-[#247864] px-4 text-sm font-semibold text-white hover:bg-[#1d6555]">打开</button>
            </form>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {QUICK_BOOK_TOPICS.map((topic) => {
              const topicIsAr = containsArabic(topic.label);
              return (
                <button
                  key={topic.label}
                  type="button"
                  dir={topicIsAr ? 'rtl' : 'auto'}
                  lang={topicIsAr ? 'ar' : undefined}
                  onClick={() => { setSelectedLang(topic.lang); setSearchInput(topic.q); setPage(1); setActiveQuery(topic.q); }}
                  className={`inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#2d4a3d]/10 bg-white/45 px-3 text-[13px] text-[#3f4a43] transition hover:border-[#247864]/35 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-[#ddd2be] ${topicIsAr ? 'font-arabic-ui' : ''}`}
                >
                  {topic.label}
                </button>
              );
            })}
            {activeQuery && (
              <button type="button" onClick={() => { setSearchInput(''); setActiveQuery(''); setPage(1); }} className="min-h-9 cursor-pointer rounded-full px-3 text-xs font-medium text-[#247864] hover:bg-[#247864]/10">
                清除“{activeTabLabel}”筛选
              </button>
            )}
          </div>
        </div>
      </section>

      {statusNotice && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#247864]/25 bg-[#247864]/10 px-4 py-3 text-sm text-[#1f2a24] dark:text-[#e8efe8]">
          <span>{statusNotice.text}</span>
          <div className="flex items-center gap-2">
            {statusNotice.showShelfLink && (
              <button type="button" onClick={onGoToShelf} className="cursor-pointer rounded-full bg-[#247864] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1d6555]">
                去书架
              </button>
            )}
            <button type="button" onClick={() => setStatusNotice(null)} className="cursor-pointer rounded-full px-2 py-1 text-xs text-[#5b5548] hover:bg-black/5 dark:text-[#c7bcaa] dark:hover:bg-white/10">
              关闭
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      <div className="mt-5">
        {loading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]">
                <div className="aspect-[3/4.2] animate-pulse bg-[var(--color-one-surface-soft)]" />
                <div className="space-y-2 p-3">
                  <div className="h-3 w-3/4 animate-pulse rounded bg-[var(--color-one-surface-soft)]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--color-one-surface-soft)]" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-[28px] border border-dashed border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] px-6 py-14 text-center">
            <FileText className="mx-auto mb-3 h-9 w-9 text-[var(--color-one-text-dim)]" />
            <p className="text-base font-semibold text-[var(--color-one-text)]">未找到匹配书籍</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--color-one-text-muted)]">
              试试切换到“阿拉伯语”，或搜索经典书名如《صحيح البخاري》《تفسير ابن كثير》。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button type="button" onClick={() => { setSearchInput(''); setActiveQuery(''); setPage(1); setSelectedLang('ar'); }} className="min-h-11 cursor-pointer rounded-full bg-[#247864] px-5 text-sm font-semibold text-white">浏览阿语书库</button>
              <a href={noorBookSearchUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--color-one-border-strong)] px-5 text-sm text-[var(--color-one-text)]">مكتبة النور <ExternalLink className="h-3.5 w-3.5" /></a>
            </div>
          </div>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between px-1 text-xs text-[var(--color-one-text-muted)]">
              <span>{activeQuery ? `“${activeQuery}”` : activeTabLabel} · {items.length} 本</span>
              <span className="hidden sm:inline">手机点封面可直接阅读</span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {items.map((item) => {
                const isArabic = item.language === 'ar' || containsArabic(item.title);
                const savedEntry = savedMap[item.id];
                const isOnShelf = Boolean(savedEntry || item.onShelf);
                const pdfAtt = item.attachments?.find((a) => a.type === 'PDF');
                const primaryDownloadUrl = pdfAtt?.downloadUrl || item.downloadUrl;
                const cover = item.coverImage;

                return (
                  <article
                    key={item.id}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] transition hover:-translate-y-0.5 hover:border-[#247864]/30 hover:shadow-md"
                  >
                    <button
                      type="button"
                      onClick={() => void handleOpenItemReader(item)}
                      className="relative aspect-[3/4.2] w-full cursor-pointer overflow-hidden bg-[linear-gradient(160deg,#efe5d2,#d8cab1)] text-left dark:bg-[linear-gradient(160deg,#2a332f,#1a211e)]"
                      title={item.title}
                    >
                      {cover ? (
                        <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                      ) : null}
                      <div className={`absolute inset-0 flex flex-col justify-between p-3 ${cover ? 'bg-gradient-to-t from-black/55 via-black/0 to-black/0 opacity-0 transition group-hover:opacity-100' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">{isOnShelf ? '已在书架' : pdfAtt ? 'PDF' : '原文'}</span>
                          {item.language && <span className="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-medium text-[#2d4a3d] dark:bg-black/35 dark:text-[#f3efe6]">{item.language.toUpperCase()}</span>}
                        </div>
                        {!cover && (
                          <div dir={isArabic ? 'rtl' : 'auto'} lang={item.language} className={`line-clamp-5 ${isArabic ? 'font-arabic-book text-right text-[17px] leading-[1.8] text-[#2a241a] dark:text-[#f3efe6]' : 'text-sm font-semibold leading-snug text-[#2a241a] dark:text-[#f3efe6]'}`}>
                            {item.title}
                          </div>
                        )}
                        <div className="inline-flex items-center gap-1 self-start rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#1f332b] dark:bg-black/45 dark:text-white">
                          <BookOpen className="h-3 w-3" /> 阅读
                        </div>
                      </div>
                    </button>

                    <div className="flex flex-1 flex-col p-3">
                      <h3
                        dir={isArabic ? 'rtl' : 'ltr'}
                        lang={item.language}
                        className={`line-clamp-2 min-h-[2.75rem] font-semibold text-[var(--color-one-text)] ${isArabic ? 'font-arabic-book text-right text-[15px] leading-[1.75]' : 'text-[13px] leading-snug'}`}
                        title={item.title}
                      >
                        {item.title}
                      </h3>
                      <p dir={isArabic ? 'rtl' : 'ltr'} className={`mt-1 line-clamp-1 min-h-[1.25rem] text-[11px] text-[var(--color-one-text-muted)] ${isArabic ? 'font-arabic-ui text-right' : ''}`}>
                        {item.author || item.sourceName || '\u00A0'}
                      </p>

                      <div className="mt-3 flex items-center gap-1.5">
                        {isOnShelf ? (
                          <button type="button" onClick={onGoToShelf} className="inline-flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl border border-[#247864]/30 bg-[#247864]/10 px-2 text-[11px] font-semibold text-[#247864]">
                            <Check className="h-3.5 w-3.5" /> 书架
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDownloadToShelf(item)}
                            disabled={savingId === item.id}
                            className="inline-flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-[#247864] px-2 text-[11px] font-semibold text-white transition hover:bg-[#1d6555] disabled:opacity-55"
                          >
                            {savingId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                            {savingId === item.id ? '保存中' : '下载'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleOpenItemReader(item)}
                          className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] hover:border-[#247864]/35"
                          aria-label="阅读"
                          title="阅读"
                        >
                          <BookOpen className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--color-one-text-dim)]">
                        {primaryDownloadUrl ? (
                          <a href={primaryDownloadUrl} download className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)]"><Download className="h-3 w-3" />原文件</a>
                        ) : <span />}
                        {item.sourcePageUrl ? (
                          <a href={item.sourcePageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-[var(--color-one-text)]">来源 <ExternalLink className="h-3 w-3" /></a>
                        ) : <span />}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {!activeQuery && totalItems > 24 && (
              <div className="mt-6 flex items-center justify-center gap-2 pb-[env(safe-area-inset-bottom)]">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface)] disabled:opacity-35">
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <span className="min-w-[120px] text-center text-xs tabular-nums text-[var(--color-one-text-muted)]">
                  {page} / {Math.max(1, Math.ceil(totalItems / 24)).toLocaleString()}
                </span>
                <button type="button" onClick={() => setPage((p) => p + 1)} className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface)]">
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

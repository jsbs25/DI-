import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  AlignJustify,
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Languages,
  List,
  Loader2,
  Maximize,
  MessageSquare,
  Minimize,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  ScanText,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { type Book, Language } from '../../types/index.ts';
import { CleanReadingProse } from '../library/CleanReadingProse.tsx';
import {
  PrecisionTranslationPanel,
  type PrecisionPageTranslationState,
  type PrecisionTargetLang,
} from '../library/PrecisionTranslationPanel.tsx';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  DEFAULT_READER_PREFS,
  READER_BG_PRESETS,
  READER_FONT_FAMILIES,
  TEXT_COLOR_PRESETS,
  isArabicReaderFont,
  loadBookProgress,
  loadReaderPreferences,
  normalizeBgPreset,
  normalizeLayoutMode,
  resolveColumnMaxWidth,
  resolveFontCss,
  resolveHorizontalPadding,
  resolveReaderPalette,
  sanitizeCustomFontName,
  saveBookProgress,
  saveReaderPreferences,
  type BookBookmarkItem,
  type ReaderBgPresetId,
  type ReaderPreferences,
} from '../../utils/readerPreferences.ts';
import { PdfOriginalStage } from './PdfOriginalStage.tsx';
import {
  convertPdfDocumentToEbook,
  extractPdfToc,
  extractStructuredPdfPage,
  parseOcrMarkdownToBlocks,
  renderPdfPageToJpegDataUrl,
  type ExtractedEbookPage,
  type PdfTocItem,
  type WholePdfConversionProgress,
} from '../../utils/pdfEbookExtractor.ts';
import type { ReadingSessionExitPayload } from '../../utils/readingSessionSummary.ts';
import {
  fetchWordLookupEntry,
  getCachedWordLookup,
  pollWordLookupUpgrade,
  setCachedWordLookup,
  wordLookupCacheKey,
} from '../../utils/wordLookup.ts';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

export interface WordLookupEntry {
  word: string;
  lemma?: string;
  reading: string;
  ukPhonetic?: string;
  usPhonetic?: string;
  audioUrl?: string;
  ukAudioUrl?: string;
  usAudioUrl?: string;
  cefrLevel?: string;
  partOfSpeech: string;
  root: string;
  meaning: string;
  usage?: string;
  contextMeaning: string;
  example: string;
  partial?: boolean;
}

interface SavedVocabItem {
  id: string;
  word: string;
  lemma?: string;
  reading?: string;
  partOfSpeech?: string;
  root?: string;
  meaning: string;
  usage?: string;
  example?: string;
  bookTitle?: string;
}

export interface PdfDocumentViewerProps {
  sourceUrl: string;
  title: string;
  lang: Language;
  /** Optional library book ID for server-side reading progress persistence. */
  bookId?: string;
  /** Optional server-restored initial page number (1-indexed). */
  initialPage?: number;
  /** Optional original external source URL (e.g. IslamHouse / Archive / Noor page). */
  originPageUrl?: string;
  /** Optional callback to persist PDF reading progress to the server. */
  onServerSaveProgress?: (payload: {
    pageNumber: number;
    totalPages: number;
    progress: number;
    scrollRatio: number;
    keepalive?: boolean;
  }) => void;
  /** Optional callback when the entire PDF has been converted into a structured electronic book. */
  onConvertedToEbook?: (book: Book) => void;
  /** Optional callback invoked when closing after reading so the home view shows an automatic AI session summary. */
  onSessionExitSummary?: (payload: ReadingSessionExitPayload) => void;
  /** Callback to return to Bookshelf / Library. */
  onClose?: () => void;
}

function resolveProxyPdfUrl(rawUrl: string, title: string, download = false): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('/api/library/pdf-stream') || rawUrl.startsWith('/api/library/ia-pdf-stream')) {
    if (!download) return rawUrl;
    return rawUrl.includes('download=') ? rawUrl : `${rawUrl}&download=1`;
  }
  if (rawUrl.startsWith('/api/library/local-pdfs/') || rawUrl.startsWith('/') || rawUrl.startsWith('blob:')) {
    if (!download) return rawUrl;
    return rawUrl.includes('?') ? `${rawUrl}&download=1` : `${rawUrl}?download=1&filename=${encodeURIComponent(title)}`;
  }
  const params = new URLSearchParams({ url: rawUrl, filename: title.slice(0, 80) });
  if (download) params.set('download', '1');
  return `/api/library/pdf-stream?${params.toString()}`;
}

function cleanWordToken(raw: string): string {
  return raw
    .replace(/^[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》﴿﴾]+/, '')
    .replace(/[\s.,;:!?()[\]{}"'«»„“”‘’—–\-_/\\•·،؛؟。，、！？（）【】《》﴿﴾]+$/, '')
    .trim();
}

function tokenizeInteractiveText(text: string): string[] {
  if (!text) return [];
  // Keep whitespace intact and preserve Arabic base letters + combining diacritics inside unbroken spans
  return text.split(/(\s+|[.,;:!?()[\]{}"'«»“”‘’—–،؛؟。，、！？（）【】《》﴿﴾]+)/).filter(Boolean);
}

/**
 * Renders a razor-sharp 2.5x HiDPI authentic PDF page directly blended onto the
 * classical book paper surface (using mix-blend-multiply on cream/sepia/light themes
 * and crisp inverted ivory ink on dark/midnight themes) so Arabic calligraphy is
 * 100% authentic with ZERO spelling or ligature errors.
 */
const InlineOriginalPdfPageCanvas: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  isDarkTheme: boolean;
  totalPages?: number;
  onNextPage?: () => void;
}> = ({ pdf, pageNumber, isDarkTheme, totalPages, onNextPage }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(true);
  const [renderFailed, setRenderFailed] = useState(false);
  const [isBlankPage, setIsBlankPage] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    setRendering(true);
    setRenderFailed(false);
    setIsBlankPage(false);

    pdf
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const containerW = Math.max(320, Math.min(820, containerRef.current?.clientWidth || 640));
        const fitScale = Math.max(1.0, Math.min(2.2, containerW / Math.max(1, baseViewport.width)));
        const viewport = page.getViewport({ scale: fitScale });
        // Cap DPR to 2.0 so tall scanned pages stay well within iOS Safari's canvas pixel memory limit
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = '100%';
        canvas.style.height = 'auto';
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        renderTask = page.render({ canvas, canvasContext: ctx, viewport, transform });
        return renderTask.promise.then(() => {
          if (cancelled) return;
          // Detect blank flyleaf pages (common on Page 1 of archival multi-hundred-page Arabic PDFs)
          try {
            const w = canvas.width;
            const h = canvas.height;
            const stepX = Math.max(1, Math.floor(w / 24));
            const stepY = Math.max(1, Math.floor(h / 32));
            let nonWhite = 0;
            let sampled = 0;
            const imgData = ctx.getImageData(0, 0, w, h).data;
            for (let y = stepY; y < h - stepY; y += stepY) {
              for (let x = stepX; x < w - stepX; x += stepX) {
                const idx = (y * w + x) * 4;
                const r = imgData[idx];
                const g = imgData[idx + 1];
                const b = imgData[idx + 2];
                sampled++;
                if (r < 238 || g < 238 || b < 238) nonWhite++;
              }
            }
            if (sampled > 40 && nonWhite / sampled < 0.004) {
              setIsBlankPage(true);
            }
          } catch {
            // ignore security/canvas sampling errors
          }
          setRendering(false);
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.name === 'RenderingCancelledException') return;
        setRenderFailed(true);
        setRendering(false);
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, retrySeq]);

  return (
    <div ref={containerRef} className="relative mx-auto w-full min-h-[220px] overflow-hidden rounded-lg">
      {rendering && (
        <div className="flex items-center justify-center py-20 text-xs opacity-65">
          <Loader2 className="h-4 w-4 animate-spin mr-2" />
          <span>正在高清渲染第 {pageNumber} 页…</span>
        </div>
      )}
      {renderFailed && !rendering && (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs opacity-75">
          <span>第 {pageNumber} 页渲染受网络波动影响</span>
          <button
            type="button"
            onClick={() => setRetrySeq((s) => s + 1)}
            className="rounded-lg border px-3 py-1 text-[11px] font-medium cursor-pointer hover:opacity-80"
          >
            重新加载本页
          </button>
        </div>
      )}
      {isBlankPage && !rendering && !renderFailed && (
        <div className="flex flex-col items-center justify-center gap-3 py-16 px-4 text-center text-xs opacity-80">
          <p className="font-medium">
            原书第 {pageNumber} 页为空白扉页{totalPages ? `（全书共 ${totalPages} 页）` : ''}
          </p>
          {onNextPage && (
            <button
              type="button"
              onClick={onNextPage}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--i2-brand)] px-3.5 py-1.5 text-xs font-semibold text-[var(--i2-on-brand)] cursor-pointer hover:brightness-110"
            >
              <span>翻至下一页正文</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      <canvas
        ref={canvasRef}
        className={rendering || renderFailed || isBlankPage ? 'hidden' : 'block w-full h-auto rounded-md'}
        style={
          isDarkTheme
            ? {
                filter: 'invert(0.9) hue-rotate(180deg) contrast(1.06)',
              }
            : {
                mixBlendMode: 'multiply',
                filter: 'contrast(1.05)',
              }
        }
      />
    </div>
  );
};

export const PdfDocumentViewer: React.FC<PdfDocumentViewerProps> = ({
  sourceUrl,
  title,
  lang,
  bookId,
  initialPage,
  originPageUrl,
  onServerSaveProgress,
  onConvertedToEbook,
  onSessionExitSummary,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const streamUrl = resolveProxyPdfUrl(sourceUrl, title, false);
  const bookKey = useMemo(() => (bookId ? `book:${bookId}` : `pdf:${sourceUrl || title}`), [bookId, sourceUrl, title]);

  // Core PDF state
  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [toc, setToc] = useState<PdfTocItem[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);

  // Reflowable Ebook Typography Mode (default — zero manual switching) vs Original PDF fallback
  const [viewMode, setViewMode] = useState<'reflow' | 'original'>('reflow');
  const [extractedPages, setExtractedPages] = useState<Record<number, ExtractedEbookPage>>({});
  const [scrollWindowEnd, setScrollWindowEnd] = useState(3);
  const [ocrLoadingPage, setOcrLoadingPage] = useState<number | null>(null);
  const [ocrErrorByPage, setOcrErrorByPage] = useState<Record<number, string>>({});
  const [speakingPageNum, setSpeakingPageNum] = useState<number | null>(null);
  const [autoUploadToast, setAutoUploadToast] = useState<string | null>(null);
  const ocrInFlightRef = useRef<Set<number>>(new Set());
  const ocrAttemptedRef = useRef<Set<number>>(new Set());
  const extractedPagesRef = useRef<Record<number, ExtractedEbookPage>>({});
  const sessionStartPageRef = useRef<number>(1);
  const visitedPagesRef = useRef<Set<number>>(new Set([1]));
  useEffect(() => {
    extractedPagesRef.current = extractedPages;
  }, [extractedPages]);
  useEffect(() => {
    return () => {
      stopExpressiveSpeech();
    };
  }, []);

  // Immersive chrome, fullscreen & RTL auto-detection
  const readerRootRef = useRef<HTMLDivElement>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoDetectedRtl, setAutoDetectedRtl] = useState(() => /[\u0600-\u06FF\u0750-\u077F]/.test(title || ''));
  const [copiedNotice, setCopiedNotice] = useState(false);

  // In-PDF Full-Text Search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [searchRunning, setSearchRunning] = useState(false);
  const [searchScannedPages, setSearchScannedPages] = useState(0);
  const [searchResults, setSearchResults] = useState<Array<{ pageNumber: number; snippet: string; count: number }>>([]);
  const searchAbortRef = useRef(0);

  // Reader Typography Preferences (persisted)
  const [prefs, setPrefs] = useState<ReaderPreferences>(() => loadReaderPreferences());
  const palette = useMemo(() => resolveReaderPalette(prefs), [prefs]);
  const fontCss = useMemo(
    () => resolveFontCss(prefs.fontFamily, prefs.customFontFamily),
    [prefs.fontFamily, prefs.customFontFamily]
  );
  const colMaxWidth = useMemo(() => resolveColumnMaxWidth(prefs.widthMode), [prefs.widthMode]);
  const horizPad = useMemo(() => resolveHorizontalPadding(prefs.marginMode), [prefs.marginMode]);
  const normalizedLayout = useMemo(() => normalizeLayoutMode(prefs.layoutMode), [prefs.layoutMode]);
  const isRtlReading = useMemo(() => {
    if (prefs.readingDirection === 'rtl') return true;
    if (prefs.readingDirection === 'ltr') return false;
    return autoDetectedRtl;
  }, [prefs.readingDirection, autoDetectedRtl]);

  // Drawers & Lightweight Panels
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiTab, setAiTab] = useState<'explain' | 'qa' | 'summary' | 'vocab'>('explain');
  const [bookmarks, setBookmarks] = useState<BookBookmarkItem[]>([]);
  const [pageJumpInput, setPageJumpInput] = useState('1');

  // Inline Paragraph Translations (blockId -> translated string)
  const [inlineTranslations, setInlineTranslations] = useState<Record<string, { loading?: boolean; text?: string; error?: string }>>({});
  // Page-level Visual/Clean AI Translations (pageNumber -> translation)
  const [pageTranslations, setPageTranslations] = useState<Record<number, { loading?: boolean; text?: string; error?: string }>>({});
  // Precision Split-View 1-to-1 Aligned Page Translation (keyed by `${pageNumber}_${targetLang}`)
  const [precisionPanelOpen, setPrecisionPanelOpen] = useState(false);
  const [precisionTargetLang, setPrecisionTargetLang] = useState<PrecisionTargetLang>(() => (lang === 'en' ? 'en' : 'zh'));
  const [precisionTranslations, setPrecisionTranslations] = useState<Record<string, PrecisionPageTranslationState>>({});
  const precisionInFlightRef = useRef<Set<string>>(new Set());
  // Whole-PDF to Electronic Book Conversion Progress
  const [convertingEbook, setConvertingEbook] = useState<WholePdfConversionProgress | null>(null);
  const [convertEbookError, setConvertEbookError] = useState('');

  // Floating Text Selection Action Bar
  const [selectionAction, setSelectionAction] = useState<{ text: string; blockId?: string } | null>(null);

  // Tap-Any-Word AI Annotation Card
  const [wordCard, setWordCard] = useState<{
    word: string;
    context: string;
    loading: boolean;
    entry: WordLookupEntry | null;
    error: string;
    saved: boolean;
  } | null>(null);
  const wordCardRef = useRef(wordCard);
  wordCardRef.current = wordCard;

  // AI Deep Explanation State
  const [deepExplainLoading, setDeepExplainLoading] = useState(false);
  const [deepExplainText, setDeepExplainText] = useState('');
  const [deepExplainTarget, setDeepExplainTarget] = useState('');
  const [deepExplainError, setDeepExplainError] = useState('');

  // Whole-Book AI Q&A State
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaHistory, setQaHistory] = useState<Array<{ role: 'user' | 'assistant'; content: string; cited?: string[] }>>([]);
  const [wholeBookIndexedPages, setWholeBookIndexedPages] = useState(0);
  const wholeBookChunksRef = useRef<Array<{ pageNumber: number; label: string; text: string }>>([]);

  // AI Summary State
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryScope, setSummaryScope] = useState<'paragraph' | 'chapter' | 'book'>('chapter');
  const [summaryText, setSummaryText] = useState('');
  const [summaryError, setSummaryError] = useState('');

  // Personal Vocabulary Bank
  const [vocabItems, setVocabItems] = useState<SavedVocabItem[]>([]);
  const [vocabLoading, setVocabLoading] = useState(false);
  const [editingPageInline, setEditingPageInline] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const lastSyncedOcrCountRef = useRef(0);

  const updatePrefs = useCallback((patch: Partial<ReaderPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveReaderPreferences(next);
      return next;
    });
  }, []);

  // Virtual scroll state for large multi-hundred-page PDFs
  const measuredPageHeightsRef = useRef<Map<number, number>>(new Map());
  const [pdfVirtualScrollTop, setPdfVirtualScrollTop] = useState(0);
  const [pdfViewportHeight, setPdfViewportHeight] = useState(720);
  const [pdfHeightVersion, setPdfHeightVersion] = useState(0);
  const restoredPdfScrollRef = useRef(false);
  const latestPdfProgressRef = useRef({
    pageNumber: 1,
    totalPages: 0,
    progress: 0,
    scrollRatio: 0,
  });

  // Load saved progress & bookmarks for this book (preferring server-saved initialPage when present)
  useEffect(() => {
    const saved = loadBookProgress(bookKey);
    const preferredPage =
      typeof initialPage === 'number' && initialPage >= 1
        ? initialPage
        : saved?.pageNumber && saved.pageNumber >= 1
          ? saved.pageNumber
          : 1;
    setPageNumber(preferredPage);
    sessionStartPageRef.current = preferredPage;
    visitedPagesRef.current = new Set([preferredPage]);
    setScrollWindowEnd(Math.max(3, preferredPage + 2));
    setBookmarks(Array.isArray(saved?.bookmarks) ? saved.bookmarks : []);
    restoredPdfScrollRef.current = false;
  }, [bookKey, initialPage]);

  // Persist reading progress to localStorage + server (debounced) whenever page or bookmarks change
  useEffect(() => {
    if (pageCount <= 0) return;
    visitedPagesRef.current.add(pageNumber);
    setPageJumpInput(String(pageNumber));
    const scrollRatio = pageNumber / Math.max(1, pageCount);
    const progressPct = Math.min(100, Math.max(1, Math.round(scrollRatio * 100)));
    latestPdfProgressRef.current = {
      pageNumber,
      totalPages: pageCount,
      progress: progressPct,
      scrollRatio,
    };
    saveBookProgress({
      bookKey,
      title,
      sourceUrl,
      pageNumber,
      totalPages: pageCount,
      scrollRatio,
      progressPct,
      bookmarks,
      updatedAt: new Date().toISOString(),
    });
    if (!onServerSaveProgress) return;
    const timer = window.setTimeout(() => {
      onServerSaveProgress({
        pageNumber,
        totalPages: pageCount,
        progress: progressPct,
        scrollRatio,
        keepalive: false,
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [bookKey, title, sourceUrl, pageNumber, pageCount, bookmarks, onServerSaveProgress]);

  // Guaranteed server flush on pagehide / visibilitychange / unmount
  useEffect(() => {
    if (!onServerSaveProgress) return;
    const flush = () => {
      const p = latestPdfProgressRef.current;
      if (p.totalPages <= 0) return;
      onServerSaveProgress({
        pageNumber: p.pageNumber,
        totalPages: p.totalPages,
        progress: p.progress,
        scrollRatio: p.scrollRatio,
        keepalive: true,
      });
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [onServerSaveProgress]);

  // Load PDF document via pdfjs-dist
  useEffect(() => {
    let cancelled = false;
    setPdfProxy(null);
    setPageCount(0);
    setToc([]);
    ocrInFlightRef.current.clear();
    ocrAttemptedRef.current.clear();
    setOcrErrorByPage({});
    stopExpressiveSpeech();
    setSpeakingPageNum(null);
    // Restore previously AI-recognized reflow pages immediately from local cache
    let cachedPages: Record<number, ExtractedEbookPage> = {};
    try {
      const raw = localStorage.getItem(`earth_one_pdf_ocr_v1:${bookKey}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          cachedPages = parsed;
        }
      }
    } catch {
      cachedPages = {};
    }
    setExtractedPages(cachedPages);
    extractedPagesRef.current = cachedPages;
    setInlineTranslations({});
    setWordCard(null);
    setSelectionAction(null);
    setDeepExplainText('');
    setQaHistory([]);
    setSummaryText('');
    wholeBookChunksRef.current = [];
    setWholeBookIndexedPages(0);
    setError('');
    setStatus(isZh ? '正在智能解析并精排书籍页面…' : 'Preparing reflowable book edition…');

    const task = getDocument({
      url: streamUrl,
      withCredentials: false,
      cMapUrl: '/pdfjs-assets/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs-assets/standard_fonts/',
      wasmUrl: '/pdfjs-assets/wasm/',
      iccUrl: '/pdfjs-assets/iccs/',
      rangeChunkSize: 131072,
      disableAutoFetch: true,
      disableStream: false,
    });

    task.promise
      .then(async (pdf) => {
        if (cancelled) return;
        setPdfProxy(pdf);
        setPageCount(pdf.numPages);
        setStatus('');
        const outline = await extractPdfToc(pdf);
        if (!cancelled) {
          setToc(outline);
          const outlineSample = outline.slice(0, 8).map((o) => o.title).join(' ');
          if (/[\u0600-\u06FF\u0750-\u077F]/.test(`${title} ${outlineSample}`)) {
            setAutoDetectedRtl(true);
          } else {
            // Check page 1 text sample to detect Arabic/RTL PDFs automatically
            try {
              const p1 = await pdf.getPage(1);
              const tc = await p1.getTextContent();
              const sample = (tc.items as any[])
                .slice(0, 120)
                .map((it) => (typeof it?.str === 'string' ? it.str : ''))
                .join(' ');
              const arChars = (sample.match(/[\u0600-\u06FF\u0750-\u077F]/g) || []).length;
              const latinOrCjk = (sample.match(/[A-Za-z\u4E00-\u9FFF]/g) || []).length;
              if (!cancelled && arChars >= 12 && arChars >= latinOrCjk * 0.45) {
                setAutoDetectedRtl(true);
              }
            } catch {
              // ignore scanned cover page
            }
          }
        }
      })
      .catch((reason) => {
        if (cancelled) return;
        const msg = reason instanceof Error ? reason.message : String(reason);
        setError(
          isZh
            ? `直读载入遇到网络波动（${msg}），请点击下方「重新载入」重试站内直接阅读。`
            : `Direct reading hit a network hiccup (${msg}). Click Reload below to retry.`
        );
        setStatus('');
      });

    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [streamUrl, isZh, title, reloadSeq]);

  // Sync fullscreen state with browser document.fullscreenElement
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await (readerRootRef.current || document.documentElement).requestFullscreen();
      }
    } catch {
      // Fallback: toggle chrome cleanly if browser restricts fullscreen API inside iframe
      setChromeVisible((v) => !v);
    }
  }, []);

  // Load server-synced PDF bookmarks when bookId is present (merging with local bookmarks)
  useEffect(() => {
    if (!bookId) return;
    let cancelled = false;
    fetch(`/api/library/books/${encodeURIComponent(bookId)}/annotations`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.annotations)) return;
        const serverBms: BookBookmarkItem[] = data.annotations
          .filter((a: any) => a?.kind === 'bookmark' && Number.isFinite(Number(a?.pageNumber)))
          .map((a: any) => ({
            id: String(a.id),
            pageNumber: Number(a.pageNumber),
            label: a.chapterTitle || `第 ${a.pageNumber} 页`,
            excerpt: String(a.quote || a.note || '').slice(0, 90),
            createdAt: String(a.createdAt || new Date().toISOString()),
          }));
        if (serverBms.length > 0) {
          setBookmarks((prev) => {
            const byPage = new Map<number, BookBookmarkItem>();
            for (const b of [...serverBms, ...prev]) {
              if (!byPage.has(b.pageNumber)) byPage.set(b.pageNumber, b);
            }
            return Array.from(byPage.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  // Async batched full-text search across the PDF with cancellation
  const runPdfSearch = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      const token = ++searchAbortRef.current;
      setActiveSearchQuery(q);
      setSearchResults([]);
      setSearchScannedPages(0);
      if (!q || !pdfProxy || pageCount <= 0) {
        setSearchRunning(false);
        return;
      }
      setSearchRunning(true);
      const needle = q.toLowerCase();
      const hits: Array<{ pageNumber: number; snippet: string; count: number }> = [];
      for (let p = 1; p <= pageCount; p++) {
        if (searchAbortRef.current !== token) return;
        try {
          const page = await pdfProxy.getPage(p);
          const tc = await page.getTextContent({ includeMarkedContent: false });
          const text = (tc.items as any[])
            .map((it) => (typeof it?.str === 'string' ? it.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          const lower = text.toLowerCase();
          let idx = lower.indexOf(needle);
          if (idx !== -1) {
            let count = 0;
            let scan = idx;
            while (scan !== -1) {
              count += 1;
              scan = lower.indexOf(needle, scan + needle.length);
            }
            const start = Math.max(0, idx - 34);
            const end = Math.min(text.length, idx + needle.length + 56);
            const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
            hits.push({ pageNumber: p, snippet, count });
            if (searchAbortRef.current === token) {
              setSearchResults([...hits]);
            }
          }
        } catch {
          // ignore unreadable/scanned page
        }
        if (p % 6 === 0 || p === pageCount) {
          if (searchAbortRef.current === token) {
            setSearchScannedPages(p);
          }
          // Yield to UI thread so large PDFs stay responsive
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }
      if (searchAbortRef.current === token) {
        setSearchRunning(false);
      }
    },
    [pdfProxy, pageCount]
  );

  const persistCachedOcrPage = useCallback(
    (pNum: number, pageData: ExtractedEbookPage) => {
      try {
        const key = `earth_one_pdf_ocr_v1:${bookKey}`;
        const raw = localStorage.getItem(key);
        const map: Record<number, ExtractedEbookPage> = raw ? JSON.parse(raw) : {};
        map[pNum] = pageData;
        // Cap cache at 45 recognized pages per book to stay well within localStorage quota
        const keys = Object.keys(map)
          .map(Number)
          .filter((n) => Number.isFinite(n))
          .sort((a, b) => b - a)
          .slice(0, 45);
        const trimmed: Record<number, ExtractedEbookPage> = {};
        for (const k of keys) trimmed[k] = map[k];
        localStorage.setItem(key, JSON.stringify(trimmed));
      } catch {
        // ignore storage quota errors
      }
    },
    [bookKey]
  );

  // Extract structured reflowable content for active page(s), with automatic zero-click AI Vision OCR
  const ensurePageExtracted = useCallback(
    async (targetPage: number, autoOcr = true, forceRetryOcr = false): Promise<ExtractedEbookPage | null> => {
      if (!pdfProxy || targetPage < 1 || targetPage > pdfProxy.numPages) return null;
      const existing = extractedPagesRef.current[targetPage];
      if (existing && (!autoOcr || !existing.isLikelyScanned || existing.ocrApplied)) {
        return existing;
      }

      const extracted = existing || (await extractStructuredPdfPage(pdfProxy, targetPage));
      const needsAiOcr = Boolean(
        extracted.isLikelyScanned ||
        extracted.extractionIssue === 'garbled_arabic' ||
        extracted.extractionIssue === 'garbled_numeric' ||
        extracted.plainText.trim().length < 18
      );

      if (!existing) {
        setExtractedPages((prev) => (prev[targetPage] ? prev : { ...prev, [targetPage]: extracted }));
      }
      if (extracted.dir === 'rtl' && !needsAiOcr) {
        setAutoDetectedRtl(true);
      }

      // Automatically run AI Vision OCR so the user NEVER needs to manually switch modes or tap OCR
      if (
        autoOcr &&
        needsAiOcr &&
        !extracted.ocrApplied &&
        !ocrInFlightRef.current.has(targetPage) &&
        (forceRetryOcr || !ocrAttemptedRef.current.has(targetPage))
      ) {
        ocrInFlightRef.current.add(targetPage);
        ocrAttemptedRef.current.add(targetPage);
        setOcrErrorByPage((prev) => {
          if (!prev[targetPage]) return prev;
          const copy = { ...prev };
          delete copy[targetPage];
          return copy;
        });
        setOcrLoadingPage(targetPage);
        try {
          const jpeg = await renderPdfPageToJpegDataUrl(pdfProxy, targetPage, 0.96, {
            maxEdge: 860,
            quality: 0.6,
          });

          const applyOcrText = (rawText: string, isFinal: boolean): ExtractedEbookPage => {
            const trimmed = rawText.trim();
            const blocks = parseOcrMarkdownToBlocks(trimmed, targetPage);
            const hasArabic = /[\u0600-\u06FF]/.test(trimmed);
            const ocrPage: ExtractedEbookPage = {
              pageNumber: targetPage,
              dir: hasArabic ? 'rtl' : 'ltr',
              blocks,
              plainText: trimmed,
              isLikelyScanned: false,
              ocrApplied: isFinal,
            };
            if (hasArabic) setAutoDetectedRtl(true);
            setExtractedPages((prev) => ({ ...prev, [targetPage]: ocrPage }));
            if (isFinal) persistCachedOcrPage(targetPage, ocrPage);
            return ocrPage;
          };

          // Stream OCR live so the first paragraph renders in < 1s instead of waiting for the full page
          const streamRes = await fetch('/api/library/ai/ocr-page-stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pageImageBase64: jpeg,
              pageNumber: targetPage,
              bookTitle: title,
              language: lang,
            }),
          });

          if (streamRes.ok && streamRes.body) {
            const reader = streamRes.body.getReader();
            const decoder = new TextDecoder();
            let sseBuf = '';
            let accText = '';
            let lastFlushAt = 0;
            let streamError = '';

            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              sseBuf += decoder.decode(value, { stream: true });
              const events = sseBuf.split('\n\n');
              sseBuf = events.pop() || '';
              for (const ev of events) {
                const line = ev.trim();
                if (!line.startsWith('data:')) continue;
                try {
                  const payload = JSON.parse(line.slice(5).trim());
                  if (typeof payload.delta === 'string' && payload.delta) {
                    accText += payload.delta;
                    const now = performance.now();
                    if (accText.trim().length >= 16 && now - lastFlushAt >= 90) {
                      lastFlushAt = now;
                      applyOcrText(accText, false);
                    }
                  } else if (payload.done && typeof payload.text === 'string' && payload.text.trim()) {
                    accText = payload.text;
                  } else if (payload.error) {
                    streamError = String(payload.error);
                  }
                } catch {
                  // ignore partial SSE JSON
                }
              }
            }

            if (accText.trim()) {
              return applyOcrText(accText, true);
            }
            if (streamError) {
              setOcrErrorByPage((prev) => ({ ...prev, [targetPage]: streamError }));
              return extracted;
            }
          }

          // Fallback to non-streaming endpoint if SSE body unavailable
          const res = await fetch('/api/library/ai/ocr-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pageImageBase64: jpeg,
              pageNumber: targetPage,
              bookTitle: title,
              language: lang,
            }),
          });
          const data = await res.json();
          if (res.ok && data?.success && typeof data.text === 'string' && data.text.trim()) {
            return applyOcrText(data.text, true);
          }
          setOcrErrorByPage((prev) => ({
            ...prev,
            [targetPage]: data?.error || (isZh ? '本页暂未识别到清晰文字，可重试或查看原版页。' : 'Could not recognize text on this page.'),
          }));
        } catch {
          setOcrErrorByPage((prev) => ({
            ...prev,
            [targetPage]: isZh ? 'AI 自动识字暂时繁忙，可点击重试或切换原版页。' : 'AI OCR temporarily unavailable.',
          }));
        } finally {
          ocrInFlightRef.current.delete(targetPage);
          setOcrLoadingPage((cur) => (cur === targetPage ? null : cur));
        }
      }

      return extracted;
    },
    [pdfProxy, title, lang, isZh, persistCachedOcrPage]
  );

  // Extract active page FIRST immediately, then prefetch 3 upcoming pages + previous page in parallel
  useEffect(() => {
    if (!pdfProxy || viewMode !== 'reflow') return;
    let cancelled = false;

    const parallelPrefetch: number[] = [];
    for (const offset of [1, 2, 3, -1]) {
      const candidate = pageNumber + offset;
      if (candidate >= 1 && candidate <= pdfProxy.numPages && !parallelPrefetch.includes(candidate)) {
        if (offset === -1 && normalizedLayout !== 'scroll') continue;
        parallelPrefetch.push(candidate);
      }
    }

    (async () => {
      // 1. Fire current page immediately with highest priority
      await ensurePageExtracted(pageNumber, true, false);
      if (cancelled || parallelPrefetch.length === 0) return;
      // 2. Parallel prefetch next 3 pages so turning pages is instantaneous
      await Promise.allSettled(parallelPrefetch.map((lp) => ensurePageExtracted(lp, true, false)));
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfProxy, pageNumber, normalizedLayout, viewMode, ensurePageExtracted]);

  const handleCloseWithSummary = useCallback(() => {
    stopExpressiveSpeech();
    if (onSessionExitSummary && pageCount > 0) {
      const visited = Array.from(visitedPagesRef.current)
        .filter((p) => p >= 1 && p <= pageCount)
        .sort((a, b) => a - b);
      const startPage = visited[0] ?? sessionStartPageRef.current ?? 1;
      const endPage = Math.max(pageNumber, visited[visited.length - 1] ?? pageNumber);
      const spanRead = Math.max(visited.length, endPage - startPage + 1);
      if (spanRead >= 2 || endPage !== startPage) {
        const samplePages: number[] = [];
        const sourceList =
          visited.length >= 2
            ? visited
            : Array.from({ length: Math.min(8, endPage - startPage + 1) }, (_, idx) =>
                Math.min(endPage, startPage + Math.round((idx * (endPage - startPage)) / Math.max(1, Math.min(7, endPage - startPage))))
              );
        const step = Math.max(1, Math.floor(sourceList.length / 8));
        for (let i = 0; i < sourceList.length && samplePages.length < 8; i += step) {
          if (!samplePages.includes(sourceList[i])) samplePages.push(sourceList[i]);
        }
        if (!samplePages.includes(endPage)) samplePages.push(endPage);

        const cachedParts = samplePages
          .map((p) => {
            const ep = extractedPagesRef.current[p];
            if (!ep?.plainText?.trim()) return '';
            return `【第 ${p} 页】\n${ep.plainText.trim().slice(0, 950)}`;
          })
          .filter(Boolean);

        const basePayload = {
          bookId,
          bookTitle: title,
          formatType: 'pdf' as const,
          startPage,
          endPage,
          pagesRead: spanRead,
          totalPages: pageCount,
          progressPct: Math.min(100, Math.max(1, Math.round((endPage / Math.max(1, pageCount)) * 100))),
        };

        if (cachedParts.length >= 1 || !pdfProxy) {
          onSessionExitSummary({
            ...basePayload,
            excerpt: cachedParts.join('\n\n').slice(0, 8000),
          });
        } else {
          const proxySnapshot = pdfProxy;
          void (async () => {
            const harvested: string[] = [];
            for (const p of samplePages.slice(0, 5)) {
              try {
                const pg = await proxySnapshot.getPage(p);
                const tc = await pg.getTextContent({ includeMarkedContent: false });
                const txt = (tc.items as any[])
                  .map((it) => (typeof it?.str === 'string' ? it.str : ''))
                  .join(' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                if (txt.length >= 20) {
                  harvested.push(`【第 ${p} 页】\n${txt.slice(0, 1000)}`);
                }
              } catch {
                // ignore unparsed page
              }
            }
            onSessionExitSummary({
              ...basePayload,
              excerpt: harvested.join('\n\n').slice(0, 8000),
            });
          })();
        }
      }
    }
    onClose?.();
  }, [onSessionExitSummary, onClose, pageCount, pageNumber, bookId, title, pdfProxy]);

  // Auto-sync AI-recognized reflowable pages back to library server in the background
  useEffect(() => {
    if (!bookId || bookId.startsWith('local_')) return;
    const readyPages = Object.values(extractedPages)
      .filter((p) => p && !p.isLikelyScanned && p.plainText.trim().length >= 20)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    const ocrCount = readyPages.filter((p) => p.ocrApplied).length;
    if (ocrCount === 0 || ocrCount <= lastSyncedOcrCountRef.current) return;

    const timer = window.setTimeout(async () => {
      try {
        const chapters = readyPages.map((p) => ({
          id: `pdf_p_${p.pageNumber}`,
          title: isZh ? `第 ${p.pageNumber} 页` : `Page ${p.pageNumber}`,
          content: p.blocks.map((b) => (b.kind === 'h1' ? `## ${b.text}` : b.kind === 'h2' ? `### ${b.text}` : b.text)).join('\n\n'),
        }));
        const hasAr = readyPages.some((p) => p.dir === 'rtl');
        const hasZh = !hasAr && readyPages.some((p) => /[\u4e00-\u9fff]/.test(p.plainText));
        const res = await fetch(`/api/library/books/${encodeURIComponent(bookId)}/ebook-chapters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapters,
            language: hasAr ? 'ar' : hasZh ? 'zh' : 'en',
            pageCount: Math.max(pageCount, readyPages.length),
          }),
        });
        if (res.ok) {
          lastSyncedOcrCountRef.current = ocrCount;
          setAutoUploadToast(
            isZh
              ? `已自动完成 AI 识字精排并同步上传（共 ${readyPages.length} 页精排文字已存档）`
              : `Auto-typeset & synced ${readyPages.length} pages to library`
          );
          window.setTimeout(() => setAutoUploadToast(null), 3500);
        }
      } catch {
        // non-blocking background sync
      }
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [bookId, extractedPages, pageCount, isZh]);

  // Auto-sync AI-recognized reflowable pages back to library server in the background
  useEffect(() => {
    if (!bookId || bookId.startsWith('local_')) return;
    const readyPages = Object.values(extractedPages)
      .filter((p) => p && !p.isLikelyScanned && p.plainText.trim().length >= 20)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    const ocrCount = readyPages.filter((p) => p.ocrApplied).length;
    if (ocrCount === 0 || ocrCount <= lastSyncedOcrCountRef.current) return;

    const timer = window.setTimeout(async () => {
      try {
        const chapters = readyPages.map((p) => ({
          id: `pdf_p_${p.pageNumber}`,
          title: isZh ? `第 ${p.pageNumber} 页` : `Page ${p.pageNumber}`,
          content: p.blocks.map((b) => (b.kind === 'h1' ? `## ${b.text}` : b.kind === 'h2' ? `### ${b.text}` : b.text)).join('\n\n'),
        }));
        const hasAr = readyPages.some((p) => p.dir === 'rtl');
        const hasZh = !hasAr && readyPages.some((p) => /[\u4e00-\u9fff]/.test(p.plainText));
        const res = await fetch(`/api/library/books/${encodeURIComponent(bookId)}/ebook-chapters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapters,
            language: hasAr ? 'ar' : hasZh ? 'zh' : 'en',
            pageCount: Math.max(pageCount, readyPages.length),
          }),
        });
        if (res.ok) {
          lastSyncedOcrCountRef.current = ocrCount;
          setAutoUploadToast(
            isZh
              ? `已自动完成 AI 识字精排并同步上传（共 ${readyPages.length} 页精排文字已存档）`
              : `Auto-typeset & synced ${readyPages.length} pages to library`
          );
          window.setTimeout(() => setAutoUploadToast(null), 3500);
        }
      } catch {
        // non-blocking background sync
      }
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [bookId, extractedPages, pageCount, isZh]);

  // Expressive human-voice readout for any PDF reflow page
  const handleSpeakPage = useCallback(
    (pNum: number, text?: string) => {
      if (speakingPageNum === pNum) {
        stopExpressiveSpeech();
        setSpeakingPageNum(null);
        return;
      }
      const content = (text || extractedPagesRef.current[pNum]?.plainText || '').trim();
      if (!content) return;
      const detectedLang = /[\u0600-\u06FF]/.test(content)
        ? 'ar'
        : /[\u4e00-\u9fff]/.test(content)
          ? 'zh'
          : 'en';
      setSpeakingPageNum(pNum);
      void speakExpressively({
        text: content.slice(0, 1200),
        lang: detectedLang,
        module: 'library',
        emotion: 'storyteller',
        onEnd: () => setSpeakingPageNum((cur) => (cur === pNum ? null : cur)),
        onError: () => setSpeakingPageNum((cur) => (cur === pNum ? null : cur)),
      });
    },
    [speakingPageNum]
  );

  // Auto-load next pages seamlessly as user scrolls down in continuous scroll mode
  useEffect(() => {
    if (viewMode !== 'reflow' || prefs.layoutMode !== 'scroll' || !pdfProxy || scrollWindowEnd >= pageCount) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setScrollWindowEnd((prev) => Math.min(pageCount, prev + 3));
        }
      },
      { root, rootMargin: '500px 0px' }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [viewMode, prefs.layoutMode, pdfProxy, scrollWindowEnd, pageCount]);

  // Background whole-book text indexing for Whole-Book Context AI Q&A & Book Summary
  useEffect(() => {
    if (!pdfProxy || pageCount <= 0) return;
    let cancelled = false;

    (async () => {
      const maxIndexPages = Math.min(pageCount, 80);
      const step = pageCount > 80 ? Math.ceil(pageCount / 80) : 1;
      const chunks: Array<{ pageNumber: number; label: string; text: string }> = [];
      for (let p = 1; p <= pageCount && chunks.length < maxIndexPages; p += step) {
        if (cancelled) return;
        try {
          const page = await pdfProxy.getPage(p);
          const tc = await page.getTextContent();
          const text = (tc.items as any[])
            .map((it) => (typeof it?.str === 'string' ? it.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (text.length > 20) {
            chunks.push({ pageNumber: p, label: `第 ${p} 页`, text: text.slice(0, 2400) });
          }
        } catch {
          // skip unreadable page
        }
        if (chunks.length % 10 === 0 && !cancelled) {
          wholeBookChunksRef.current = [...chunks];
          setWholeBookIndexedPages(chunks.length);
        }
      }
      if (!cancelled) {
        wholeBookChunksRef.current = chunks;
        setWholeBookIndexedPages(chunks.length);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfProxy, pageCount]);

  // Load Personal Vocabulary Bank
  const fetchVocabulary = useCallback(async () => {
    setVocabLoading(true);
    try {
      const res = await fetch('/api/library/vocabulary');
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setVocabItems(data.items);
      }
    } catch {
      // ignore
    } finally {
      setVocabLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchVocabulary();
  }, [fetchVocabulary]);

  // Keyboard navigation in paged / spread / original modes (RTL-aware)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setChromeVisible(true);
        return;
      }
      const step = normalizedLayout === 'spread' && viewMode === 'original' ? 2 : 1;
      if (e.key === 'ArrowRight') {
        if (normalizedLayout !== 'scroll') {
          setPageNumber((p) =>
            isRtlReading ? Math.max(1, p - step) : Math.min(Math.max(1, pageCount), p + step)
          );
        }
      } else if (e.key === 'ArrowLeft') {
        if (normalizedLayout !== 'scroll') {
          setPageNumber((p) =>
            isRtlReading ? Math.min(Math.max(1, pageCount), p + step) : Math.max(1, p - step)
          );
        }
      } else if (e.key === 'PageDown') {
        if (normalizedLayout !== 'scroll') {
          setPageNumber((p) => Math.min(Math.max(1, pageCount), p + step));
        }
      } else if (e.key === 'PageUp') {
        if (normalizedLayout !== 'scroll') {
          setPageNumber((p) => Math.max(1, p - step));
        }
      } else if (e.key === 'Escape') {
        setWordCard(null);
        setSelectionAction(null);
        setSettingsOpen(false);
        setTocOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [normalizedLayout, viewMode, pageCount, isRtlReading]);

  const pageTouchStartXRef = useRef<number | null>(null);
  const pageTouchStartYRef = useRef<number | null>(null);

  const handlePageTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    if (viewMode === 'original' || normalizedLayout === 'scroll') return;
    if (aiDrawerOpen || settingsOpen || tocOpen || wordCard) return;
    pageTouchStartXRef.current = e.touches[0].clientX;
    pageTouchStartYRef.current = e.touches[0].clientY;
  }, [aiDrawerOpen, normalizedLayout, settingsOpen, tocOpen, viewMode, wordCard]);

  const handlePageTouchEnd = useCallback((e: React.TouchEvent) => {
    const startX = pageTouchStartXRef.current;
    const startY = pageTouchStartYRef.current;
    pageTouchStartXRef.current = null;
    pageTouchStartYRef.current = null;
    if (startX == null || startY == null) return;
    if (viewMode === 'original' || normalizedLayout === 'scroll') return;
    if (aiDrawerOpen || settingsOpen || tocOpen || wordCard) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    const swipeLeft = dx < 0;
    const goNext = isRtlReading ? !swipeLeft : swipeLeft;
    setPageNumber((p) => (goNext ? Math.min(Math.max(1, pageCount), p + 1) : Math.max(1, p - 1)));
  }, [aiDrawerOpen, isRtlReading, normalizedLayout, pageCount, settingsOpen, tocOpen, viewMode, wordCard]);

  // Listen for text selection inside reflowable prose
  const handleProseMouseUp = useCallback(() => {
    const sel = window.getSelection();
    const txt = sel?.toString().trim() || '';
    if (txt.length >= 2 && txt.length <= 2800) {
      setSelectionAction({ text: txt });
    } else if (!txt) {
      setSelectionAction(null);
    }
  }, []);

  // Tap-any-word AI lookup
  const handleLookupWord = useCallback(
    async (rawWord: string, contextSentence: string) => {
      const cleaned = cleanWordToken(rawWord);
      if (!cleaned) return;
      setSelectionAction(null);
      setWordCard({
        word: cleaned,
        context: contextSentence.slice(0, 260),
        loading: true,
        entry: null,
        error: '',
        saved: vocabItems.some((v) => v.word.toLowerCase() === cleaned.toLowerCase()),
      });
      // 查词提速二轮（2026-12-01）：与 InstantWordCard 同链路——会话缓存零等待、
      // 9s 硬超时、partial 退避重取升级（此前裸 fetch 无超时不重取）。
      const ctx = contextSentence.slice(0, 300);
      const cacheKey = wordLookupCacheKey(cleaned, ctx, lang);
      const cached = getCachedWordLookup<WordLookupEntry>(cacheKey);
      if (cached && !cached.partial) {
        setWordCard((prev) => (prev ? { ...prev, loading: false, entry: cached } : null));
        return;
      }
      if (cached) {
        setWordCard((prev) => (prev ? { ...prev, loading: false, entry: cached } : null));
      }
      const payload = { word: cleaned, contextSentence: ctx, bookTitle: title, lang };
      const { entry, error } = await fetchWordLookupEntry<WordLookupEntry>(payload);
      if (entry) {
        setCachedWordLookup(cacheKey, entry);
        setWordCard((prev) => (prev && prev.word === cleaned ? { ...prev, loading: false, entry } : prev));
        if (entry.partial) {
          pollWordLookupUpgrade<WordLookupEntry>(
            payload,
            cacheKey,
            () => wordCardRef.current?.word !== cleaned,
            (upgraded) =>
              setWordCard((prev) => (prev && prev.word === cleaned ? { ...prev, entry: upgraded } : prev)),
            // 轮询耗尽（约 90s 富集仍未落地）：停 partial 态，不再无限等
            () =>
              setWordCard((prev) =>
                prev && prev.word === cleaned && prev.entry
                  ? { ...prev, entry: { ...prev.entry, partial: false } }
                  : prev,
              ),
          );
        }
      } else if (!cached) {
        setWordCard((prev) =>
          prev ? { ...prev, loading: false, error: error || '查词暂不可用' } : null
        );
      }
    },
    [title, lang, vocabItems]
  );

  const handleSaveWordToVocab = useCallback(async () => {
    if (!wordCard?.entry) return;
    try {
      const res = await fetch('/api/library/vocabulary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: wordCard.entry.word,
          lemma: wordCard.entry.lemma,
          reading: wordCard.entry.reading,
          partOfSpeech: wordCard.entry.partOfSpeech,
          root: wordCard.entry.root,
          meaning: wordCard.entry.meaning,
          usage: wordCard.entry.usage,
          contextSentence: wordCard.context,
          example: wordCard.entry.example,
          bookId: bookKey,
          bookTitle: title,
        }),
      });
      const data = await res.json();
      if (data?.success && data.item) {
        setWordCard((prev) => (prev ? { ...prev, saved: true } : null));
        setVocabItems((prev) => [data.item, ...prev.filter((i) => i.id !== data.item.id)]);
      }
    } catch {
      // ignore
    }
  }, [wordCard, bookKey, title]);

  const handleDeleteVocab = useCallback(async (id: string) => {
    setVocabItems((prev) => prev.filter((v) => v.id !== id));
    try {
      await fetch(`/api/library/vocabulary/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
  }, []);

  // Inline Paragraph Translation
  const handleTranslateBlock = useCallback(
    async (blockId: string, text: string) => {
      setInlineTranslations((prev) => ({ ...prev, [blockId]: { loading: true } }));
      try {
        const res = await fetch('/api/library/ai/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, targetLang: lang === 'en' ? 'en' : 'zh', bookTitle: title }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || '翻译失败');
        setInlineTranslations((prev) => ({ ...prev, [blockId]: { text: data.translation } }));
      } catch (err: any) {
        setInlineTranslations((prev) => ({ ...prev, [blockId]: { error: err?.message || '翻译暂不可用' } }));
      }
    },
    [lang, title]
  );

  // Page-Level Precision 1-to-1 Aligned AI Translation (automatically uses high-res Vision OCR for scanned/CID-garbled PDF pages)
  const handleTranslatePageVisual = useCallback(
    async (
      targetPage: number,
      targetLangOverride?: PrecisionTargetLang,
      forceRefresh = false,
      openSplitPanel = true
    ) => {
      if (!pdfProxy) return;
      const tLang: PrecisionTargetLang = targetLangOverride || precisionTargetLang;
      const cacheKey = `${targetPage}_${tLang}`;
      if (openSplitPanel) {
        setPrecisionPanelOpen(true);
      }
      if (!forceRefresh && precisionInFlightRef.current.has(cacheKey)) return;

      precisionInFlightRef.current.add(cacheKey);
      setPageTranslations((prev) => ({ ...prev, [targetPage]: { loading: true } }));
      setPrecisionTranslations((prev) => ({
        ...prev,
        [cacheKey]: {
          loading: true,
          pageNumber: targetPage,
          targetLang: tLang,
          segments: prev[cacheKey]?.segments || [],
          glossary: prev[cacheKey]?.glossary || [],
        },
      }));

      try {
        const ep = extractedPages[targetPage];
        const cleanBlocks =
          ep && !ep.isLikelyScanned && Array.isArray(ep.blocks)
            ? ep.blocks
                .map((b) => String(b.text || '').trim())
                .filter((t) => t.length >= 2)
                .slice(0, 26)
            : [];
        const useVisual = !ep || ep.isLikelyScanned || cleanBlocks.length === 0;

        const targetChapterLabel = (() => {
          if (!toc.length) return '';
          let active = '';
          for (const item of toc) {
            if (item.pageNumber <= targetPage) active = item.title;
            else break;
          }
          return active;
        })();

        const callPrecisionEndpoint = async (forceImage: boolean) => {
          let body: Record<string, unknown>;
          if (forceImage) {
            const imageBase64 = await renderPdfPageToJpegDataUrl(pdfProxy, targetPage, 1.75);
            body = {
              bookId: bookId || bookKey,
              imageBase64,
              pageNumber: targetPage,
              bookTitle: title,
              chapterTitle: targetChapterLabel || undefined,
              targetLang: tLang,
            };
          } else {
            body = {
              bookId: bookId || bookKey,
              paragraphs: cleanBlocks,
              pageNumber: targetPage,
              bookTitle: title,
              chapterTitle: targetChapterLabel || undefined,
              targetLang: tLang,
            };
          }
          return fetch('/api/library/ai/translate-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        };

        let res = await callPrecisionEndpoint(useVisual);
        // If text layer turned out to be CID-garbled (422), automatically fall back to high-res page Vision translation
        if (!useVisual && res.status === 422) {
          res = await callPrecisionEndpoint(true);
        }

        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || '本页精确翻译失败');

        const fullText = String(data.fullTranslation || '').trim();
        setPageTranslations((prev) => ({ ...prev, [targetPage]: { text: fullText } }));
        setPrecisionTranslations((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            cached: Boolean(data.cached),
            pageNumber: targetPage,
            targetLang: tLang,
            sourceLanguage: data.sourceLanguage,
            segments: Array.isArray(data.segments) ? data.segments : [],
            glossary: Array.isArray(data.glossary) ? data.glossary : [],
            fullTranslation: fullText,
          },
        }));
      } catch (err: any) {
        const errMsg = err?.message || '本页精确翻译暂不可用，请稍后重试';
        setPageTranslations((prev) => ({
          ...prev,
          [targetPage]: { error: errMsg },
        }));
        setPrecisionTranslations((prev) => ({
          ...prev,
          [cacheKey]: {
            loading: false,
            error: errMsg,
            pageNumber: targetPage,
            targetLang: tLang,
            segments: [],
            glossary: [],
          },
        }));
      } finally {
        precisionInFlightRef.current.delete(cacheKey);
      }
    },
    [pdfProxy, extractedPages, precisionTargetLang, bookId, bookKey, title, toc]
  );

  // Auto-sync precision translation panel when turning PDF pages or switching target language
  useEffect(() => {
    if (!precisionPanelOpen || !pdfProxy || pageNumber < 1) return;
    const key = `${pageNumber}_${precisionTargetLang}`;
    if (!precisionTranslations[key]) {
      void handleTranslatePageVisual(pageNumber, precisionTargetLang, false, false);
    }
  }, [precisionPanelOpen, pdfProxy, pageNumber, precisionTargetLang, precisionTranslations, handleTranslatePageVisual]);

  // Convert ENTIRE PDF document into a Reflowable Electronic Book in one shot (no clicking page by page)
  const handleConvertWholePdfToEbook = useCallback(async () => {
    if (!pdfProxy || convertingEbook) return;
    setConvertEbookError('');
    setConvertingEbook({
      stage: 'extracting',
      currentPage: 0,
      totalPages: pdfProxy.numPages,
      cleanPages: 0,
      ocrPages: 0,
      message: isZh ? '正在解析整本 PDF 结构与章节…' : 'Analyzing full PDF structure…',
    });
    try {
      const result = await convertPdfDocumentToEbook(pdfProxy, title, {
        maxAutoOcrPages: 20,
        onProgress: (p) => setConvertingEbook(p),
        onBatchReady: (chapters, donePages, totalPages) => {
          setConvertingEbook((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              currentPage: Math.max(prev.currentPage, Math.min(totalPages, donePages)),
              message: isZh
                ? `已整理出 ${chapters.length} 个章节片段，继续处理剩余页面…`
                : `${chapters.length} chapter sections are ready; continuing with remaining pages…`,
            };
          });
        },
      });

      if (!result.chapters.length) {
        throw new Error(isZh ? '未能从该 PDF 提取有效正文，请继续使用高清原版直呈或单页 AI 翻译。' : 'No readable text could be extracted.');
      }

      if (bookId) {
        setConvertingEbook({
          stage: 'finalizing',
          currentPage: pdfProxy.numPages,
          totalPages: pdfProxy.numPages,
          cleanPages: result.cleanPages,
          ocrPages: result.ocrPages,
          message: isZh ? '正在保存整本电子版到书库…' : 'Saving electronic edition…',
        });
        const res = await fetch(`/api/library/books/${encodeURIComponent(bookId)}/ebook-chapters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapters: result.chapters,
            language: result.language,
            coverImageBase64: result.coverImage,
            pageCount: result.pageCount,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success || !data.book) {
          throw new Error(data?.error || '保存电子版失败');
        }
        setConvertingEbook(null);
        setAutoUploadToast(isZh ? '已整本 AI 极速识字精排并同步上传至书库。' : 'Full AI typeset edition synced to library.');
        window.setTimeout(() => setAutoUploadToast(null), 4000);
        if (onConvertedToEbook) {
          onConvertedToEbook(data.book as Book);
          return;
        }
      }

      // If no bookId or no callback, synthesize a full electronic Book object for immediate reading
      const syntheticBook: Book = {
        id: bookId || `ebook_${Date.now()}`,
        title,
        author: isZh ? 'PDF 电子版' : 'PDF Electronic Edition',
        language: result.language,
        category: result.language === 'ar' ? 'islamic_studies' : 'literature',
        coverImage: result.coverImage || '/assets/library/cover-little-prince.webp',
        description: isZh
          ? `共 ${result.pageCount} 页 · 已整本自动转为 ${result.chapters.length} 章节电子版`
          : `${result.pageCount} pages · Converted into ${result.chapters.length} electronic chapters`,
        source: 'Open Access',
        formatType: 'text',
        externalReadUrl: sourceUrl,
        readProgress: 0,
        chapters: result.chapters,
      };
      setConvertingEbook(null);
      if (onConvertedToEbook) {
        onConvertedToEbook(syntheticBook);
      }
    } catch (err: any) {
      setConvertingEbook(null);
      setConvertEbookError(err?.message || (isZh ? '整本转换暂不可用' : 'Conversion unavailable'));
    }
  }, [pdfProxy, convertingEbook, title, bookId, sourceUrl, isZh, onConvertedToEbook]);

  // AI Deep Explanation (6-dimension mentor breakdown, with Vision fallback for scanned/broken-encoding pages)
  const handleDeepExplain = useCallback(
    async (passageText?: string, targetPageNum?: number) => {
      const pNum = targetPageNum ?? pageNumber;
      const ep = extractedPages[pNum];
      const currentText = passageText?.trim() || (!ep?.isLikelyScanned ? ep?.plainText : '') || '';
      if (!currentText && !pdfProxy) return;

      setSelectionAction(null);
      setAiDrawerOpen(true);
      setAiTab('explain');
      setDeepExplainTarget(
        currentText ? currentText.slice(0, 140) : isZh ? `第 ${pNum} 页原版图像视觉精讲` : `Visual analysis of page ${pNum}`
      );
      setDeepExplainLoading(true);
      setDeepExplainError('');
      try {
        if (currentText) {
          const res = await fetch('/api/library/ai/deep-explain', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: currentText.slice(0, 4800),
              bookTitle: title,
              chapterTitle: `第 ${pNum} 页`,
              lang,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data?.success) throw new Error(data?.error || 'AI 精讲失败');
          setDeepExplainText(data.explanation || '');
        } else if (pdfProxy) {
          const pageImageBase64 = await renderPdfPageToJpegDataUrl(pdfProxy, pNum, 1.4);
          const res = await fetch('/api/library/ai/explain-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pageImageBase64,
              pageNumber: pNum,
              bookTitle: title,
              question: isZh ? '请准确识别本页核心内容并用中文进行精讲与翻译要点总结。' : 'Please transcribe key points and explain this page clearly.',
              lang,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data?.success) throw new Error(data?.error || '视觉精讲失败');
          setDeepExplainText(data.answer || data.explanation || '');
        }
      } catch (err: any) {
        setDeepExplainError(err?.message || 'AI 精讲暂不可用');
      } finally {
        setDeepExplainLoading(false);
      }
    },
    [extractedPages, pageNumber, pdfProxy, title, lang, isZh]
  );

  // Whole-Book AI Q&A
  const handleAskBookQa = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      const q = qaInput.trim();
      if (!q || qaLoading) return;
      setQaInput('');
      setQaHistory((prev) => [...prev, { role: 'user', content: q }]);
      setQaLoading(true);
      try {
        const chunks =
          wholeBookChunksRef.current.length > 0
            ? wholeBookChunksRef.current
            : Object.values(extractedPages).map((ep) => ({
                label: `第 ${ep.pageNumber} 页`,
                text: ep.plainText,
              }));
        const res = await fetch('/api/library/ai/book-qa', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: q,
            bookTitle: title,
            currentSectionText: extractedPages[pageNumber]?.plainText || '',
            fullBookChunks: chunks,
            history: qaHistory.slice(-6).map((m) => ({ role: m.role, content: m.content })),
            lang,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || '问答暂不可用');
        setQaHistory((prev) => [
          ...prev,
          { role: 'assistant', content: data.answer || '', cited: data.citedSections || [] },
        ]);
      } catch (err: any) {
        setQaHistory((prev) => [
          ...prev,
          { role: 'assistant', content: err?.message || 'ONE AI 阅读问答暂时不可用，请稍后重试。' },
        ]);
      } finally {
        setQaLoading(false);
      }
    },
    [qaInput, qaLoading, extractedPages, pageNumber, title, qaHistory, lang]
  );

  // AI Summary (Paragraph / Chapter-Page / Full Book)
  const handleRunSummary = useCallback(
    async (scope: 'paragraph' | 'chapter' | 'book', customText?: string) => {
      setAiDrawerOpen(true);
      setAiTab('summary');
      setSummaryScope(scope);
      setSummaryLoading(true);
      setSummaryError('');
      setSummaryText('');
      try {
        let material = customText?.trim() || '';
        if (!material && scope === 'book') {
          const allChunks = wholeBookChunksRef.current;
          if (allChunks.length > 0) {
            // Sample evenly across the entire book for comprehensive whole-book summary
            const step = Math.max(1, Math.floor(allChunks.length / 10));
            material = allChunks
              .filter((_, i) => i % step === 0)
              .slice(0, 12)
              .map((c) => `【${c.label}】${c.text.slice(0, 1000)}`)
              .join('\n\n');
          } else {
            material = Object.values(extractedPages)
              .map((p) => `【第 ${p.pageNumber} 页】${p.plainText.slice(0, 1000)}`)
              .join('\n\n');
          }
        } else if (!material) {
          material = extractedPages[pageNumber]?.plainText || '';
        }

        if (!material.trim()) {
          throw new Error('当前页尚无提取文本，可先点击 OCR 识别后再总结。');
        }

        const res = await fetch('/api/library/ai/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope,
            bookTitle: title,
            sectionTitle: scope === 'book' ? '全书' : `第 ${pageNumber} 页`,
            content: material,
            lang,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) throw new Error(data?.error || '总结失败');
        setSummaryText(data.summary || '');
      } catch (err: any) {
        setSummaryError(err?.message || 'AI 总结暂不可用');
      } finally {
        setSummaryLoading(false);
      }
    },
    [extractedPages, pageNumber, title, lang]
  );

  // Toggle Bookmark for current page (local + backend annotation sync when bookId is present)
  const isCurrentPageBookmarked = bookmarks.some((b) => b.pageNumber === pageNumber);
  const toggleBookmark = useCallback(() => {
    const existing = bookmarks.find((b) => b.pageNumber === pageNumber);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.pageNumber !== pageNumber));
      if (bookId && existing.id && !existing.id.startsWith('bm_')) {
        void fetch(`/api/library/books/${encodeURIComponent(bookId)}/annotations/${encodeURIComponent(existing.id)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
      return;
    }
    const excerpt = (extractedPages[pageNumber]?.plainText || '').slice(0, 90);
    const localId = `bm_${Date.now()}`;
    const newItem: BookBookmarkItem = {
      id: localId,
      pageNumber,
      label: `第 ${pageNumber} 页`,
      excerpt,
      createdAt: new Date().toISOString(),
    };
    setBookmarks((prev) => [newItem, ...prev]);
    if (bookId) {
      void fetch(`/api/library/books/${encodeURIComponent(bookId)}/annotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'bookmark',
          pageNumber,
          chapterTitle: newItem.label,
          quote: excerpt,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.annotation?.id) {
            setBookmarks((prev) =>
              prev.map((b) => (b.id === localId ? { ...b, id: String(data.annotation.id) } : b))
            );
          }
        })
        .catch(() => {});
    }
  }, [bookmarks, pageNumber, extractedPages, bookId]);

  // ---- Virtual Scroll Layout across ALL PDF Pages (1..pageCount) ----
  const DEFAULT_PDF_PAGE_HEIGHT = 860;

  const pdfVirtualLayout = useMemo(() => {
    void pdfHeightVersion;
    const count = Math.max(0, pageCount);
    const offsets = new Float64Array(count + 1);
    let y = 0;
    for (let i = 0; i < count; i++) {
      offsets[i] = y;
      const measured = measuredPageHeightsRef.current.get(i + 1);
      y += measured ?? DEFAULT_PDF_PAGE_HEIGHT;
    }
    offsets[count] = y;
    return { offsets, totalHeight: y };
  }, [pageCount, pdfHeightVersion]);

  const findPdfPageForScrollTop = useCallback(
    (scrollTop: number): number => {
      if (pageCount <= 0) return 1;
      const { offsets } = pdfVirtualLayout;
      let lo = 0;
      let hi = pageCount - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (offsets[mid] <= scrollTop) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return lo + 1;
    },
    [pdfVirtualLayout, pageCount]
  );

  const pdfVirtualWindow = useMemo(() => {
    if (pageCount <= 0 || prefs.layoutMode !== 'scroll') {
      return {
        renderStart: pageNumber,
        renderEnd: pageNumber,
        topSpacerHeight: 0,
        bottomSpacerHeight: 0,
      };
    }
    const anchorPage = findPdfPageForScrollTop(Math.max(0, pdfVirtualScrollTop));
    const endY = pdfVirtualScrollTop + Math.max(420, pdfViewportHeight);
    let endPage = anchorPage;
    while (endPage < pageCount && pdfVirtualLayout.offsets[endPage - 1] < endY) {
      endPage++;
    }
    const renderStart = Math.max(1, anchorPage - 1);
    const renderEnd = Math.min(pageCount, Math.max(endPage + 1, anchorPage + 2));
    const topSpacerHeight = pdfVirtualLayout.offsets[renderStart - 1] || 0;
    const bottomSpacerHeight = Math.max(
      0,
      pdfVirtualLayout.totalHeight - (pdfVirtualLayout.offsets[renderEnd] ?? pdfVirtualLayout.totalHeight)
    );
    return {
      renderStart,
      renderEnd,
      topSpacerHeight,
      bottomSpacerHeight,
    };
  }, [pageCount, prefs.layoutMode, pageNumber, findPdfPageForScrollTop, pdfVirtualScrollTop, pdfViewportHeight, pdfVirtualLayout]);

  // Track viewport resize for PDF virtual scroll container
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateSize = () => setPdfViewportHeight(el.clientHeight || 720);
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, prefs.layoutMode]);

  // Restore saved initial page offset once PDF pageCount is ready in scroll mode
  useEffect(() => {
    if (pageCount <= 0 || prefs.layoutMode !== 'scroll' || viewMode !== 'reflow' || restoredPdfScrollRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    restoredPdfScrollRef.current = true;
    const targetPage = Math.max(1, Math.min(pageCount, pageNumber));
    if (targetPage > 1) {
      const y = pdfVirtualLayout.offsets[targetPage - 1] || 0;
      window.requestAnimationFrame(() => {
        el.scrollTo({ top: y, behavior: 'auto' });
        setPdfVirtualScrollTop(y);
      });
    }
  }, [pageCount, prefs.layoutMode, viewMode, pageNumber, pdfVirtualLayout.offsets]);

  const handlePdfVirtualScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (prefs.layoutMode !== 'scroll' || viewMode !== 'reflow' || pageCount <= 0) return;
      const top = e.currentTarget.scrollTop;
      setPdfVirtualScrollTop(top);
      const visiblePage = findPdfPageForScrollTop(top + 120);
      if (visiblePage !== pageNumber) {
        setPageNumber(visiblePage);
      }
    },
    [prefs.layoutMode, viewMode, pageCount, findPdfPageForScrollTop, pageNumber]
  );

  const measurePdfPageSection = useCallback((pNum: number, node: HTMLElement | null) => {
    if (!node) return;
    const h = Math.ceil(node.getBoundingClientRect().height + 48);
    if (h > 120) {
      const prev = measuredPageHeightsRef.current.get(pNum);
      if (prev === undefined || Math.abs(prev - h) > 12) {
        measuredPageHeightsRef.current.set(pNum, h);
        setPdfHeightVersion((v) => v + 1);
      }
    }
  }, []);

  const jumpToPage = useCallback(
    (target: number) => {
      const clamped = Math.max(1, Math.min(Math.max(1, pageCount), target));
      setPageNumber(clamped);
      setScrollWindowEnd((prev) => Math.max(prev, clamped + 2));
      if (scrollContainerRef.current) {
        if (prefs.layoutMode === 'scroll' && viewMode === 'reflow') {
          const y = pdfVirtualLayout.offsets[clamped - 1] || 0;
          scrollContainerRef.current.scrollTo({ top: y, behavior: 'auto' });
          setPdfVirtualScrollTop(y);
        } else {
          scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    },
    [pageCount, prefs.layoutMode, viewMode, pdfVirtualLayout.offsets]
  );

  const visiblePageNumbers = useMemo(() => {
    if (pageCount <= 0) return [];
    if (normalizedLayout !== 'scroll') return [pageNumber];
    const list: number[] = [];
    for (let p = pdfVirtualWindow.renderStart; p <= pdfVirtualWindow.renderEnd; p++) {
      list.push(p);
    }
    return list;
  }, [pageCount, pageNumber, normalizedLayout, pdfVirtualWindow.renderStart, pdfVirtualWindow.renderEnd]);

  const progressPct = pageCount > 0 ? Math.min(100, Math.round((pageNumber / pageCount) * 100)) : 0;
  const isLastPage = pageCount > 0 && pageNumber >= pageCount;
  const currentChapterLabel = useMemo(() => {
    if (!toc.length) return '';
    let active = '';
    for (const item of toc) {
      if (item.pageNumber <= pageNumber) active = item.title;
      else break;
    }
    return active;
  }, [toc, pageNumber]);

  const anyOverlayOpen = tocOpen || settingsOpen || searchOpen || aiDrawerOpen;
  const showChrome = chromeVisible || anyOverlayOpen;

  return (
    <div
      ref={readerRootRef}
      className="fixed inset-0 z-[75] flex flex-col overflow-hidden transition-colors duration-200"
      style={{ backgroundColor: palette.bg, color: palette.ink }}
      data-testid="pdf-ebook-reader"
    >
      {/* Ultra-Thin Continuous Reading Progress Ribbon (visible even in immersive mode) */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-[2px] bg-transparent"
        aria-hidden="true"
      >
        <div
          className="h-full transition-[width] duration-300 ease-out"
          style={{
            width: `${Math.max(1, Math.min(100, progressPct))}%`,
            background: palette.isDark
              ? 'linear-gradient(90deg, #2B2B2E, #C6CCD5)'
              : 'linear-gradient(90deg, #2B2B2E, #2B2B2E)',
          }}
        />
      </div>

      {/* Minimal Apple Books-Grade Top Navigation Bar (auto-hides on tap in immersive reading) */}
      <header
        className={`shrink-0 z-30 flex items-center justify-between gap-2 px-3 sm:px-5 min-h-[52px] border-b transition-[transform,opacity,background-color,border-color] duration-200 ${
          showChrome ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none absolute inset-x-0 top-0'
        }`}
        style={{
          backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.72)' : 'rgba(253, 251, 246, 0.76)',
          borderColor: palette.isDark ? 'rgba(194,163,107, 0.2)' : 'rgba(178,58,38, 0.2)',
          paddingTop: 'max(0.4rem, env(safe-area-inset-top))',
          paddingBottom: '0.4rem',
          backdropFilter: 'blur(22px)',
          WebkitBackdropFilter: 'blur(22px)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={handleCloseWithSummary}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition hover:opacity-75 cursor-pointer shrink-0"
              style={{ backgroundColor: palette.surface, color: palette.ink }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isZh ? '返回' : 'Back'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTocOpen((v) => !v);
              setSettingsOpen(false);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer shrink-0"
            style={{ backgroundColor: tocOpen ? palette.surface : 'transparent' }}
            title={isZh ? '目录与书签' : 'Contents & Bookmarks'}
          >
            <List className="h-4 w-4" />
          </button>
          <div className="min-w-0 hidden sm:block pl-1">
            <h1 className="truncate text-[13px] font-semibold tracking-tight max-w-[30vw]">{title}</h1>
            {currentChapterLabel && (
              <p className="truncate text-[10.5px] max-w-[30vw]" style={{ color: palette.muted }}>
                {currentChapterLabel}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Primary AI Reflow Typography vs Original Scan Switch */}
          <div
            className="inline-flex items-center rounded-lg p-0.5 text-[11px] font-medium border shrink-0"
            style={{ borderColor: palette.border, backgroundColor: palette.surface }}
          >
            <button
              type="button"
              onClick={() => setViewMode('reflow')}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition cursor-pointer whitespace-nowrap shrink-0"
              style={
                viewMode === 'reflow'
                  ? { backgroundColor: palette.isDark ? 'rgba(198,204,213,0.22)' : '#2B2B2E', color: palette.isDark ? '#AAB1BC' : '#FFFFFF' }
                  : { color: palette.muted }
              }
            >
              <BookOpen className="h-3 w-3" />
              <span className="hidden xs:inline">{isZh ? 'AI 精排' : 'Reflow'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('original')}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition cursor-pointer whitespace-nowrap shrink-0"
              style={
                viewMode === 'original'
                  ? { backgroundColor: palette.isDark ? 'rgba(198,204,213,0.22)' : '#2B2B2E', color: palette.isDark ? '#AAB1BC' : '#FFFFFF' }
                  : { color: palette.muted }
              }
            >
              <Eye className="h-3 w-3" />
              <span className="hidden xs:inline">{isZh ? '原版页' : 'Original'}</span>
            </button>
          </div>

          {/* One-Click Precision Side-by-Side Page Translation */}
          <button
            type="button"
            onClick={() => {
              const nextOpen = !precisionPanelOpen;
              setPrecisionPanelOpen(nextOpen);
              if (nextOpen) {
                setAiDrawerOpen(false);
                setSettingsOpen(false);
              }
            }}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition cursor-pointer"
            style={
              precisionPanelOpen
                ? {
                    backgroundColor: '#2B2B2E',
                    borderColor: '#2B2B2E',
                    color: '#FFFFFF',
                  }
                : {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    color: palette.ink,
                  }
            }
            title={isZh ? '开启逐段精确双语对照译文（支持扫描件高清识读）' : 'Precision side-by-side page translation'}
          >
            <Languages className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{isZh ? '精确翻译' : 'Translate'}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(convertingEbook)}
            onClick={() => void handleConvertWholePdfToEbook()}
            className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition hover:opacity-85 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            style={{ backgroundColor: palette.surface, color: palette.ink }}
            title={isZh ? '整本自动 AI 识字转精排并同步到图书馆' : 'Convert entire PDF to ebook & sync'}
          >
            {convertingEbook ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B2B2E]" /> : <Upload className="h-3.5 w-3.5 text-[#2B2B2E]" />}
            <span className="hidden lg:inline">{convertingEbook ? (isZh ? '同步中…' : 'Syncing…') : isZh ? '整本精排上传' : 'Sync Ebook'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setSettingsOpen(false);
              setTocOpen(false);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            style={{ backgroundColor: searchOpen ? palette.surface : 'transparent' }}
            title={isZh ? '页内全文搜索 (⌘F)' : 'Search in PDF'}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleBookmark}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            title={isCurrentPageBookmarked ? '移除书签' : '添加书签'}
          >
            {isCurrentPageBookmarked ? (
              <BookmarkCheck className="h-4 w-4 text-sky-500 dark:text-cyan-400" />
            ) : (
              <Bookmark className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setSettingsOpen((v) => !v);
              setTocOpen(false);
              setSearchOpen(false);
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition hover:opacity-75 cursor-pointer"
            style={{ backgroundColor: settingsOpen ? palette.surface : 'transparent' }}
            title={isZh ? '阅读设置' : 'Reading Settings'}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{isZh ? '设置' : 'Aa'}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
            title={isFullscreen ? (isZh ? '退出全屏' : 'Exit Fullscreen') : isZh ? '全屏阅读' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setAiDrawerOpen((v) => !v);
              setSettingsOpen(false);
              setSearchOpen(false);
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition cursor-pointer"
            style={{
              backgroundColor: aiDrawerOpen ? '#2B2B2E' : palette.surface,
              color: aiDrawerOpen ? '#FFFFFF' : palette.ink,
            }}
            title={isZh ? 'ONE AI 伴读' : 'ONE AI Reading'}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">AI</span>
          </button>

          <button
            type="button"
            onClick={() => setReloadSeq((n) => n + 1)}
            className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.surface, color: palette.ink }}
            title={isZh ? '重新载入书籍' : 'Reload Book'}
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content Stage (Reading Column + Lightweight Side Panels) */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* TOC & Bookmarks Slide-over (Left) */}
        {tocOpen && (
          <aside
            className="absolute inset-y-0 left-0 z-30 w-[min(86vw,310px)] border-r flex flex-col shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.8)' : 'rgba(253, 251, 246, 0.84)',
              borderColor: palette.isDark ? 'rgba(194,163,107, 0.2)' : 'rgba(178,58,38, 0.2)',
            }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: palette.border }}>
              <span className="text-xs font-semibold tracking-wide">{isZh ? '目录与书签' : 'Contents & Bookmarks'}</span>
              <button type="button" onClick={() => setTocOpen(false)} className="p-1 opacity-70 hover:opacity-100 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-5">
              {/* Fast Page Jump */}
              <div className="rounded-xl p-3 border" style={{ borderColor: palette.border, backgroundColor: palette.surface }}>
                <div className="text-[11px] font-medium mb-2" style={{ color: palette.muted }}>
                  {isZh ? `快速跳转（共 ${pageCount || 1} 页）` : `Jump to Page (1-${pageCount || 1})`}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = parseInt(pageJumpInput, 10);
                    if (Number.isFinite(n)) {
                      jumpToPage(n);
                      setTocOpen(false);
                    }
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, pageCount)}
                    value={pageJumpInput}
                    onChange={(e) => setPageJumpInput(e.target.value)}
                    className="w-20 rounded-lg border px-2.5 py-1 text-xs bg-transparent outline-none"
                    style={{ borderColor: palette.border }}
                  />
                  <button
                    type="submit"
                    className="rounded-lg px-3 py-1 text-xs font-medium bg-[#2B2B2E] text-white cursor-pointer"
                  >
                    {isZh ? '跳转' : 'Go'}
                  </button>
                </form>
              </div>

              {/* Bookmarks */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mb-2 px-1" style={{ color: palette.muted }}>
                  {isZh ? `书签 (${bookmarks.length})` : `Bookmarks (${bookmarks.length})`}
                </div>
                {bookmarks.length === 0 ? (
                  <p className="text-xs px-1" style={{ color: palette.muted }}>
                    {isZh ? '点击顶部书签图标即可收藏当前阅读位置。' : 'Tap the bookmark icon to save a page.'}
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="group flex items-start justify-between gap-2 rounded-xl px-2.5 py-2 border cursor-pointer transition hover:opacity-85"
                        style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                        onClick={() => {
                          jumpToPage(bm.pageNumber);
                          setTocOpen(false);
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium">{bm.label}</div>
                          {bm.excerpt && (
                            <div className="text-[11px] line-clamp-2 mt-0.5" style={{ color: palette.muted }}>
                              {bm.excerpt}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBookmarks((prev) => prev.filter((item) => item.id !== bm.id));
                          }}
                          className="p-1 opacity-50 hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PDF Outline / Chapters */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mb-2 px-1" style={{ color: palette.muted }}>
                  {isZh ? '章节目录' : 'Chapters'}
                </div>
                {toc.length === 0 ? (
                  <p className="text-xs px-1" style={{ color: palette.muted }}>
                    {isZh ? '本书未内置目录书签，可使用上方页码快速跳转。' : 'No embedded outline in this PDF.'}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {toc.map((item, idx) => (
                      <button
                        key={`${item.title}_${idx}`}
                        type="button"
                        onClick={() => {
                          jumpToPage(item.pageNumber);
                          setTocOpen(false);
                        }}
                        style={{ paddingLeft: `${8 + Math.min(item.level, 3) * 14}px` }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg py-1.5 pr-2 text-left text-xs transition hover:opacity-75 cursor-pointer"
                      >
                        <span className="truncate">{item.title}</span>
                        <span className="text-[11px] tabular-nums shrink-0" style={{ color: palette.muted }}>
                          {item.pageNumber}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* In-PDF Full-Text Search Popover */}
        {searchOpen && (
          <div
            className="absolute right-3 top-3 z-30 w-[min(92vw,360px)] max-h-[76vh] flex flex-col rounded-2xl border p-3.5 shadow-2xl backdrop-blur-2xl"
            style={{
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.82)' : 'rgba(253, 251, 246, 0.86)',
              borderColor: palette.isDark ? 'rgba(194,163,107, 0.22)' : 'rgba(178,58,38, 0.22)',
              color: palette.ink,
            }}
          >
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold">{isZh ? '全书搜索' : 'Search PDF'}</span>
              <button
                type="button"
                onClick={() => {
                  searchAbortRef.current += 1;
                  setSearchRunning(false);
                  setSearchOpen(false);
                }}
                className="p-1 opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runPdfSearch(searchInput);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={isZh ? '输入关键词检索全文…' : 'Search text in PDF…'}
                dir="auto"
                autoFocus
                className="flex-1 rounded-xl border px-3 py-1.5 text-xs bg-transparent outline-none"
                style={{ borderColor: palette.border }}
              />
              <button
                type="submit"
                className="rounded-xl bg-[#2B2B2E] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                {isZh ? '搜索' : 'Go'}
              </button>
            </form>
            {activeSearchQuery && (
              <div className="mt-2 flex items-center justify-between text-[11px]" style={{ color: palette.muted }}>
                <span>
                  {searchRunning
                    ? isZh
                      ? `正在检索 ${searchScannedPages} / ${pageCount} 页…`
                      : `Scanning ${searchScannedPages} / ${pageCount}…`
                    : isZh
                      ? `共找到 ${searchResults.length} 页匹配`
                      : `${searchResults.length} matching pages`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    searchAbortRef.current += 1;
                    setSearchInput('');
                    setActiveSearchQuery('');
                    setSearchResults([]);
                    setSearchRunning(false);
                  }}
                  className="underline cursor-pointer"
                >
                  {isZh ? '清除' : 'Clear'}
                </button>
              </div>
            )}
            <div className="mt-2.5 flex-1 overflow-y-auto space-y-1.5 pr-0.5">
              {searchResults.map((hit) => (
                <button
                  key={hit.pageNumber}
                  type="button"
                  onClick={() => {
                    jumpToPage(hit.pageNumber);
                    setSearchOpen(false);
                  }}
                  className="w-full text-left rounded-xl border px-3 py-2 transition hover:opacity-85 cursor-pointer"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <div className="flex items-center justify-between text-[11px] font-medium mb-0.5">
                    <span>{isZh ? `第 ${hit.pageNumber} 页` : `Page ${hit.pageNumber}`}</span>
                    <span className="tabular-nums opacity-70">{hit.count} 处</span>
                  </div>
                  <p className="text-[11px] line-clamp-2 leading-relaxed" dir="auto" style={{ color: palette.muted }}>
                    {hit.snippet}
                  </p>
                </button>
              ))}
              {!searchRunning && activeSearchQuery && searchResults.length === 0 && (
                <p className="py-6 text-center text-xs" style={{ color: palette.muted }}>
                  {isZh
                    ? '未匹配到内置文本（若为扫描版 PDF，可切至重排模式使用单页 OCR 识别）。'
                    : 'No embedded text matches found (scanned PDFs can use OCR in Reflow mode).'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Unified Reading Settings Popover */}
        {settingsOpen && (
          <div
            className="absolute right-3 top-3 z-30 w-[min(92vw,350px)] max-h-[82vh] overflow-y-auto rounded-2xl border p-4 shadow-2xl backdrop-blur-2xl space-y-4"
            style={{
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.82)' : 'rgba(253, 251, 246, 0.86)',
              borderColor: palette.isDark ? 'rgba(194,163,107, 0.22)' : 'rgba(178,58,38, 0.22)',
              color: palette.ink,
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{isZh ? '阅读设置' : 'Reading Settings'}</span>
              <button
                type="button"
                onClick={() => {
                  saveReaderPreferences(DEFAULT_READER_PREFS);
                  setPrefs({ ...DEFAULT_READER_PREFS });
                }}
                className="inline-flex items-center gap-1 text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{isZh ? '恢复默认' : 'Reset'}</span>
              </button>
            </div>

            {/* Page Layout: Single / Two-Page Spread / Continuous Scroll */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '页面布局' : 'Page Layout'}</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'single' as const, label: isZh ? '单页' : 'Single' },
                  { id: 'spread' as const, label: isZh ? '双页' : 'Spread' },
                  { id: 'scroll' as const, label: isZh ? '连续滚动' : 'Scroll' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs({ layoutMode: opt.id })}
                    className="rounded-xl border py-1.5 text-xs font-medium transition cursor-pointer"
                    style={{
                      borderColor: normalizedLayout === opt.id ? '#2B2B2E' : palette.border,
                      backgroundColor: normalizedLayout === opt.id ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Reading Direction: Auto / LTR / RTL */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>
                {isZh ? '阅读与翻页方向' : 'Reading Direction'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'auto' as const, label: isZh ? `自动${autoDetectedRtl ? '(RTL)' : '(LTR)'}` : 'Auto' },
                  { id: 'ltr' as const, label: 'LTR →' },
                  { id: 'rtl' as const, label: '← RTL 阿语' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs({ readingDirection: opt.id })}
                    className="rounded-xl border py-1.5 text-[11px] font-medium transition cursor-pointer"
                    style={{
                      borderColor: prefs.readingDirection === opt.id ? '#2B2B2E' : palette.border,
                      backgroundColor: prefs.readingDirection === opt.id ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 5 Background Themes + Custom Color */}
            <div>
              <div className="text-[11px] mb-1.5" style={{ color: palette.muted }}>{isZh ? '阅读背景' : 'Background'}</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['white', 'warm', 'cream', 'dark', 'black'] as Array<Exclude<ReaderBgPresetId, 'custom' | 'night'>>).map((id) => {
                  const preset = READER_BG_PRESETS[id];
                  const active = normalizeBgPreset(prefs.bgPreset) === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updatePrefs({ bgPreset: id })}
                      className="flex items-center justify-center rounded-xl border py-1.5 px-2 text-[11px] transition cursor-pointer"
                      style={{
                        borderColor: active ? '#2B2B2E' : palette.border,
                        backgroundColor: preset.paper,
                        color: preset.ink,
                        boxShadow: active ? '0 0 0 1px #2B2B2E' : undefined,
                      }}
                    >
                      <span className="font-medium truncate">{preset.label}</span>
                    </button>
                  );
                })}
                <label
                  className="flex items-center justify-center gap-1 rounded-xl border py-1.5 px-2 text-[11px] cursor-pointer"
                  style={{
                    borderColor: prefs.bgPreset === 'custom' ? '#2B2B2E' : palette.border,
                    backgroundColor: palette.surface,
                  }}
                >
                  <input
                    type="color"
                    value={prefs.customBgColor}
                    onChange={(e) => updatePrefs({ bgPreset: 'custom', customBgColor: e.target.value })}
                    className="h-3.5 w-3.5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-medium">{isZh ? '自定义' : 'Custom'}</span>
                </label>
              </div>
            </div>

            {viewMode === 'original' ? (
              <div
                className="rounded-xl border p-3 text-[11px] leading-relaxed"
                style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.muted }}
              >
                {isZh
                  ? '当前为「原版 PDF」模式：完整保留原始排版、页面比例与高清扫描图像，不会强行覆盖字体。如需自定义字号、字体或行距，可切换顶部「重排」模式。'
                  : 'Original PDF mode preserves authentic page layout, fonts, and scanned images without overriding typography. Switch to Reflow mode for custom typography.'}
              </div>
            ) : (
              <>
                {/* Font Size */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5" style={{ color: palette.muted }}>
                    <span>{isZh ? '字体大小' : 'Font Size'}</span>
                    <span className="tabular-nums font-medium">{prefs.fontSize}px</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updatePrefs({ fontSize: Math.max(14, prefs.fontSize - 1) })}
                      className="inline-flex h-8 w-9 items-center justify-center rounded-lg border cursor-pointer"
                      style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="range"
                      min={14}
                      max={34}
                      step={1}
                      value={prefs.fontSize}
                      onChange={(e) => updatePrefs({ fontSize: Number(e.target.value) })}
                      className="flex-1 accent-[#2B2B2E] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => updatePrefs({ fontSize: Math.min(34, prefs.fontSize + 1) })}
                      className="inline-flex h-8 w-9 items-center justify-center rounded-lg border cursor-pointer"
                      style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Text Color + Custom Picker */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5" style={{ color: palette.muted }}>
                    <span>{isZh ? '文字颜色' : 'Text Color'}</span>
                    {prefs.textColor && (
                      <button
                        type="button"
                        onClick={() => updatePrefs({ textColor: '' })}
                        className="text-[10px] underline cursor-pointer"
                      >
                        {isZh ? '恢复默认' : 'Default'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TEXT_COLOR_PRESETS.map((c) => (
                      <button
                        key={c.label}
                        type="button"
                        onClick={() => updatePrefs({ textColor: c.value })}
                        className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] cursor-pointer"
                        style={{
                          borderColor: prefs.textColor === c.value ? '#2B2B2E' : palette.border,
                          backgroundColor: palette.surface,
                        }}
                      >
                        {c.value && <span className="h-2.5 w-2.5 rounded-full border border-black/20" style={{ backgroundColor: c.value }} />}
                        <span>{c.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Font Family — System / Chinese / Arabic / English / Custom */}
                <div className="space-y-3">
                  {([
                    { script: 'system' as const, title: isZh ? '系统字体' : 'System' },
                    { script: 'zh' as const, title: isZh ? '中文字体' : 'Chinese' },
                    { script: 'ar' as const, title: isZh ? '阿拉伯语专用字体 · العربية' : 'Arabic · العربية' },
                    { script: 'en' as const, title: isZh ? '英文字体' : 'English' },
                  ]).map((group) => (
                    <div key={group.script}>
                      <div className="text-[11px] font-medium mb-1.5" style={{ color: palette.muted }}>
                        {group.title}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {READER_FONT_FAMILIES.filter((f) => f.script === group.script).map((f) => {
                          const active = prefs.fontFamily === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => updatePrefs({ fontFamily: f.id })}
                              className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition cursor-pointer"
                              style={{
                                borderColor: active ? '#2B2B2E' : palette.border,
                                backgroundColor: active ? 'rgba(198,204,213,0.16)' : palette.surface,
                                color: active ? '#2B2B2E' : palette.ink,
                              }}
                            >
                              <span className="truncate font-sans text-[11px]">{f.label}</span>
                              <span
                                dir={group.script === 'ar' ? 'rtl' : 'ltr'}
                                lang={group.script === 'ar' ? 'ar' : undefined}
                                className="shrink-0 text-sm leading-none"
                                style={{ fontFamily: f.css }}
                              >
                                {f.sample}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {/* Extensible Custom Font Input */}
                  <div>
                    <div className="text-[11px] font-medium mb-1" style={{ color: palette.muted }}>
                      {isZh ? '自定义本地字体' : 'Custom Font Name'}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={prefs.customFontFamily}
                        onChange={(e) => {
                          const clean = sanitizeCustomFontName(e.target.value);
                          updatePrefs({ customFontFamily: clean, fontFamily: clean ? 'custom' : prefs.fontFamily });
                        }}
                        placeholder={isZh ? '例如：LXGW WenKai / Sakkal Majalla' : 'e.g. Palatino / Traditional Arabic'}
                        className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs bg-transparent outline-none"
                        style={{ borderColor: palette.border }}
                      />
                    </div>
                  </div>
                </div>

                {/* Line Height & Letter Spacing */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: palette.muted }}>
                      <span>{isZh ? '行距' : 'Line Height'}</span>
                      <span className="tabular-nums">{prefs.lineHeight.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.4}
                      max={2.4}
                      step={0.05}
                      value={prefs.lineHeight}
                      onChange={(e) => updatePrefs({ lineHeight: Number(e.target.value) })}
                      className="w-full accent-[#2B2B2E] cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: palette.muted }}>
                      <span>{isZh ? '字间距' : 'Tracking'}</span>
                      <span className="tabular-nums">
                        {isRtlReading ? '0 (阿语锁定)' : `${prefs.letterSpacing.toFixed(2)}em`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.12}
                      step={0.01}
                      disabled={isRtlReading}
                      value={isRtlReading ? 0 : prefs.letterSpacing}
                      onChange={(e) => updatePrefs({ letterSpacing: Number(e.target.value) })}
                      className="w-full accent-[#2B2B2E] cursor-pointer disabled:opacity-40"
                    />
                  </div>
                </div>

                {/* Margins, Column Width & Alignment */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-[10px] mb-1" style={{ color: palette.muted }}>{isZh ? '页边距' : 'Margins'}</div>
                    <div className="flex flex-col gap-1">
                      {(['compact', 'standard', 'generous'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updatePrefs({ marginMode: m })}
                          className="rounded-lg border py-1 text-[11px] cursor-pointer"
                          style={{
                            borderColor: prefs.marginMode === m ? '#2B2B2E' : palette.border,
                            backgroundColor: prefs.marginMode === m ? 'rgba(198,204,213,0.16)' : palette.surface,
                          }}
                        >
                          {m === 'compact' ? '紧凑' : m === 'generous' ? '宽松' : '标准'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] mb-1" style={{ color: palette.muted }}>{isZh ? '阅读宽度' : 'Width'}</div>
                    <div className="flex flex-col gap-1">
                      {(['narrow', 'standard', 'wide'] as const).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => updatePrefs({ widthMode: w })}
                          className="rounded-lg border py-1 text-[11px] cursor-pointer"
                          style={{
                            borderColor: prefs.widthMode === w ? '#2B2B2E' : palette.border,
                            backgroundColor: prefs.widthMode === w ? 'rgba(198,204,213,0.16)' : palette.surface,
                          }}
                        >
                          {w === 'narrow' ? '窄栏' : w === 'wide' ? '宽栏' : '适中'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] mb-1" style={{ color: palette.muted }}>{isZh ? '对齐' : 'Align'}</div>
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => updatePrefs({ align: 'left' })}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border py-1 text-[11px] cursor-pointer"
                        style={{
                          borderColor: prefs.align === 'left' ? '#2B2B2E' : palette.border,
                          backgroundColor: prefs.align === 'left' ? 'rgba(198,204,213,0.16)' : palette.surface,
                        }}
                      >
                        <AlignLeft className="h-3 w-3" />
                        <span>自然</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePrefs({ align: 'justify' })}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border py-1 text-[11px] cursor-pointer"
                        style={{
                          borderColor: prefs.align === 'justify' ? '#2B2B2E' : palette.border,
                          backgroundColor: prefs.align === 'justify' ? 'rgba(198,204,213,0.16)' : palette.surface,
                        }}
                      >
                        <AlignJustify className="h-3 w-3" />
                        <span>两端</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Primary Reading Canvas */}
        <div
          ref={scrollContainerRef}
          onScroll={handlePdfVirtualScroll}
          className={
            viewMode === 'original' && !error && pdfProxy
              ? 'flex-1 min-w-0 flex flex-col overflow-hidden'
              : 'flex-1 min-w-0 overflow-y-auto overflow-x-hidden'
          }
          style={{
            touchAction: viewMode === 'reflow' && normalizedLayout !== 'scroll' ? 'pan-y' : undefined,
          }}
          onMouseUp={viewMode === 'reflow' ? handleProseMouseUp : undefined}
          onTouchStart={(e) => {
            handlePageTouchStart(e);
          }}
          onTouchEnd={(e) => {
            if (viewMode === 'reflow') handleProseMouseUp();
            handlePageTouchEnd(e);
          }}
        >
          {status && !error && (
            <div className="flex flex-col items-center justify-center py-24 gap-3 text-sm" style={{ color: palette.muted }}>
              <Loader2 className="h-6 w-6 animate-spin text-[#2B2B2E]" />
              <span>{status}</span>
            </div>
          )}

          {error && (
            <div className="mx-auto max-w-lg px-6 py-20 text-center space-y-4">
              <FileText className="mx-auto h-10 w-10 opacity-45" />
              <p className="text-sm leading-relaxed">{error}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStatus(isZh ? '正在重新载入书籍…' : 'Reloading book…');
                    setReloadSeq((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2B2B2E] px-4 py-2 text-xs font-medium text-white cursor-pointer hover:brightness-110"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>{isZh ? '重新载入阅读' : 'Reload & Read'}</span>
                </button>
                {originPageUrl && (
                  <a
                    href={originPageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-medium"
                    style={{ borderColor: palette.border }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{isZh ? '源站查看' : 'Source'}</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* REFLOWABLE EBOOK MODE — Editorial Book Typography with Zero-Click Auto AI OCR */}
          {!error && pdfProxy && viewMode === 'reflow' && (
            <div className="mx-auto w-full px-2 sm:px-6 py-3 sm:py-8 pb-[calc(7rem+env(safe-area-inset-bottom))]">
              {convertingEbook && (
                <div
                  className="mx-auto mb-4 max-w-[740px] rounded-2xl border px-4 py-3 text-xs space-y-2 backdrop-blur-xl"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-medium" style={{ color: palette.ink }}>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B2B2E]" />
                      {convertingEbook.message}
                    </span>
                    <span className="tabular-nums opacity-75">
                      {convertingEbook.currentPage} / {convertingEbook.totalPages}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--i2-fill)]">
                    <div
                      className="h-full w-full origin-left rounded-full bg-[#2B2B2E] transition-transform duration-300"
                      style={{
                        transform: `scaleX(${Math.max(0.04, convertingEbook.currentPage / Math.max(1, convertingEbook.totalPages))})`,
                      }}
                    />
                  </div>
                </div>
              )}
              {convertEbookError && (
                <div className="mx-auto mb-3 max-w-[740px] rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-600 dark:text-rose-300">
                  {convertEbookError}
                </div>
              )}
              {autoUploadToast && (
                <div className="mx-auto mb-3 max-w-[740px] rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-700 dark:text-sky-200">
                  {autoUploadToast}
                </div>
              )}
              <article
                className="mx-auto w-full rounded-[16px] py-9 sm:py-12 transition-[max-width,padding,background-color,border-color,box-shadow]"
                style={{
                  maxWidth: colMaxWidth,
                  paddingLeft: horizPad,
                  paddingRight: horizPad,
                  backgroundColor: palette.paper,
                  border: `1px solid ${palette.border}`,
                  boxShadow: palette.isDark
                    ? '0 24px 56px rgba(0,0,0,0.52), -4px 0 0 -1px #2b2620, 4px 0 0 -1px #2b2620'
                    : '0 20px 50px rgba(42,32,18,0.09), -4px 0 0 -1px #f6f0e3, -5px 0 0 -1px #d9ceb8, 4px 0 0 -1px #f6f0e3, 5px 0 0 -1px #d9ceb8',
                  fontFamily: fontCss,
                  fontSize: `${prefs.fontSize}px`,
                  lineHeight: prefs.lineHeight,
                  textAlign: prefs.align,
                  overflowWrap: 'break-word',
                  wordBreak: 'normal',
                  textRendering: 'optimizeLegibility',
                  fontKerning: 'normal',
                  WebkitFontSmoothing: 'antialiased',
                }}
              >
                {/* Classical Book Title Masthead on Page 1 */}
                {pageNumber === 1 && (
                  <header className="mb-10 pb-6 border-b text-center" style={{ borderColor: palette.border }}>
                    <div
                      className="text-[11px] tracking-[0.2em] mb-2.5 font-sans"
                      style={{ color: palette.muted }}
                    >
                      ONE · {isZh ? '典藏精排电子版' : 'WORLD LIBRARY EDITION'}
                    </div>
                    <h1
                      className="font-semibold tracking-tight leading-snug mx-auto max-w-2xl"
                      style={{
                        fontFamily: isRtlReading
                          ? '"Amiri", "Scheherazade New", serif'
                          : '"Cormorant Garamond", "Noto Serif SC", "Songti SC", serif',
                        fontSize: `${Math.min(38, prefs.fontSize * 1.5)}px`,
                        textWrap: 'balance',
                      }}
                    >
                      {title}
                    </h1>
                    <p className="mt-2.5 text-[11.5px] font-sans" style={{ color: palette.muted }}>
                      {isZh
                        ? `共 ${pageCount} 页 · 自动 AI 识字精排 · 轻点任意词查义 · 选中段落即可翻译或精讲`
                        : `${pageCount} pages · Auto AI typeset edition · Tap any word to look up`}
                    </p>
                  </header>
                )}

                {/* Virtual Scroll Top Spacer */}
                {prefs.layoutMode === 'scroll' && pdfVirtualWindow.topSpacerHeight > 0 && (
                  <div style={{ height: `${pdfVirtualWindow.topSpacerHeight}px` }} aria-hidden="true" />
                )}

                {/* Render Virtualized Reflowable Structured Pages */}
                {visiblePageNumbers.map((pNum) => {
                  const ep = extractedPages[pNum];
                  const isOcrBusy = ocrLoadingPage === pNum || ocrInFlightRef.current.has(pNum);
                  const pageOcrError = ocrErrorByPage[pNum];
                  const isArabicPage = ep?.dir === 'rtl';
                  const isChinesePage = !isArabicPage && /[\u4e00-\u9fff]/.test(ep?.plainText || '');
                  const userPickedArabicFont = isArabicReaderFont(prefs.fontFamily);
                  const effectivePageFont = isArabicPage
                    ? userPickedArabicFont
                      ? fontCss
                      : '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif'
                    : isChinesePage
                      ? prefs.fontFamily === 'system' || prefs.fontFamily === 'georgia_en' || prefs.fontFamily === 'sf_en'
                        ? '"Noto Serif SC", "Songti SC", "ZCOOL XiaoWei", "Source Han Serif SC", serif'
                        : fontCss
                      : prefs.fontFamily === 'system'
                        ? '"Lora", "Cormorant Garamond", "Noto Serif SC", Georgia, serif'
                        : fontCss;
                  const effectivePageLineHeight = isArabicPage
                    ? Math.max(prefs.lineHeight, 2.35)
                    : isChinesePage
                      ? Math.max(prefs.lineHeight, 1.92)
                      : Math.max(prefs.lineHeight, 1.82);
                  const effectivePageFontSize = isArabicPage
                    ? Math.max(prefs.fontSize + 4, 23)
                    : prefs.fontSize;

                  const effectivePageTextAlign: React.CSSProperties['textAlign'] = isArabicPage
                    ? prefs.align === 'left'
                      ? 'right'
                      : 'justify'
                    : prefs.align;

                  return (
                    <section
                      key={pNum}
                      ref={(node) => {
                        if (prefs.layoutMode === 'scroll') measurePdfPageSection(pNum, node);
                      }}
                      dir={ep?.dir || 'ltr'}
                      lang={isArabicPage ? 'ar' : isChinesePage ? 'zh-Hans' : undefined}
                      translate={isArabicPage ? 'no' : undefined}
                      className={`mb-12 last:mb-2 ${isArabicPage ? 'notranslate' : ''}`}
                      style={{
                        fontFamily: effectivePageFont,
                        lineHeight: effectivePageLineHeight,
                        fontSize: `${effectivePageFontSize}px`,
                        textAlign: effectivePageTextAlign,
                        wordSpacing: isArabicPage ? '0.06em' : undefined,
                        letterSpacing: isArabicPage
                          ? '0'
                          : prefs.letterSpacing
                            ? `${prefs.letterSpacing}em`
                            : palette.isDark
                              ? '0.015em'
                              : isChinesePage
                                ? '0.02em'
                                : undefined,
                        fontFeatureSettings: isArabicPage
                          ? '"liga" 1, "calt" 1, "mark" 1, "mkmk" 1, "kern" 1'
                          : '"liga" 1, "kern" 1',
                        unicodeBidi: isArabicPage ? 'plaintext' : undefined,
                      }}
                      onClick={() => {
                        if (prefs.layoutMode === 'scroll' && pageNumber !== pNum) {
                          setPageNumber(pNum);
                        }
                      }}
                    >
                      {/* Classical 3-part Running Header matching fine book spread */}
                      <div
                        dir="ltr"
                        className="grid grid-cols-3 items-center text-[11px] mb-7 pb-2.5 border-b select-none font-sans"
                        style={{ borderColor: palette.border, color: palette.muted }}
                      >
                        <span className="truncate text-left">{title}</span>
                        <span className="text-center font-mono tabular-nums text-[10.5px] opacity-85">
                          {pNum} / {pageCount}
                          {ep?.ocrApplied ? (isZh ? ' · AI精排' : ' · AI Typeset') : ''}
                        </span>
                        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {ep?.plainText && !ep.isLikelyScanned && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSpeakPage(pNum, ep.plainText);
                                }}
                                className="inline-flex items-center gap-0.5 hover:opacity-100 opacity-80 transition cursor-pointer"
                                style={speakingPageNum === pNum ? { color: '#2B2B2E', opacity: 1 } : undefined}
                              >
                                {speakingPageNum === pNum ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                                <span>{speakingPageNum === pNum ? (isZh ? '停止' : 'Stop') : isZh ? '朗读' : 'Read'}</span>
                              </button>
                              <span className="opacity-45">·</span>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPageNumber(pNum);
                              void handleTranslatePageVisual(pNum);
                            }}
                            className="hover:opacity-100 opacity-80 transition cursor-pointer"
                          >
                            {isZh ? '翻译' : 'Translate'}
                          </button>
                          <span className="opacity-45">·</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPageNumber(pNum);
                              void handleDeepExplain(ep?.plainText, pNum);
                            }}
                            className="hover:opacity-100 opacity-80 transition cursor-pointer"
                          >
                            {isZh ? '精讲' : 'Explain'}
                          </button>
                          <span className="opacity-45">·</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPageNumber(pNum);
                              void handleRunSummary('chapter', ep?.plainText);
                            }}
                            className="hover:opacity-100 opacity-80 transition cursor-pointer"
                          >
                            {isZh ? '总结' : 'Summary'}
                          </button>
                        </div>
                      </div>

                      {!ep || (ep.isLikelyScanned && !pageOcrError) ? (
                        <div className="py-10 space-y-5 font-sans" dir="ltr">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 text-xs" style={{ color: palette.ink }}>
                              <Loader2 className="h-4 w-4 animate-spin text-[#2B2B2E] shrink-0" />
                              <span className="font-medium">
                                {isZh
                                  ? `ONE AI 正在自动识字并精排第 ${pNum} 页…`
                                  : `ONE AI is auto-typesetting page ${pNum}…`}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setPageNumber(pNum);
                                setViewMode('original');
                              }}
                              className="text-[11px] underline underline-offset-4 opacity-70 hover:opacity-100 cursor-pointer whitespace-nowrap shrink-0"
                              style={{ color: palette.muted }}
                            >
                              {isZh ? '先看原版页' : 'View scan'}
                            </button>
                          </div>
                          {/* Calm editorial line skeleton while Vision OCR completes */}
                          <div className="space-y-3 opacity-35">
                            <div className="h-4 w-2/5 rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                            <div className="h-3.5 w-full rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                            <div className="h-3.5 w-[94%] rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                            <div className="h-3.5 w-[88%] rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                            <div className="h-3.5 w-[96%] rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                            <div className="h-3.5 w-3/4 rounded-md animate-pulse" style={{ backgroundColor: palette.muted }} />
                          </div>
                        </div>
                      ) : ep.isLikelyScanned && pageOcrError ? (
                        <div className="space-y-3 font-sans" dir="ltr">
                          <div
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
                            style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.muted }}
                          >
                            <span>{pageOcrError}</span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isOcrBusy}
                                onClick={() => void ensurePageExtracted(pNum, true, true)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#2B2B2E] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                              >
                                <ScanText className="h-3 w-3" />
                                <span>{isZh ? '重试 AI 识字' : 'Retry OCR'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPageNumber(pNum);
                                  setViewMode('original');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                                style={{ borderColor: palette.border, color: palette.ink }}
                              >
                                <Eye className="h-3 w-3" />
                                <span>{isZh ? '原版页' : 'Original'}</span>
                              </button>
                            </div>
                          </div>
                          <InlineOriginalPdfPageCanvas
                            pdf={pdfProxy}
                            pageNumber={pNum}
                            isDarkTheme={palette.isDark}
                            totalPages={pageCount}
                            onNextPage={pNum < pageCount ? () => jumpToPage(pNum + 1) : undefined}
                          />
                        </div>
                      ) : (
                      <div>
                        {ep.blocks.map((block, bIdx) => {
                          const tr = inlineTranslations[block.id];
                          if (block.kind === 'h1') {
                            return (
                              <h2
                                key={block.id}
                                className="font-semibold tracking-tight leading-snug mt-8 mb-4 pb-2 border-b"
                                style={{
                                  borderColor: palette.border,
                                  fontFamily: isArabicPage
                                    ? '"Amiri", "Scheherazade New", serif'
                                    : '"Cormorant Garamond", "Noto Serif SC", "ZCOOL XiaoWei", serif',
                                  fontSize: `${Math.min(34, effectivePageFontSize * 1.34)}px`,
                                  textWrap: 'balance',
                                }}
                              >
                                {block.text}
                              </h2>
                            );
                          }
                          if (block.kind === 'h2') {
                            return (
                              <h3
                                key={block.id}
                                className="font-semibold leading-snug mt-6 mb-3"
                                style={{
                                  fontFamily: isArabicPage
                                    ? '"Amiri", "Scheherazade New", serif'
                                    : '"Noto Serif SC", "Lora", serif',
                                  fontSize: `${Math.min(28, effectivePageFontSize * 1.16)}px`,
                                  textWrap: 'balance',
                                }}
                              >
                                {block.text}
                              </h3>
                            );
                          }
                          if (block.kind === 'table' && block.rows) {
                            return (
                              <div key={block.id} className="my-5 overflow-x-auto rounded-xl border" style={{ borderColor: palette.border }}>
                                <table className="w-full text-left border-collapse" style={{ fontSize: `${Math.max(13, prefs.fontSize * 0.84)}px` }}>
                                  <tbody>
                                    {block.rows.map((row, rIdx) => (
                                      <tr key={rIdx} className="border-b last:border-b-0" style={{ borderColor: palette.border }}>
                                        {row.map((cell, cIdx) => (
                                          <td key={cIdx} className="px-3 py-2 align-top">
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          }
                          if (block.kind === 'footnote') {
                            return (
                              <p
                                key={block.id}
                                className="mt-5 pt-2.5 border-t leading-relaxed"
                                style={{
                                  borderColor: palette.border,
                                  color: palette.muted,
                                  fontSize: `${Math.max(13, effectivePageFontSize * 0.8)}px`,
                                }}
                              >
                                {block.text}
                              </p>
                            );
                          }

                          // Standard reflowable paragraph with tap-any-word dictionary + authentic book indentation
                          const tokens = tokenizeInteractiveText(block.text);
                          const shouldIndentChinese =
                            isChinesePage &&
                            block.text.length >= 26 &&
                            !/^[（(「『【\d一二三四五六七八九十]+[、.．)）]/.test(block.text);
                          const isOpeningEnglishPara =
                            !isArabicPage && !isChinesePage && bIdx === 0 && block.text.length > 90 && /^[A-Z]/.test(block.text);
                          return (
                            <div
                              key={block.id}
                              className="group relative"
                              style={{ marginBottom: `${prefs.paragraphSpacing}em` }}
                            >
                              <p
                                className={`m-0 ${
                                  isOpeningEnglishPara
                                    ? 'first-letter:text-[2.6em] first-letter:font-serif first-letter:font-semibold first-letter:leading-[0.88] first-letter:float-left first-letter:mr-2.5 first-letter:mt-1'
                                    : ''
                                }`}
                                style={{
                                  textIndent: shouldIndentChinese ? '2em' : undefined,
                                }}
                              >
                                {tokens.map((tok, tIdx) => {
                                  const cleaned = cleanWordToken(tok);
                                  if (!cleaned || /^\s+$/.test(tok)) {
                                    return <React.Fragment key={tIdx}>{tok}</React.Fragment>;
                                  }
                                  return (
                                    <span
                                      key={tIdx}
                                      onClick={(e) => {
                                        const sel = window.getSelection()?.toString().trim();
                                        if (sel && sel.length > 1) return;
                                        e.stopPropagation();
                                        void handleLookupWord(cleaned, block.text);
                                      }}
                                      className="cursor-pointer rounded-sm transition-colors hover:bg-[#2B2B2E]/15"
                                    >
                                      {tok}
                                    </span>
                                  );
                                })}
                              </p>

                              {/* Subtle per-paragraph inline actions on hover (desktop) */}
                              <div className="mt-1 flex items-center gap-3 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity text-[11px] select-none" style={{ color: palette.muted }}>
                                <button
                                  type="button"
                                  onClick={() => void handleTranslateBlock(block.id, block.text)}
                                  className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                                >
                                  <Languages className="h-3 w-3" />
                                  <span>{isZh ? '译' : 'Translate'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeepExplain(block.text)}
                                  className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                                >
                                  <Sparkles className="h-3 w-3" />
                                  <span>{isZh ? '精讲' : 'Explain'}</span>
                                </button>
                              </div>

                              {/* Inline Paragraph Translation Result */}
                              {tr && (
                                <div
                                  dir="auto"
                                  className="mt-2 rounded-xl border px-3.5 py-2.5 leading-relaxed"
                                  style={{
                                    borderColor: palette.border,
                                    backgroundColor: palette.surface,
                                    fontSize: `${Math.max(14, prefs.fontSize * 0.88)}px`,
                                    color: palette.muted,
                                  }}
                                >
                                  {tr.loading ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      {isZh ? '正在翻译段落…' : 'Translating…'}
                                    </span>
                                  ) : tr.error ? (
                                    <span className="text-xs text-rose-500">{tr.error}</span>
                                  ) : (
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex-1 min-w-0">
                                        <CleanReadingProse text={tr.text} compact mutedColor={palette.muted} accentColor="#2B2B2E" />
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInlineTranslations((prev) => {
                                            const copy = { ...prev };
                                            delete copy[block.id];
                                            return copy;
                                          })
                                        }
                                        className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {pageTranslations[pNum] && (
                          <div
                            dir="auto"
                            className="mt-4 rounded-xl border p-3.5 text-[13px] leading-relaxed font-sans"
                            style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                          >
                            <div className="flex items-center justify-between mb-1.5 text-[11px]" style={{ color: palette.muted }}>
                              <span>{isZh ? `第 ${pNum} 页 · AI 整页译文` : `Page ${pNum} · AI Translation`}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPageTranslations((prev) => {
                                    const copy = { ...prev };
                                    delete copy[pNum];
                                    return copy;
                                  })
                                }
                                className="opacity-65 hover:opacity-100 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            {pageTranslations[pNum].loading ? (
                              <div className="flex items-center gap-2 py-2 text-xs" style={{ color: palette.muted }}>
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B2B2E]" />
                                <span>{isZh ? '正在生成本页准确译文…' : 'Translating page…'}</span>
                              </div>
                            ) : pageTranslations[pNum].error ? (
                              <p className="text-xs text-rose-500">{pageTranslations[pNum].error}</p>
                            ) : (
                              <div style={{ color: palette.ink }}>
                                <CleanReadingProse text={pageTranslations[pNum].text} compact mutedColor={palette.muted} accentColor="#2B2B2E" />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}

              {/* Virtual Scroll Bottom Spacer */}
              {prefs.layoutMode === 'scroll' && pdfVirtualWindow.bottomSpacerHeight > 0 && (
                <div style={{ height: `${pdfVirtualWindow.bottomSpacerHeight}px` }} aria-hidden="true" />
              )}

              {/* Continuous Scroll Next-Page Quick Helper */}
              {prefs.layoutMode === 'scroll' && pageNumber < pageCount && (
                <div ref={loadMoreSentinelRef} className="pt-2 pb-6 text-center">
                  <button
                    type="button"
                    onClick={() => jumpToPage(Math.min(pageCount, pageNumber + 1))}
                    className="inline-flex items-center gap-2 rounded-full border px-5 py-2 text-xs font-medium transition hover:opacity-80 cursor-pointer"
                    style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                  >
                    <span>{isZh ? `继续加载下几页（剩余 ${pageCount - scrollWindowEnd} 页）` : `Load next pages (${pageCount - scrollWindowEnd} left)`}</span>
                  </button>
                </div>
              )}

              {/* Page-by-page navigation (book-style, ideal for tablet/pen reading) */}
              {normalizedLayout !== 'scroll' && pageCount > 1 && (
                <nav
                  className="sticky bottom-0 mt-8 -mx-1 flex items-center justify-between gap-3 border-t px-1 pt-4 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
                  style={{ borderColor: palette.border, backgroundColor: palette.paper }}
                  aria-label={isZh ? '翻页导航' : 'Page navigation'}
                >
                  <button
                    type="button"
                    onClick={() => jumpToPage(isRtlReading ? Math.min(pageCount, pageNumber + 1) : pageNumber - 1)}
                    disabled={isRtlReading ? pageNumber >= pageCount : pageNumber <= 1}
                    className="inline-flex h-10 min-w-[5.5rem] items-center justify-center gap-1.5 rounded-full border px-4 text-sm font-medium transition disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.ink }}
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>{isRtlReading ? (isZh ? '下一页' : 'Next') : isZh ? '上一页' : 'Prev'}</span>
                  </button>
                  <div className="flex flex-col items-center min-w-0">
                    <span className="text-xs font-medium tabular-nums" style={{ color: palette.ink }}>
                      {pageNumber} / {pageCount}
                    </span>
                    <span className="text-[10px] tabular-nums" style={{ color: palette.muted }}>
                      {progressPct}%
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => jumpToPage(isRtlReading ? Math.max(1, pageNumber - 1) : Math.min(pageCount, pageNumber + 1))}
                    disabled={isRtlReading ? pageNumber <= 1 : pageNumber >= pageCount}
                    className="inline-flex h-10 min-w-[5.5rem] items-center justify-center gap-1.5 rounded-full border px-4 text-sm font-medium transition disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                    style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.ink }}
                  >
                    <span>{isRtlReading ? (isZh ? '上一页' : 'Prev') : isZh ? '下一页' : 'Next'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </nav>
              )}

              {/* End-of-Book Completion Card with Return Button */}
              {isLastPage && onClose && (
                <div
                  className="mt-10 rounded-2xl border p-6 text-center space-y-3"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <CheckCircle2 className="mx-auto h-7 w-7 text-[#2B2B2E] dark:text-[var(--i2-brand)]" />
                  <div className="text-sm font-semibold">{isZh ? '已读至全书末尾' : 'Finished reading'}</div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleRunSummary('book')}
                      className="inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-medium cursor-pointer"
                      style={{ borderColor: palette.border }}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isZh ? 'AI 生成全书总结' : 'Summarize Book'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCloseWithSummary}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#2B2B2E] px-4 py-2 text-xs font-medium text-white cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>{isZh ? '读完 · 返回书架' : 'Return to Library'}</span>
                    </button>
                  </div>
                </div>
              )}
            </article>
            </div>
          )}

          {/* AUTHENTIC ORIGINAL PDF MODE (Mozilla PDF.js Canvas + TextLayer + Single/Spread/Scroll + Pinch Zoom) */}
          {!error && pdfProxy && viewMode === 'original' && (
            <PdfOriginalStage
              pdf={pdfProxy}
              bookKey={bookKey}
              pageCount={pageCount}
              pageNumber={pageNumber}
              layout={normalizedLayout}
              isRtl={isRtlReading}
              isDarkTheme={palette.isDark}
              isZh={isZh}
              searchQuery={activeSearchQuery}
              palette={palette}
              chromeVisible={showChrome}
              onPageChange={(next) => setPageNumber(Math.max(1, Math.min(pageCount, next)))}
              onToggleChrome={() => setChromeVisible((v) => !v)}
              onTextSelectionChange={(txt) => {
                if (txt.length >= 2 && txt.length <= 2800) {
                  setSelectionAction({ text: txt });
                } else if (!txt) {
                  setSelectionAction(null);
                }
              }}
            />
          )}
        </div>

        {/* Precision Split-View Page Translation Panel (Right Side — synced 1:1 to current PDF page) */}
        {precisionPanelOpen && !error && pdfProxy && (
          <div className="fixed inset-y-[52px] right-0 z-30 w-[min(92vw,440px)] shadow-2xl lg:static lg:inset-auto lg:z-10 lg:w-[440px] xl:w-[480px] lg:shrink-0 lg:shadow-none">
            <PrecisionTranslationPanel
              title={title}
              pageLabel={isZh ? `原书第 ${pageNumber} / ${pageCount || 1} 页` : `Page ${pageNumber} / ${pageCount || 1}`}
              state={precisionTranslations[`${pageNumber}_${precisionTargetLang}`] || null}
              targetLang={precisionTargetLang}
              onChangeTargetLang={(tl) => setPrecisionTargetLang(tl)}
              onRetry={() => void handleTranslatePageVisual(pageNumber, precisionTargetLang, true, true)}
              onClose={() => setPrecisionPanelOpen(false)}
              isZh={isZh}
              palette={palette}
              fontSize={prefs.fontSize}
            />
          </div>
        )}

        {/* Floating Selection Action Bar (Copy / Lookup / Translate / Deep Explain / Summarize) */}
        {selectionAction && (
          <div
            className="fixed bottom-16 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 rounded-full border px-2 py-1.5 shadow-xl"
            style={{
              backgroundColor: palette.isDark ? '#241f18' : '#ffffff',
              borderColor: palette.border,
            }}
          >
            <button
              type="button"
              onClick={() => {
                const txt = selectionAction.text;
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(txt).catch(() => {});
                }
                setCopiedNotice(true);
                window.setTimeout(() => setCopiedNotice(false), 1400);
                setSelectionAction(null);
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{copiedNotice ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const txt = selectionAction.text;
                setSelectionAction(null);
                void handleLookupWord(txt.split(/\s+/)[0] || txt, txt);
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{isZh ? '查词' : 'Define'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const txt = selectionAction.text;
                setSelectionAction(null);
                void handleTranslateBlock(`sel_${pageNumber}`, txt);
                // Show translation neatly in AI explain tab too if selection wasn't bound to a single block
                setAiDrawerOpen(true);
                setAiTab('explain');
                setDeepExplainTarget(txt.slice(0, 120));
                setDeepExplainLoading(true);
                setDeepExplainError('');
                fetch('/api/library/ai/translate', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ text: txt, targetLang: lang === 'en' ? 'en' : 'zh', bookTitle: title }),
                })
                  .then((r) => r.json())
                  .then((d) => setDeepExplainText(d?.translation || d?.error || ''))
                  .catch(() => setDeepExplainError('翻译暂不可用'))
                  .finally(() => setDeepExplainLoading(false));
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
            >
              <Languages className="h-3.5 w-3.5" />
              <span>{isZh ? '翻译' : 'Translate'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDeepExplain(selectionAction.text)}
              className="inline-flex items-center gap-1 rounded-full bg-[#2B2B2E] px-3 py-1 text-xs font-medium text-white cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isZh ? 'AI 精讲' : 'Deep Explain'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const txt = selectionAction.text;
                setSelectionAction(null);
                void handleRunSummary('paragraph', txt);
              }}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium hover:bg-[var(--i2-fill)] cursor-pointer"
            >
              <span>{isZh ? '总结' : 'Summarize'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectionAction(null)}
              className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Lightweight Floating Word Annotation Card (Tap any word) */}
        {wordCard && (
          <div
            className="fixed bottom-16 right-4 z-40 w-[min(92vw,380px)] rounded-2xl border p-4 shadow-2xl"
            style={{ backgroundColor: palette.paper, borderColor: palette.border, color: palette.ink }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-base font-semibold" dir="auto">{wordCard.entry?.word || wordCard.word}</span>
                  {wordCard.entry?.cefrLevel && (
                    <span className="rounded bg-[#2B2B2E]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#2B2B2E]">
                      {wordCard.entry.cefrLevel}
                    </span>
                  )}
                  {wordCard.entry?.partOfSpeech && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: palette.surface, color: palette.muted }}>
                      {wordCard.entry.partOfSpeech}
                    </span>
                  )}
                </div>
                {wordCard.entry?.reading && (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono" style={{ color: '#2B2B2E' }}>
                      {wordCard.entry.reading}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const url = wordCard.entry?.usAudioUrl || wordCard.entry?.ukAudioUrl || wordCard.entry?.audioUrl;
                        if (url) {
                          const a = new Audio(url);
                          void a.play().catch(() => {});
                          return;
                        }
                        const wordText = wordCard.entry?.word || wordCard.word;
                        void speakExpressively({
                          text: wordText,
                          lang: /[\u0600-\u06FF]/.test(wordText) ? 'ar' : /[\u4e00-\u9fff]/.test(wordText) ? 'zh' : 'en',
                          module: 'language',
                          emotion: 'warm_tutor',
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium cursor-pointer transition hover:opacity-80"
                      style={{ backgroundColor: palette.surface, color: '#2B2B2E' }}
                      title={isZh ? '朗读单词发音' : 'Pronounce word'}
                    >
                      <Volume2 className="h-3 w-3" />
                      <span>{isZh ? '发音' : 'Listen'}</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {wordCard.entry && (
                  <button
                    type="button"
                    onClick={() => void handleSaveWordToVocab()}
                    className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer"
                    style={{
                      borderColor: wordCard.saved ? '#2B2B2E' : palette.border,
                      backgroundColor: wordCard.saved ? 'rgba(198,204,213,0.16)' : palette.surface,
                    }}
                  >
                    {wordCard.saved ? <Check className="h-3 w-3 text-[#2B2B2E]" /> : <Plus className="h-3 w-3" />}
                    <span>{wordCard.saved ? (isZh ? '已存生词' : 'Saved') : isZh ? '存生词本' : 'Save'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWordCard(null)}
                  className="p-1 opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {wordCard.loading ? (
              <div className="flex items-center gap-2 py-4 text-xs" style={{ color: palette.muted }}>
                <Loader2 className="h-4 w-4 animate-spin text-[#2B2B2E]" />
                <span>{isZh ? '权威词典正在解析词义与音标…' : 'Looking up authoritative definition…'}</span>
              </div>
            ) : wordCard.error ? (
              <p className="mt-2 text-xs text-rose-500">{wordCard.error}</p>
            ) : wordCard.entry ? (
              <div className="mt-3 space-y-2 text-xs leading-relaxed">
                {wordCard.entry.lemma && wordCard.entry.lemma !== wordCard.entry.word && (
                  <div>
                    <span style={{ color: palette.muted }}>{isZh ? '原形：' : 'Lemma: '}</span>
                    <span className="font-medium" dir="auto">{wordCard.entry.lemma}</span>
                  </div>
                )}
                {wordCard.entry.root && (
                  <div>
                    <span style={{ color: palette.muted }}>{isZh ? '词根/词源：' : 'Root: '}</span>
                    <span dir="auto">{wordCard.entry.root}</span>
                  </div>
                )}
                <div className="text-[13px] font-medium leading-relaxed">{wordCard.entry.meaning}</div>
                {wordCard.entry.contextMeaning && (
                  <div className="rounded-xl p-2.5" style={{ backgroundColor: palette.surface }}>
                    <div className="text-[10px] font-semibold mb-0.5" style={{ color: palette.muted }}>{isZh ? '本句语境注解' : 'In-Context Note'}</div>
                    <div>{wordCard.entry.contextMeaning}</div>
                  </div>
                )}
                {wordCard.entry.usage && (
                  <div>
                    <span style={{ color: palette.muted }}>{isZh ? '高频搭配与用法：' : 'Usage: '}</span>
                    <span>{wordCard.entry.usage}</span>
                  </div>
                )}
                {wordCard.entry.example && (
                  <div className="pt-1.5 border-t text-[11px]" style={{ borderColor: palette.border, color: palette.muted }}>
                    {wordCard.entry.example}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Lightweight Non-Blocking ONE AI Reading Side Sheet */}
        {aiDrawerOpen && (
          <aside
            className="w-[min(92vw,370px)] shrink-0 border-l flex flex-col z-30 absolute inset-y-0 right-0 md:static shadow-2xl md:shadow-none backdrop-blur-2xl"
            style={{
              backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.8)' : 'rgba(253, 251, 246, 0.84)',
              borderColor: palette.isDark ? 'rgba(194,163,107, 0.2)' : 'rgba(178,58,38, 0.2)',
            }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: palette.border }}>
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#2B2B2E]" />
                <span className="text-xs font-semibold">ONE AI {isZh ? '伴读' : 'Reading'}</span>
              </div>
              <button type="button" onClick={() => setAiDrawerOpen(false)} className="p-1 opacity-70 hover:opacity-100 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 4 Focused Tabs: 精讲 / 全书问答 / 总结 / 生词本 */}
            <div className="grid grid-cols-4 border-b text-[11px] font-medium" style={{ borderColor: palette.border }}>
              {[
                { id: 'explain' as const, label: isZh ? 'AI 精讲' : 'Explain' },
                { id: 'qa' as const, label: isZh ? '全书问答' : 'Book Q&A' },
                { id: 'summary' as const, label: isZh ? 'AI 总结' : 'Summary' },
                { id: 'vocab' as const, label: isZh ? `生词 (${vocabItems.length})` : `Vocab (${vocabItems.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAiTab(t.id)}
                  className="py-2.5 border-b-2 transition cursor-pointer"
                  style={{
                    borderBottomColor: aiTab === t.id ? '#2B2B2E' : 'transparent',
                    color: aiTab === t.id ? palette.ink : palette.muted,
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab 1: AI Deep Explain */}
            {aiTab === 'explain' && (
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs leading-relaxed">
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: palette.muted }}>
                    {deepExplainTarget ? `${isZh ? '当前分析：' : 'Passage: '}“${deepExplainTarget.slice(0, 28)}…”` : isZh ? `第 ${pageNumber} 页精讲` : `Page ${pageNumber}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeepExplain()}
                    disabled={deepExplainLoading}
                    className="rounded-lg bg-[#2B2B2E] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {deepExplainLoading ? (isZh ? '精讲中…' : 'Working…') : isZh ? '精讲本页' : 'Explain Page'}
                  </button>
                </div>
                {deepExplainLoading ? (
                  <div className="flex items-center gap-2 py-8" style={{ color: palette.muted }}>
                    <Loader2 className="h-4 w-4 animate-spin text-[#2B2B2E]" />
                    <span>{isZh ? '正在剖析背景、核心观点与句式难点…' : 'Analyzing passage…'}</span>
                  </div>
                ) : deepExplainError ? (
                  <p className="text-rose-500">{deepExplainError}</p>
                ) : deepExplainText ? (
                  <CleanReadingProse text={deepExplainText} mutedColor={palette.muted} accentColor="#2B2B2E" />
                ) : (
                  <div className="rounded-xl border p-4 text-center space-y-2" style={{ borderColor: palette.border, backgroundColor: palette.surface }}>
                    <p style={{ color: palette.muted }}>
                      {isZh
                        ? '选中任意段落点击「AI 精讲」，或点击上方「精讲本页」，立即获取背景、核心观点、重点词汇、句子结构与难点剖析。'
                        : 'Select any passage or click Explain Page for a structured deep breakdown.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Whole-Book Context AI Q&A */}
            {aiTab === 'qa' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-4 py-2 text-[11px] border-b" style={{ borderColor: palette.border, color: palette.muted }}>
                  {isZh
                    ? `已关联全书 ${wholeBookIndexedPages || Object.keys(extractedPages).length} 页上下文，支持跨章节提问`
                    : `Indexed ${wholeBookIndexedPages || Object.keys(extractedPages).length} pages for whole-book Q&A`}
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                  {qaHistory.length === 0 && (
                    <div className="space-y-2">
                      <p style={{ color: palette.muted }}>
                        {isZh ? '围绕整本书向 ONE AI 提问：' : 'Ask anything about the entire book:'}
                      </p>
                      {(isZh
                        ? ['这本书的核心思想是什么？', '作者在全书中反复强调了哪些观点？', '帮我梳理前几章的逻辑脉络']
                        : ['What is the central thesis of this book?', 'Summarize the key arguments across chapters']
                      ).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setQaInput(q)}
                          className="block w-full text-left rounded-xl border px-3 py-2 text-xs transition hover:opacity-80 cursor-pointer"
                          style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                  {qaHistory.map((m, i) => (
                    <div
                      key={i}
                      className={`rounded-2xl px-3.5 py-2.5 leading-relaxed ${m.role === 'user' ? 'ml-6 bg-[#2B2B2E] text-white' : 'mr-2 border'}`}
                      style={m.role === 'assistant' ? { borderColor: palette.border, backgroundColor: palette.surface } : undefined}
                    >
                      {m.role === 'assistant' ? (
                        <CleanReadingProse text={m.content} compact mutedColor={palette.muted} accentColor="#2B2B2E" />
                      ) : (
                        <div className="text-[13px] leading-relaxed">{m.content}</div>
                      )}
                      {m.cited && m.cited.length > 0 && (
                        <div className="mt-1.5 text-[10px] opacity-70">
                          {isZh ? '参考出处：' : 'Sources: '}{m.cited.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
                  {qaLoading && (
                    <div className="flex items-center gap-2 text-xs" style={{ color: palette.muted }}>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B2B2E]" />
                      <span>{isZh ? '正在检索全书并作答…' : 'Searching whole book…'}</span>
                    </div>
                  )}
                </div>
                <form
                  onSubmit={(e) => void handleAskBookQa(e)}
                  className="p-3 border-t flex items-center gap-2"
                  style={{ borderColor: palette.border }}
                >
                  <input
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder={isZh ? '针对整本书提问…' : 'Ask about this book…'}
                    className="flex-1 rounded-xl border px-3 py-2 text-xs bg-transparent outline-none"
                    style={{ borderColor: palette.border }}
                  />
                  <button
                    type="submit"
                    disabled={qaLoading || !qaInput.trim()}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#2B2B2E] text-white disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}

            {/* Tab 3: AI Summary (Paragraph / Chapter / Full Book) */}
            {aiTab === 'summary' && (
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'paragraph' as const, label: isZh ? '当前段落' : 'Paragraph' },
                    { id: 'chapter' as const, label: isZh ? '本页/本章' : 'Chapter' },
                    { id: 'book' as const, label: isZh ? '整本书总结' : 'Full Book' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => void handleRunSummary(s.id)}
                      className="rounded-xl border py-2 text-[11px] font-medium transition cursor-pointer"
                      style={{
                        borderColor: summaryScope === s.id ? '#2B2B2E' : palette.border,
                        backgroundColor: summaryScope === s.id ? 'rgba(198,204,213,0.16)' : palette.surface,
                      }}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                {summaryLoading ? (
                  <div className="flex items-center gap-2 py-8" style={{ color: palette.muted }}>
                    <Loader2 className="h-4 w-4 animate-spin text-[#2B2B2E]" />
                    <span>{isZh ? '正在提炼核心要点…' : 'Summarizing…'}</span>
                  </div>
                ) : summaryError ? (
                  <p className="text-rose-500">{summaryError}</p>
                ) : summaryText ? (
                  <CleanReadingProse text={summaryText} mutedColor={palette.muted} accentColor="#2B2B2E" />
                ) : (
                  <p style={{ color: palette.muted }}>
                    {isZh ? '点击上方按钮即可生成本页或整本书的精炼总结。' : 'Choose a scope above to generate a summary.'}
                  </p>
                )}
              </div>
            )}

            {/* Tab 4: Personal Vocabulary Book */}
            {aiTab === 'vocab' && (
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
                {vocabLoading ? (
                  <div className="flex items-center gap-2 py-6" style={{ color: palette.muted }}>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{isZh ? '正在加载生词本…' : 'Loading vocabulary…'}</span>
                  </div>
                ) : vocabItems.length === 0 ? (
                  <div className="rounded-xl border p-4 text-center" style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.muted }}>
                    {isZh ? '阅读时轻点任意单词并点击「存生词本」，即可积累你的个人词汇库。' : 'Tap any word while reading to save it to your vocabulary bank.'}
                  </div>
                ) : (
                  vocabItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border p-3 space-y-1"
                      style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-sm font-semibold" dir="auto">{item.word}</span>
                          {item.reading && <span className="ml-2 font-mono text-[11px] text-[#2B2B2E]">{item.reading}</span>}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteVocab(item.id)}
                          className="p-0.5 opacity-50 hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="text-xs leading-relaxed">{item.meaning}</div>
                      {item.bookTitle && (
                        <div className="text-[10px]" style={{ color: palette.muted }}>
                          《{item.bookTitle}》
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Precision Bottom Progress, Scrubber, Layout & Theme Bar (auto-hides in immersive reading) */}
      <footer
        className={`shrink-0 z-30 flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-5 min-h-[50px] border-t text-xs select-none transition-[transform,opacity,background-color,border-color] duration-200 ${
          showChrome ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none absolute inset-x-0 bottom-0'
        }`}
        style={{
          backgroundColor: palette.isDark ? 'rgba(20, 17, 12, 0.78)' : 'rgba(253, 251, 246, 0.84)',
          borderColor: palette.isDark ? 'rgba(194,163,107, 0.2)' : 'rgba(178,58,38, 0.2)',
          paddingBottom: 'max(0.3rem, env(safe-area-inset-bottom))',
          backdropFilter: 'blur(22px)',
          WebkitBackdropFilter: 'blur(22px)',
        }}
      >
        {/* Left: Prev Page + Quick Layout Mode Switcher (desktop) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={isRtlReading ? pageNumber >= pageCount : pageNumber <= 1}
            onClick={() =>
              jumpToPage(
                isRtlReading
                  ? Math.min(pageCount, pageNumber + (normalizedLayout === 'spread' ? 2 : 1))
                  : Math.max(1, pageNumber - (normalizedLayout === 'spread' ? 2 : 1))
              )
            }
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 transition hover:bg-sky-500/10 disabled:opacity-35 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline whitespace-nowrap">
              {isRtlReading ? (isZh ? '下一页' : 'Next') : isZh ? '上一页' : 'Prev'}
            </span>
          </button>

          <div
            className="hidden lg:inline-flex items-center rounded-lg border p-0.5 text-[11px]"
            style={{ borderColor: palette.border, backgroundColor: palette.surface }}
          >
            {([
              { id: 'single' as const, label: isZh ? '单页' : '1P' },
              { id: 'spread' as const, label: isZh ? '双页' : '2P' },
              { id: 'scroll' as const, label: isZh ? '滚动' : 'Scroll' },
            ]).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => updatePrefs({ layoutMode: m.id })}
                className="rounded-md px-2 py-0.5 font-medium transition cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: normalizedLayout === m.id ? (palette.isDark ? 'rgba(198,204,213,0.22)' : '#2B2B2E') : 'transparent',
                  color: normalizedLayout === m.id ? (palette.isDark ? '#AAB1BC' : '#ffffff') : palette.muted,
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Center: Smooth Page Scrubber + Click-to-Jump Page Counter + Remaining Time */}
        <div className="flex flex-1 max-w-lg items-center gap-2.5 min-w-0">
          <input
            type="range"
            min={1}
            max={Math.max(1, pageCount)}
            value={pageNumber}
            dir={isRtlReading ? 'rtl' : 'ltr'}
            onChange={(e) => jumpToPage(Number(e.target.value))}
            aria-label={isZh ? '拖动切换页码' : 'Scrub page'}
            className="flex-1 min-w-[70px] accent-[#2B2B2E] cursor-pointer"
          />

          {editingPageInline ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageJumpInput, 10);
                if (Number.isFinite(parsed)) {
                  jumpToPage(parsed);
                }
                setEditingPageInline(false);
              }}
              className="flex items-center gap-1 shrink-0"
            >
              <input
                type="number"
                min={1}
                max={Math.max(1, pageCount)}
                value={pageJumpInput}
                onChange={(e) => setPageJumpInput(e.target.value)}
                onBlur={() => setEditingPageInline(false)}
                autoFocus
                className="w-14 rounded-md border px-1.5 py-0.5 text-center text-[11px] tabular-nums bg-transparent outline-none"
                style={{ borderColor: '#2B2B2E', color: palette.ink }}
              />
              <span className="text-[11px] tabular-nums" style={{ color: palette.muted }}>
                / {pageCount || 1}
              </span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPageJumpInput(String(pageNumber));
                setEditingPageInline(true);
              }}
              title={isZh ? '点击直接输入页码跳转' : 'Click to jump to a page'}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] tabular-nums transition hover:bg-sky-500/10 cursor-pointer shrink-0 whitespace-nowrap"
              style={{ color: palette.muted }}
            >
              <span className="font-medium" style={{ color: palette.ink }}>
                {pageNumber} / {pageCount || 1}
              </span>
              <span aria-hidden="true">·</span>
              <span>{progressPct}%</span>
              {pageCount > pageNumber && (
                <span className="hidden md:inline">
                  · {isZh ? `约余 ${Math.max(1, Math.round((pageCount - pageNumber) * 1.4))} 分钟` : `~${Math.max(1, Math.round((pageCount - pageNumber) * 1.4))}m left`}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Right: Quick Theme Dots + Next Page */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5" role="group" aria-label={isZh ? '快捷主题' : 'Quick theme'}>
            {([
              { id: 'white' as const, color: '#FFFFFF', label: isZh ? '白纸' : 'White' },
              { id: 'warm' as const, color: '#F5EFE2', label: isZh ? '羊皮纸' : 'Warm' },
              { id: 'dark' as const, color: '#14110c', label: isZh ? '暗夜' : 'Dark' },
            ]).map((th) => {
              const active = normalizeBgPreset(prefs.bgPreset) === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => updatePrefs({ bgPreset: th.id })}
                  title={th.label}
                  aria-label={th.label}
                  className={`h-4 w-4 rounded-full border transition-transform cursor-pointer ${
                    active ? 'scale-115 ring-2 ring-sky-400/80' : 'opacity-70 hover:opacity-100'
                  }`}
                  style={{
                    backgroundColor: th.color,
                    borderColor: th.id === 'dark' ? 'rgba(184,174,151,0.55)' : 'rgba(33,29,23,0.25)',
                  }}
                />
              );
            })}
          </div>

          <button
            type="button"
            disabled={isRtlReading ? pageNumber <= 1 : pageNumber >= pageCount}
            onClick={() =>
              jumpToPage(
                isRtlReading
                  ? Math.max(1, pageNumber - (normalizedLayout === 'spread' ? 2 : 1))
                  : Math.min(pageCount, pageNumber + (normalizedLayout === 'spread' ? 2 : 1))
              )
            }
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 transition hover:bg-sky-500/10 disabled:opacity-35 cursor-pointer"
          >
            <span className="hidden sm:inline whitespace-nowrap">
              {isRtlReading ? (isZh ? '上一页' : 'Prev') : isZh ? '下一页' : 'Next'}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>
    </div>
  );
};

export default PdfDocumentViewer;

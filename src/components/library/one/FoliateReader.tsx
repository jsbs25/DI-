import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Languages,
  ListTree,
  Loader2,
  Minus,
  Moon,
  Plus,
  Sun,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type { Book, BookAnnotation } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import {
  deleteLocalAnnotation,
  loadLocalAnnotations,
  loadLocalBookBinary,
  saveLocalAnnotation,
} from './libraryStorage.ts';
import { buildLocalChaptersEpubBlob, convertLocalPdfBytesToEpubBlob, isPdfBinary } from '../../../utils/clientPdfToEpub.ts';

const FOLIATE_UI_SANS_FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', system-ui, sans-serif";

interface EpubSearchHit {
  cfi: string;
  excerpt: string;
  sectionLabel?: string;
}
import { InstantWordCard } from './InstantWordCard.tsx';
import { AiReadingAssistant } from './AiReadingAssistant.tsx';
import {
  APPLE_READER_THEME_LIST,
  APPLE_READER_THEMES,
  normalizeAppleTheme,
  loadReaderPreferences,
  saveReaderPreferences,
  resolveFontCss,
  resolveReaderPalette,
  READER_BG_PRESETS,
  READER_FONT_FAMILIES,
  type ReaderBgPresetId,
  type ReaderFontFamilyId,
  type ReaderPreferences,
  type ReaderWidthMode,
} from '../../../utils/readerPreferences.ts';
import { captureStageSnapshotCanvas, PaperFlipOverlay, usePaperFlip } from './PaperFlip.tsx';

/**
 * FoliateReader（2026-12-01 接入 foliate-js，MIT 开源，源码 vendoring 于
 * src/vendor/foliate-js/）：EPUB 原生渲染路径的新引擎，替代 epubjs 兜底渲染。
 * - 分页 / 滚动两种模式，RTL（阿语）由书本身 dir 驱动翻页方向；
 * - 点词查词走既有 InstantWordCard + wordLookup 快速通道；深挖走 AiReadingAssistant；
 * - 字体/字号/行距/底色走既有 readerPreferences（读者自选，与其他阅读器同源）；
 * - 进度：relocate 事件回 CFI + 百分比（onCfiChange 与旧兜底同签名），
 *   CFI 另存 localStorage 供 foliate 精确续读；
 * - 打开失败时回调 onFallback，由 OneBookReader 切回 EpubNativeFallback（epubjs）。
 * PDF 不走这里（foliate 的 PDF 只是实验性适配，仍走 PdfReader2/PdfDocumentViewer）。
 */

export interface FoliateReaderProps {
  book: Book;
  epubUrl?: string;
  locale: LibraryLocale;
  initialCfi?: string;
  onClose: () => void;
  onCfiChange?: (cfi: string, progressPct: number) => void;
  onFallback?: () => void;
  hasOriginalPdf?: boolean;
  onSwitchToOriginalPdf?: () => void;
}

interface FlatTocItem {
  label: string;
  href: string;
  depth: number;
}

function flattenToc(items: any[], depth = 0): FlatTocItem[] {
  const out: FlatTocItem[] = [];
  for (const item of items || []) {
    const label = String(item?.label || '').trim();
    const href = String(item?.href || '');
    if (label && href) out.push({ label, href, depth });
    if (Array.isArray(item?.subitems) && item.subitems.length > 0) {
      out.push(...flattenToc(item.subitems, depth + 1));
    }
  }
  return out;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}'’\-]/u;

function wordAtPoint(doc: Document, x: number, y: number): { word: string; sentence: string } | null {
  let node: Node | null = null;
  let offset = 0;
  const anyDoc = doc as any;
  if (typeof anyDoc.caretPositionFromPoint === 'function') {
    const pos = anyDoc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof anyDoc.caretRangeFromPoint === 'function') {
    const range = anyDoc.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node || node.nodeType !== 3) return null;
  const text = node.textContent || '';
  if (!text) return null;
  let start = Math.min(offset, text.length);
  let end = start;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR.test(text[end])) end++;
  const word = text.slice(start, end).replace(/^[-'’]+|[-'’]+$/g, '');
  if (!word || word.length > 48) return null;

  // 语境句：取所在块级元素文本，按句末标点切出含该词的一句
  let block: Element | null = node.parentElement;
  while (block && !/^(P|DIV|LI|BLOCKQUOTE|H[1-6]|SECTION|ARTICLE|TD)$/.test(block.tagName)) {
    block = block.parentElement;
  }
  const blockText = (block?.textContent || text).replace(/\s+/g, ' ').trim();
  let sentence = blockText;
  if (blockText.length > 220) {
    const idx = blockText.indexOf(word);
    const from = Math.max(0, idx - 90);
    sentence = blockText.slice(from, from + 220);
  }
  return { word, sentence: sentence || word };
}

function buildReaderCss(prefs: ReaderPreferences, rtlBook: boolean): string {
  const palette = resolveReaderPalette(prefs);
  const fontCss = resolveFontCss(prefs.fontFamily, prefs.customFontFamily);
  const letterSpacing = rtlBook ? 0 : prefs.letterSpacing;
  return `
    html { font-size: ${prefs.fontSize}px; }
    body {
      font-family: ${fontCss} !important;
      line-height: ${prefs.lineHeight};
      letter-spacing: ${letterSpacing}em;
      color: ${palette.ink};
      background: ${palette.paper};
      text-align: ${prefs.align === 'justify' ? 'justify' : 'start'};
    }
    p, li, blockquote { margin-block: ${prefs.paragraphSpacing * 0.5}em; }
    a { color: inherit; }
    img, svg { max-width: 100%; height: auto; }
  `;
}

const CFI_STORAGE_PREFIX = 'one_foliate_cfi_';

/**
 * 整页版式（2026-12-01 统一阅读器定版）：文字铺满整页，不挤中间一条。
 * foliate paginator 默认 max-inline-size 720px 会在宽屏把文字收成窄栏，
 * 这里按读者版心偏好放宽：窄 640 / 标准 1100 / 全宽 2400（≈不设上限）；
 * margin 20px、gap 4% 让正文贴近页边；横屏双页展开（max-column-count 2，
 * 竖屏 paginator 自行收为 1）。animated 开启 paginator 自带平滑翻页，
 * 外层再叠 PaperFlip 纸张翻页动效。
 */
function applyLayoutAttrs(view: any, prefs: ReaderPreferences) {
  try {
    const r = view?.renderer;
    if (!r?.setAttribute) return;
    const maxInline =
      prefs.widthMode === 'narrow' ? '640px' : prefs.widthMode === 'wide' ? '2400px' : '1100px';
    r.setAttribute('animated', '');
    r.setAttribute('margin', '20px');
    r.setAttribute('gap', '4%');
    r.setAttribute('max-inline-size', maxInline);
    r.setAttribute('max-block-size', '2400px');
    r.setAttribute('max-column-count', '2');
  } catch {}
}

export const FoliateReader: React.FC<FoliateReaderProps> = ({
  book,
  epubUrl,
  locale,
  initialCfi,
  onClose,
  onCfiChange,
  onFallback,
  hasOriginalPdf,
  onSwitchToOriginalPdf,
}) => {
  const rtl = isBookRtl(book);
  const uiRtl = locale === 'ar';
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);
  const lastPctRef = useRef(-1);
  const fallbackFiredRef = useRef(false);
  const prefsRef = useRef<ReaderPreferences>(loadReaderPreferences());

  const [loading, setLoading] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const isEn = locale === 'en';
  const isAr = locale === 'ar';
  const [toc, setToc] = useState<FlatTocItem[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'toc' | 'notes' | 'search'>('toc');
  const [showSettings, setShowSettings] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(false);
  const [currentCfi, setCurrentCfi] = useState<string>('');
  const [currentChapterLabel, setCurrentChapterLabel] = useState<string>('');
  const [annotations, setAnnotations] = useState<BookAnnotation[]>(() => loadLocalAnnotations(book.id));
  const [selectedPassage, setSelectedPassage] = useState<string | null>(null);
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<EpubSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const searchRunIdRef = useRef(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 1800);
  }, []);

  useEffect(() => {
    setAnnotations(loadLocalAnnotations(book.id));
    if (book.id.startsWith('local_')) return;
    let cancelled = false;
    fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.annotations)) return;
        const local = loadLocalAnnotations(book.id);
        const merged = new Map<string, BookAnnotation>();
        for (const a of data.annotations) merged.set(a.id, a);
        for (const a of local) merged.set(a.id, a);
        setAnnotations(Array.from(merged.values()));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [book.id]);
  const [flow, setFlow] = useState<'paginated' | 'scrolled'>(
    prefsRef.current.layoutMode === 'scroll' ? 'scrolled' : 'paginated',
  );
  const flowRef = useRef<'paginated' | 'scrolled'>(flow);
  useEffect(() => {
    flowRef.current = flow;
  }, [flow]);
  const [prefs, setPrefs] = useState<ReaderPreferences>(prefsRef.current);
  const [tappedWord, setTappedWord] = useState<{ word: string; contextSentence: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const { flip, metricsRef: flipMetricsRef, trigger: triggerFlip, done: flipDone } = usePaperFlip();
  const [aiPayload, setAiPayload] = useState<{
    text: string;
    contextPassage?: string;
    autoAction?: ReadingAiAction;
    autoRunSeq: number;
  }>({ text: '', autoRunSeq: 0 });

  const palette = useMemo(() => resolveReaderPalette(prefs), [prefs]);
  const dark = palette.isDark;
  const controlsActive = chromeVisible || showToc || showSettings;
  const glassSurfaceBg = dark ? 'rgba(30,29,26,0.74)' : 'rgba(252,249,242,0.76)';
  const glassBorder = dark ? 'rgba(255,255,255,0.12)' : 'rgba(33,28,22,0.10)';

  const applyStyles = useCallback(() => {
    try {
      viewRef.current?.renderer?.setStyles?.(buildReaderCss(prefsRef.current, rtl));
    } catch {}
  }, [rtl]);

  const updatePrefs = useCallback(
    (patch: Partial<ReaderPreferences>) => {
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      setPrefs(next);
      saveReaderPreferences(next);
      applyStyles();
    },
    [applyStyles],
  );

  useEffect(() => {
    let cancelled = false;
    let view: any = null;
    setLoading(true);
    setError(null);

    const fail = (message: string) => {
      if (cancelled) return;
      if (onFallback && !fallbackFiredRef.current) {
        fallbackFiredRef.current = true;
        onFallback();
        return;
      }
      setError(message);
      setLoading(false);
    };

    (async () => {
      try {
        const localBin = await loadLocalBookBinary(book.id);
        let blob: Blob | null = null;
        if (localBin?.data) {
          const rawBytes = new Uint8Array(localBin.data.slice(0));
          if (isPdfBinary(rawBytes, localBin.mimeType)) {
            setLoadingMessage(isEn ? 'Converting PDF to EPUB…' : isAr ? 'جارٍ تحويل PDF إلى EPUB…' : '正在将 PDF 转换为 EPUB 精排…');
            blob = await convertLocalPdfBytesToEpubBlob(book, rawBytes, (msg) => {
              if (!cancelled) setLoadingMessage(msg);
            });
          } else {
            blob = new Blob([rawBytes], { type: localBin.mimeType || 'application/epub+zip' });
          }
        } else if (epubUrl) {
          setLoadingMessage(
            hasOriginalPdf
              ? (isEn ? 'Preparing EPUB edition…' : isAr ? 'جارٍ تجهيز نسخة EPUB…' : '正在转换为 EPUB 精排书本…')
              : (isEn ? 'Opening EPUB…' : isAr ? 'جارٍ فتح الكتاب…' : '正在打开 EPUB 精排…')
          );
          const res = await fetch(epubUrl, { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          blob = await res.blob();
        } else if (Array.isArray(book.chapters) && book.chapters.length > 0) {
          setLoadingMessage(isEn ? 'Packaging EPUB…' : '正在封装 EPUB 精排…');
          blob = buildLocalChaptersEpubBlob(book);
        }
        if (!blob) throw new Error('EPUB binary unavailable');
        if (cancelled || !mountRef.current) return;

        await import('../../../vendor/foliate-js/view.js');
        if (cancelled || !mountRef.current) return;

        view = document.createElement('foliate-view');
        view.style.width = '100%';
        view.style.height = '100%';
        view.style.display = 'block';
        mountRef.current.replaceChildren(view);
        viewRef.current = view;

        view.addEventListener('relocate', (e: any) => {
          const detail = e?.detail || {};
          const cfi = typeof detail.cfi === 'string' ? detail.cfi : '';
          const pct = Math.round((Number(detail.fraction) || 0) * 100);
          if (cfi) {
            setCurrentCfi(cfi);
            try {
              localStorage.setItem(CFI_STORAGE_PREFIX + book.id, cfi);
            } catch {}
          }
          if (detail.tocItem?.label) {
            setCurrentChapterLabel(String(detail.tocItem.label));
          }
          if (pct !== lastPctRef.current) {
            lastPctRef.current = pct;
            setProgressPct(pct);
            onCfiChange?.(cfi, pct);
          }
        });

        view.addEventListener('load', (e: any) => {
          const doc: Document | undefined = e?.detail?.doc;
          if (!doc || (doc as any).__oneFoliateBound) return;
          (doc as any).__oneFoliateBound = true;
          doc.addEventListener('click', (ev: MouseEvent) => {
            const target = ev.target as Element | null;
            if (target?.closest?.('a')) return; // 链接交给 foliate 自己处理
            const sel = doc.getSelection?.();
            if (sel && !sel.isCollapsed) return; // 选区交给 selectionchange
            const winW = doc.defaultView?.innerWidth || 0;
            const winH = doc.defaultView?.innerHeight || 1;
            if (winW > 0 && flowRef.current === 'paginated') {
              const relX = ev.clientX / winW;
              const relY = ev.clientY / Math.max(1, winH);
              if (relX < 0.14) {
                turnWithFlip(rtl ? 'next' : 'prev', relY);
                return;
              }
              if (relX > 0.86) {
                turnWithFlip(rtl ? 'prev' : 'next', relY);
                return;
              }
            }
            const hit = wordAtPoint(doc, ev.clientX, ev.clientY);
            if (hit) {
              setTappedWord({ word: hit.word, contextSentence: hit.sentence });
              return;
            }
            setChromeVisible((v) => !v);
          });
          let selTimer = 0;
          doc.addEventListener('selectionchange', () => {
            window.clearTimeout(selTimer);
            selTimer = window.setTimeout(() => {
              const sel = doc.getSelection?.();
              const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
              if (!text) return;
              const isShortWord = text.length <= 36 && text.split(/\s+/).length <= 3 && !/[。！？.!?]/.test(text);
              if (isShortWord) {
                setSelectedPassage(null);
                setTappedWord({ word: text, contextSentence: text });
              } else {
                setTappedWord(null);
                setSelectedPassage(text.slice(0, 1200));
                setNoteComposerOpen(false);
              }
            }, 320);
          });
        });

        await view.open(blob);
        if (cancelled) return;

        try {
          view.renderer?.setAttribute?.('flow', flow);
        } catch {}
        applyLayoutAttrs(view, prefsRef.current);
        applyStyles();

        const savedCfi =
          initialCfi ||
          (() => {
            try {
              return localStorage.getItem(CFI_STORAGE_PREFIX + book.id) || undefined;
            } catch {
              return undefined;
            }
          })();
        try {
          await view.init(savedCfi ? { lastLocation: savedCfi } : {});
        } catch {
          await view.init({});
        }
        if (cancelled) return;
        setLoading(false);

        const bookToc = view.book?.toc;
        if (Array.isArray(bookToc)) setToc(flattenToc(bookToc));
      } catch (err: any) {
        fail(err?.message || 'Failed to open EPUB');
      }
    })();

    return () => {
      cancelled = true;
      try {
        view?.close?.();
      } catch {}
      try {
        view?.remove?.();
      } catch {}
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, epubUrl]);

  useEffect(() => {
    try {
      viewRef.current?.renderer?.setAttribute?.('flow', flow);
    } catch {}
  }, [flow]);

  useEffect(() => {
    applyLayoutAttrs(viewRef.current, prefs);
  }, [prefs.widthMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // WebGL 3D 纸张斜角卷曲翻页：优先捕获 foliate iframe 实时快照，叠在舞台之上平滑翻过
  const turnWithFlip = useCallback(
    (dir: 'next' | 'prev', cornerRelY = 0.84) => {
      setChromeVisible(false);
      setShowSettings(false);
      const el = mountRef.current;
      const spread = !!el && el.clientWidth > el.clientHeight && flowRef.current === 'paginated';
      let snapshotCanvas: HTMLCanvasElement | null = null;
      try {
        const viewEl = el?.querySelector('foliate-view') as any;
        const contents = viewEl?.renderer?.getContents?.();
        const firstDoc: Document | undefined = Array.isArray(contents) ? contents[0]?.doc : undefined;
        const iframeEl = firstDoc?.defaultView?.frameElement as HTMLElement | null;
        const frameRect = iframeEl?.getBoundingClientRect();
        if (el && firstDoc?.body) {
          snapshotCanvas = captureStageSnapshotCanvas(el, palette.paper, {
            documentBody: firstDoc.body,
            documentOffset: frameRect ? { left: frameRect.left, top: frameRect.top } : undefined,
          });
        }
      } catch {}
      triggerFlip({
        dir,
        rtl,
        spread,
        paper: palette.paper,
        paperBack: palette.surface,
        cornerRelY: Math.min(0.9, Math.max(0.1, cornerRelY)),
        snapshotCanvas,
        snapshot: null,
      });
      window.setTimeout(() => {
        if (dir === 'next') void viewRef.current?.next?.();
        else void viewRef.current?.prev?.();
      }, 95);
    },
    [palette.paper, palette.surface, rtl, triggerFlip],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToc(false);
        setShowSettings(false);
        setChromeVisible(false);
        setTappedWord(null);
      } else if (e.key === 'ArrowLeft') {
        turnWithFlip(rtl ? 'next' : 'prev');
      } else if (e.key === 'ArrowRight') {
        turnWithFlip(rtl ? 'prev' : 'next');
      } else if (flowRef.current === 'paginated' && (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey))) {
        e.preventDefault();
        turnWithFlip('next');
      } else if (flowRef.current === 'paginated' && (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey))) {
        e.preventDefault();
        turnWithFlip('prev');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rtl, turnWithFlip]);

  // 底栏左右按钮按视觉方向：RTL 书里左侧是「下一页」
  const prevPage = (cornerRelY = 0.84) => turnWithFlip(rtl ? 'next' : 'prev', cornerRelY);
  const nextPage = (cornerRelY = 0.84) => turnWithFlip(rtl ? 'prev' : 'next', cornerRelY);

  const saveAnnotationRecord = useCallback(
    async (payload: {
      kind: 'highlight' | 'note' | 'bookmark';
      selectedText?: string;
      note?: string;
      aiExplanation?: string;
      color?: BookAnnotation['color'];
      chapterId?: string;
    }) => {
      const body = {
        chapterId: payload.chapterId || currentCfi || '',
        selectedText: payload.selectedText || '',
        note: payload.note || '',
        aiExplanation: payload.aiExplanation || '',
        kind: payload.kind,
        color: payload.color || (payload.kind === 'highlight' ? 'yellow' : undefined),
        pageIndex: Math.max(1, progressPct),
      };
      let saved: BookAnnotation = {
        id: `ann_local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bookId: book.id,
        createdAt: new Date().toISOString(),
        ...body,
      };
      try {
        if (!book.id.startsWith('local_')) {
          const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(body),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && data?.annotation) saved = data.annotation;
        }
      } catch {}
      const updated = saveLocalAnnotation(book.id, saved);
      setAnnotations((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
      return updated;
    },
    [book.id, currentCfi, progressPct],
  );

  const persistNote = useCallback(
    async (p: { selectedText: string; note: string; aiExplanation: string }) => {
      await saveAnnotationRecord({
        kind: 'note',
        selectedText: p.selectedText,
        note: p.note,
        aiExplanation: p.aiExplanation,
      });
    },
    [saveAnnotationRecord],
  );

  const deleteAnnotationById = useCallback(
    (annId: string) => {
      deleteLocalAnnotation(book.id, annId);
      setAnnotations((prev) => prev.filter((a) => a.id !== annId));
      if (!book.id.startsWith('local_')) {
        fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations/${encodeURIComponent(annId)}`, {
          method: 'DELETE',
          credentials: 'include',
        }).catch(() => {});
      }
    },
    [book.id],
  );

  const activeBookmark = useMemo(
    () =>
      annotations.find(
        (a) => a.kind === 'bookmark' && currentCfi && a.chapterId === currentCfi
      ) || null,
    [annotations, currentCfi],
  );

  const handleToggleBookmark = useCallback(async () => {
    if (activeBookmark) {
      deleteAnnotationById(activeBookmark.id);
      showToast(isEn ? 'Bookmark removed' : isAr ? 'تم حذف الإشارة' : '已移除书签');
      return;
    }
    await saveAnnotationRecord({
      kind: 'bookmark',
      selectedText: currentChapterLabel || `${book.title} (${progressPct}%)`,
      chapterId: currentCfi || `pct:${progressPct}`,
    });
    showToast(isEn ? 'Bookmark added' : isAr ? 'تمت إضافة إشارة' : '已添加书签');
  }, [activeBookmark, book.title, currentCfi, currentChapterLabel, deleteAnnotationById, isAr, isEn, progressPct, saveAnnotationRecord, showToast]);

  const extractVisiblePageText = useCallback((): string => {
    try {
      const contents = viewRef.current?.renderer?.getContents?.();
      const firstDoc: Document | undefined = Array.isArray(contents) ? contents[0]?.doc : undefined;
      const raw = firstDoc?.body?.innerText || firstDoc?.body?.textContent || '';
      return raw.replace(/\s+/g, ' ').trim().slice(0, 1400);
    } catch {
      return '';
    }
  }, []);

  const openAiWithText = useCallback(
    (action: ReadingAiAction = 'explain', customText?: string) => {
      const passage = customText || extractVisiblePageText() || book.title;
      setAiPayload((prev) => ({
        text: passage,
        contextPassage: passage,
        autoAction: action,
        autoRunSeq: prev.autoRunSeq + 1,
      }));
      setAiOpen(true);
      setSelectedPassage(null);
      setNoteComposerOpen(false);
    },
    [book.title, extractVisiblePageText],
  );

  const runBookSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    const runId = ++searchRunIdRef.current;
    if (!trimmed || !viewRef.current?.search) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchHits([]);
    const found: EpubSearchHit[] = [];
    try {
      for await (const result of viewRef.current.search({ query: trimmed })) {
        if (searchRunIdRef.current !== runId) return;
        if (result === 'done') break;
        if (Array.isArray(result?.subitems)) {
          for (const sub of result.subitems) {
            if (!sub?.cfi) continue;
            const excerpt = typeof sub.excerpt === 'string'
              ? sub.excerpt
              : `${sub.excerpt?.pre || ''}${sub.excerpt?.match || trimmed}${sub.excerpt?.post || ''}`;
            found.push({
              cfi: String(sub.cfi),
              excerpt: excerpt.replace(/\s+/g, ' ').trim(),
              sectionLabel: result.label ? String(result.label) : undefined,
            });
            if (found.length >= 60) break;
          }
        } else if (result?.cfi) {
          const excerpt = typeof result.excerpt === 'string'
            ? result.excerpt
            : `${result.excerpt?.pre || ''}${result.excerpt?.match || trimmed}${result.excerpt?.post || ''}`;
          found.push({
            cfi: String(result.cfi),
            excerpt: excerpt.replace(/\s+/g, ' ').trim(),
            sectionLabel: result.label ? String(result.label) : undefined,
          });
        }
        if (found.length > 0 && found.length % 6 === 0) {
          setSearchHits([...found]);
        }
        if (found.length >= 60) break;
      }
    } catch {}
    if (searchRunIdRef.current === runId) {
      setSearchHits(found);
      setSearching(false);
    }
  }, []);

  const fontGroups = useMemo(() => {
    const groups: Array<{ key: string; label: string; fonts: typeof READER_FONT_FAMILIES }> = [
      { key: 'zh', label: '中文字体', fonts: [] },
      { key: 'ar', label: '阿拉伯语字体', fonts: [] },
      { key: 'en', label: '英文字体', fonts: [] },
      { key: 'system', label: '系统', fonts: [] },
    ];
    for (const f of READER_FONT_FAMILIES) {
      const g = groups.find((x) => x.key === f.script) || groups[3];
      g.fonts.push(f);
    }
    return groups.filter((g) => g.fonts.length > 0);
  }, []);

  return (
    <div
      dir={uiRtl ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[200] h-[100dvh] w-full flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: palette.paper, color: palette.ink, fontFamily: FOLIATE_UI_SANS_FONT }}
    >
      {(prefs.brightness ?? 100) < 100 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[260]"
          style={{ backgroundColor: `rgba(8, 6, 4, ${((100 - (prefs.brightness ?? 100)) / 100 * 0.62).toFixed(3)})` }}
        />
      )}
      {/* Floating Apple-Books Liquid-Glass Top Controls (auto-hidden while reading) */}
      <header
        className={`fixed top-0 inset-x-0 z-40 pointer-events-none pt-[max(12px,env(safe-area-inset-top))] px-3.5 sm:px-6 flex items-center justify-between gap-2 transition-all duration-300 ${
          controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
        }`}
      >
        <div className="pointer-events-auto flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
          </button>
          <span
            className="hidden sm:inline-flex items-center px-3.5 h-9 rounded-full backdrop-blur-2xl border text-[13px] font-medium truncate max-w-[260px] shadow-[0_6px_20px_rgba(0,0,0,0.06)]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            {book.title}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setDrawerTab('toc');
              setShowToc((v) => !v);
              setShowSettings(false);
            }}
            aria-label={isEn ? 'Contents & Notes' : '目录与笔记'}
            className="w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <ListTree className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawerTab('search');
              setShowToc(true);
              setShowSettings(false);
            }}
            aria-label={isEn ? 'Search book' : '书内搜索'}
            className="w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleBookmark()}
            aria-label={isEn ? 'Bookmark' : '书签'}
            className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95 ${activeBookmark ? 'text-[#9B5B2E]' : ''}`}
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <Bookmark className={`w-4 h-4 ${activeBookmark ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => openAiWithText('summarize')}
            aria-label={isEn ? 'AI Reading Companion' : 'AI 伴读'}
            className="h-10 px-3 rounded-full flex items-center gap-1.5 backdrop-blur-2xl border text-[12px] font-medium shadow-[0_8px_24px_rgba(0,0,0,0.10)] transition-transform active:scale-95 text-[#9B5B2E]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isEn ? 'AI' : 'AI 伴读'}</span>
          </button>
        </div>
      </header>

      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {showToc && (
          <aside
            onClick={(e) => e.stopPropagation()}
            className="fixed top-[max(62px,calc(env(safe-area-inset-top)+52px))] bottom-20 start-3.5 sm:start-6 z-40 w-84 max-w-[88vw] rounded-3xl p-3.5 flex flex-col backdrop-blur-2xl border shadow-[0_20px_50px_rgba(0,0,0,0.16)]"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
              <div className="flex items-center gap-1 p-0.5 rounded-full border" style={{ borderColor: glassBorder }}>
                {([
                  { id: 'toc' as const, label: isEn ? 'Contents' : isAr ? 'الفهرس' : '目录' },
                  { id: 'notes' as const, label: isEn ? `Notes (${annotations.length})` : `笔记 (${annotations.length})` },
                  { id: 'search' as const, label: isEn ? 'Search' : isAr ? 'بحث' : '搜索' },
                ]).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors ${
                      drawerTab === tab.id ? 'bg-[#9B5B2E] text-white' : 'opacity-70 hover:opacity-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowToc(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1">
              {drawerTab === 'toc' && (
                toc.length === 0 ? (
                  <p className="py-8 text-center text-[12.5px] opacity-60">
                    {isEn ? 'No table of contents' : '本书暂无目录'}
                  </p>
                ) : (
                  toc.map((item, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        void viewRef.current?.goTo?.(item.href);
                        setShowToc(false);
                      }}
                      className="w-full text-start px-2.5 py-2 rounded-xl text-[13px] hover:bg-black/5 dark:hover:bg-white/10 truncate"
                      style={{ paddingInlineStart: `${10 + item.depth * 14}px` }}
                    >
                      {item.label}
                    </button>
                  ))
                )
              )}

              {drawerTab === 'notes' && (
                annotations.length === 0 ? (
                  <p className="py-8 px-3 text-center text-[12.5px] opacity-60 leading-relaxed">
                    {isEn
                      ? 'Select text to highlight or tap Bookmark in the top bar.'
                      : '划选段落即可划线/批注，或点击右上角书签标记本页。'}
                  </p>
                ) : (
                  annotations.map((ann) => (
                    <div
                      key={ann.id}
                      className="group rounded-2xl p-2.5 border hover:border-[#9B5B2E]/50 transition-colors"
                      style={{ borderColor: glassBorder }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (ann.chapterId && ann.chapterId.startsWith('epubcfi')) {
                              void viewRef.current?.goTo?.(ann.chapterId);
                            } else if (typeof ann.pageIndex === 'number' && ann.pageIndex > 0) {
                              void viewRef.current?.goToFraction?.(Math.min(0.999, ann.pageIndex / 100));
                            }
                            setShowToc(false);
                          }}
                          className="flex-1 text-start min-w-0"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] opacity-65 mb-1">
                            {ann.kind === 'bookmark' ? <Bookmark className="w-3 h-3 text-[#9B5B2E]" /> : <Highlighter className="w-3 h-3 text-[#9B5B2E]" />}
                            <span>{ann.kind === 'bookmark' ? (isEn ? 'Bookmark' : '书签') : ann.note ? (isEn ? 'Note' : '批注') : (isEn ? 'Highlight' : '划线')}</span>
                            {typeof ann.pageIndex === 'number' && <span>· {ann.pageIndex}%</span>}
                          </div>
                          {ann.selectedText && (
                            <p className="text-[12.5px] line-clamp-3 leading-relaxed">{ann.selectedText}</p>
                          )}
                          {ann.note && (
                            <p className="mt-1 text-[12px] opacity-75 line-clamp-2">{ann.note}</p>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteAnnotationById(ann.id)}
                          aria-label="Delete"
                          className="w-6 h-6 rounded-lg flex items-center justify-center opacity-50 hover:opacity-100 hover:text-[#A8382B] shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )
              )}

              {drawerTab === 'search' && (
                <div className="space-y-2.5">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void runBookSearch(searchQuery);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={isEn ? 'Search inside this book...' : '输入关键词书内搜索...'}
                      className="flex-1 h-9 px-3 rounded-xl border bg-transparent text-[13px] focus:outline-none focus:border-[#9B5B2E]"
                      style={{ borderColor: glassBorder }}
                    />
                    <button
                      type="submit"
                      className="h-9 px-3 rounded-xl bg-[#9B5B2E] text-white text-[12px] font-medium shrink-0"
                    >
                      {isEn ? 'Go' : '搜索'}
                    </button>
                  </form>
                  {searching && (
                    <div className="py-6 flex items-center justify-center gap-2 text-[12px] opacity-70">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{isEn ? 'Searching...' : '正在全文检索...'}</span>
                    </div>
                  )}
                  {!searching && searchQuery.trim() && searchHits.length === 0 && (
                    <p className="py-6 text-center text-[12.5px] opacity-60">
                      {isEn ? 'No matches found' : '未找到匹配内容'}
                    </p>
                  )}
                  {searchHits.map((hit, idx) => (
                    <button
                      key={`${hit.cfi}_${idx}`}
                      type="button"
                      onClick={() => {
                        void viewRef.current?.goTo?.(hit.cfi);
                        setShowToc(false);
                      }}
                      className="w-full text-start p-2.5 rounded-2xl border hover:border-[#9B5B2E]/50 transition-colors"
                      style={{ borderColor: glassBorder }}
                    >
                      {hit.sectionLabel && (
                        <div className="text-[11px] font-medium text-[#9B5B2E] truncate mb-0.5">{hit.sectionLabel}</div>
                      )}
                      <p className="text-[12.5px] leading-relaxed line-clamp-3 opacity-90">{hit.excerpt}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        <div
          className="relative flex-1 min-w-0 h-full"
          onClick={(e) => {
            if (showToc || showSettings) {
              setShowToc(false);
              setShowSettings(false);
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
            const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
            if (flow === 'paginated' && relX < 0.14) {
              prevPage(relY);
              return;
            }
            if (flow === 'paginated' && relX > 0.86) {
              nextPage(relY);
              return;
            }
            setChromeVisible((v) => !v);
          }}
        >
          <div ref={mountRef} className="w-full h-full" />
          {flip && <PaperFlipOverlay flip={flip} metricsRef={flipMetricsRef} onDone={flipDone} />}
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center">
              <Loader2 className="w-6 h-6 animate-spin opacity-60" />
              {loadingMessage && (
                <span className="text-[12.5px] opacity-65">{loadingMessage}</span>
              )}
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[14px] text-[#A8382B]">
              {error}
            </div>
          )}

          {showSettings && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`fixed bottom-16 ${
                uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'
              } w-72 max-w-[88vw] max-h-[74vh] overflow-y-auto rounded-3xl backdrop-blur-2xl border p-4 shadow-[0_20px_50px_rgba(0,0,0,0.18)] z-40`}
              style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12.5px] font-medium opacity-75">阅读外观与排版</span>
                <button type="button" onClick={() => setShowSettings(false)} className="w-7 h-7 rounded-full flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">翻页方式</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: glassBorder }}>
                  <button
                    type="button"
                    onClick={() => setFlow('paginated')}
                    className="px-3 py-1 text-[12px]"
                    style={flow === 'paginated' ? { backgroundColor: '#9B5B2E', color: '#fff' } : undefined}
                  >
                    分页
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlow('scrolled')}
                    className="px-3 py-1 text-[12px]"
                    style={flow === 'scrolled' ? { backgroundColor: '#9B5B2E', color: '#fff' } : undefined}
                  >
                    滚动
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">字号</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: Math.max(14, prefs.fontSize - 1) })}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[13px] w-8 text-center tabular-nums">{prefs.fontSize}</span>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: Math.min(34, prefs.fontSize + 1) })}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: glassBorder }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="py-2 space-y-2">
                <div className="flex items-center justify-between text-[12px] opacity-75">
                  <span>{isEn ? 'Themes' : '阅读主题'}</span>
                  <span>{APPLE_READER_THEMES[normalizeAppleTheme(prefs.appleTheme, prefs.bgPreset)].label[isEn ? 'en' : 'zh']}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {APPLE_READER_THEME_LIST.map((opt) => {
                    const active = normalizeAppleTheme(prefs.appleTheme, prefs.bgPreset) === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updatePrefs({ appleTheme: opt.id, bgPreset: opt.bgPreset, ...(opt.widthOverride ? { widthMode: opt.widthOverride } : {}) })}
                        className="flex flex-col items-center justify-center py-2 rounded-xl border transition-all"
                        style={{
                          backgroundColor: opt.bg,
                          color: opt.ink,
                          borderColor: active ? '#9B5B2E' : 'rgba(128,120,110,0.22)',
                          boxShadow: active ? '0 0 0 1.5px #9B5B2E' : undefined,
                        }}
                      >
                        <span className="text-[15px] leading-none mb-0.5" style={{ fontWeight: opt.fontWeight }}>Aa</span>
                        <span className="text-[10px] opacity-80">{opt.label[isEn ? 'en' : 'zh']}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="py-2 space-y-1">
                <div className="flex items-center justify-between text-[12px] opacity-75">
                  <span>{isEn ? 'Brightness' : '屏幕亮度'}</span>
                  <span className="tabular-nums">{prefs.brightness ?? 100}%</span>
                </div>
                <div className="flex items-center gap-2">
                  <Sun className="w-3.5 h-3.5 opacity-45 shrink-0" />
                  <input
                    type="range"
                    min={45}
                    max={100}
                    step={1}
                    value={prefs.brightness ?? 100}
                    onChange={(e) => updatePrefs({ brightness: Number(e.target.value) })}
                    className="flex-1 accent-[#9B5B2E] cursor-pointer"
                  />
                  <Sun className="w-4 h-4 opacity-85 shrink-0" />
                </div>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">版心</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: glassBorder }}>
                  {(
                    [
                      { id: 'narrow', label: '窄' },
                      { id: 'standard', label: '标准' },
                      { id: 'wide', label: '全宽' },
                    ] as Array<{ id: ReaderWidthMode; label: string }>
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => updatePrefs({ widthMode: o.id })}
                      className="px-3 py-1 text-[12px]"
                      style={prefs.widthMode === o.id ? { backgroundColor: '#9B5B2E', color: '#fff' } : undefined}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              {hasOriginalPdf && onSwitchToOriginalPdf && (
                <div className="py-2 border-t flex items-center justify-between" style={{ borderColor: glassBorder }}>
                  <span className="text-[12px] opacity-65">{isEn ? 'Original edition' : isAr ? 'النسخة الأصلية' : '原版归档'}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettings(false);
                      onSwitchToOriginalPdf();
                    }}
                    className="text-[12px] font-medium text-[#9B5B2E] hover:underline"
                  >
                    {isEn ? 'View Original PDF' : isAr ? 'عرض PDF الأصلي' : '查看原版 PDF'}
                  </button>
                </div>
              )}

              {fontGroups.map((group) => (
                <div key={group.key} className="py-1.5">
                  <div className="text-[11.5px] opacity-60 mb-1">{group.label}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.fonts.map((f) => {
                      const active = prefs.fontFamily === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updatePrefs({ fontFamily: f.id as ReaderFontFamilyId })}
                          className="px-2.5 py-1.5 rounded-full border text-[12px]"
                          style={{
                            borderColor: active ? '#9B5B2E' : glassBorder,
                            color: active ? '#9B5B2E' : undefined,
                            fontFamily: f.css,
                          }}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom-Right Translucent Circular Liquid-Glass Button (Aa / Settings) */}
      <button
        type="button"
        onClick={() => setShowSettings((v) => !v)}
        aria-label="阅读外观与排版"
        className={`fixed bottom-[max(18px,calc(env(safe-area-inset-bottom)+10px))] ${
          uiRtl ? 'left-4 sm:left-6' : 'right-4 sm:right-6'
        } z-40 w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.12)] transition-all duration-300 cursor-pointer active:scale-95 ${
          controlsActive ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
        } ${showSettings ? 'ring-2 ring-[#9B5B2E]/60 text-[#9B5B2E]' : ''}`}
        style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
      >
        <Type className="w-4 h-4" />
      </button>

      {/* Passage Selection Action Bar (Highlight / Note / Translate / AI Explain) */}
      {selectedPassage && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-24 inset-x-0 z-50 flex justify-center px-4 pointer-events-none"
        >
          <div
            className="pointer-events-auto max-w-md w-full sm:w-auto rounded-2xl backdrop-blur-2xl border shadow-[0_18px_48px_rgba(0,0,0,0.22)] p-2 space-y-2"
            style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
          >
            <div className="flex items-center gap-1 flex-wrap justify-center">
              <button
                type="button"
                onClick={async () => {
                  await saveAnnotationRecord({ kind: 'highlight', selectedText: selectedPassage, color: 'yellow' });
                  setSelectedPassage(null);
                  showToast(isEn ? 'Highlighted' : '已划线保存');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Highlighter className="w-3.5 h-3.5 text-[#C99A00]" />
                <span>{isEn ? 'Highlight' : '划线'}</span>
              </button>
              <button
                type="button"
                onClick={() => setNoteComposerOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                <StickyNote className="w-3.5 h-3.5 text-[#9B5B2E]" />
                <span>{isEn ? 'Note' : '批注'}</span>
              </button>
              <button
                type="button"
                onClick={() => openAiWithText('translate', selectedPassage)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Languages className="w-3.5 h-3.5" />
                <span>{isEn ? 'Translate' : '翻译'}</span>
              </button>
              <button
                type="button"
                onClick={() => openAiWithText('explain', selectedPassage)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium text-[#9B5B2E] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isEn ? 'AI Explain' : 'AI 精讲'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedPassage(null);
                  setNoteComposerOpen(false);
                }}
                aria-label="Close"
                className="w-7 h-7 rounded-xl flex items-center justify-center opacity-60 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {noteComposerOpen && (
              <div className="flex items-center gap-1.5 pt-1 border-t" style={{ borderColor: glassBorder }}>
                <input
                  type="text"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder={isEn ? 'Write a thought...' : '写下你的批注想法...'}
                  className="flex-1 h-8 px-2.5 rounded-xl border bg-transparent text-[12.5px] focus:outline-none focus:border-[#9B5B2E]"
                  style={{ borderColor: glassBorder }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    await saveAnnotationRecord({
                      kind: 'note',
                      selectedText: selectedPassage,
                      note: noteDraft.trim(),
                    });
                    setNoteDraft('');
                    setNoteComposerOpen(false);
                    setSelectedPassage(null);
                    showToast(isEn ? 'Note saved' : '批注已保存');
                  }}
                  className="h-8 px-3 rounded-xl bg-[#9B5B2E] text-white text-[12px] font-medium shrink-0"
                >
                  {isEn ? 'Save' : '保存'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subtle status toast */}
      {toastMsg && (
        <div className="fixed top-16 inset-x-0 z-50 flex justify-center pointer-events-none">
          <div className="px-3.5 py-1.5 rounded-full bg-[#1E1D1B]/90 text-white text-[12px] font-medium shadow-lg">
            {toastMsg}
          </div>
        </div>
      )}

      {/* Auto-hiding prev/next + interactive progress scrubber pill */}
      <div
        className={`fixed bottom-9 inset-x-0 z-30 flex justify-center px-4 pointer-events-none transition-all duration-300 ${
          controlsActive ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
        }`}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto h-10 px-3 rounded-full backdrop-blur-2xl border shadow-[0_8px_24px_rgba(0,0,0,0.10)] flex items-center gap-2.5 max-w-md w-full sm:w-auto"
          style={{ backgroundColor: glassSurfaceBg, borderColor: glassBorder }}
        >
          <button type="button" onClick={() => prevPage()} aria-label="Previous" className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 shrink-0">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={progressPct}
            aria-label={isEn ? 'Reading progress' : '阅读进度'}
            onChange={(e) => {
              const nextPct = Number(e.target.value);
              setProgressPct(nextPct);
              void viewRef.current?.goToFraction?.(Math.min(0.999, Math.max(0, nextPct / 100)));
            }}
            className="w-32 sm:w-44 accent-[#9B5B2E] cursor-pointer"
          />
          <span className="text-[11.5px] opacity-75 tabular-nums min-w-[36px] text-center shrink-0">{progressPct}%</span>
          <button type="button" onClick={() => nextPage()} aria-label="Next" className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 shrink-0">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Minimal quiet bottom progress caption + ultra-thin hairline track */}
      <footer className="shrink-0 z-20 pointer-events-none select-none">
        <div className="px-4 py-1 flex items-center justify-center text-[11px] opacity-75 tabular-nums">
          {progressPct}%
        </div>
        <div className="w-full h-[2px] bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full bg-[#9B5B2E]/75 transition-[width] duration-300"
            style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }}
          />
        </div>
      </footer>

      {tappedWord && (
        <InstantWordCard
          book={book}
          word={tappedWord.word}
          contextSentence={tappedWord.contextSentence}
          pageNumber={1}
          locale={locale}
          dark={dark}
          onClose={() => setTappedWord(null)}
          onDeepDive={(action, w, ctx) => {
            setAiPayload((prev) => ({
              text: action === 'translate' ? ctx || w : w,
              contextPassage: ctx,
              autoAction: action,
              autoRunSeq: prev.autoRunSeq + 1,
            }));
            setAiOpen(true);
            setTappedWord(null);
          }}
        />
      )}

      <AiReadingAssistant
        open={aiOpen}
        book={book}
        chapterId=""
        chapterTitle={book.title}
        pageNumber={1}
        selectedText={aiPayload.text}
        contextPassage={aiPayload.contextPassage}
        autoAction={aiPayload.autoAction}
        autoRunSeq={aiPayload.autoRunSeq}
        locale={locale}
        dark={dark}
        onClose={() => setAiOpen(false)}
        onSaveAsNote={persistNote}
      />
    </div>
  );
};

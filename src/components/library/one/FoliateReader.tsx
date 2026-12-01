import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ListTree,
  Loader2,
  Minus,
  Plus,
  Settings2,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ReadingAiAction } from '../../../../server/libraryReadingAi.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary, saveLocalAnnotation } from './libraryStorage.ts';
import { InstantWordCard } from './InstantWordCard.tsx';
import { AiReadingAssistant } from './AiReadingAssistant.tsx';
import {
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
import { PaperFlipOverlay, usePaperFlip } from './PaperFlip.tsx';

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
}) => {
  const rtl = isBookRtl(book);
  const uiRtl = locale === 'ar';
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);
  const lastPctRef = useRef(-1);
  const fallbackFiredRef = useRef(false);
  const prefsRef = useRef<ReaderPreferences>(loadReaderPreferences());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toc, setToc] = useState<FlatTocItem[]>([]);
  const [showToc, setShowToc] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [flow, setFlow] = useState<'paginated' | 'scrolled'>(
    prefsRef.current.layoutMode === 'scroll' ? 'scrolled' : 'paginated',
  );
  const [prefs, setPrefs] = useState<ReaderPreferences>(prefsRef.current);
  const [tappedWord, setTappedWord] = useState<{ word: string; contextSentence: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const { flip, trigger: triggerFlip, done: flipDone } = usePaperFlip();
  const [aiPayload, setAiPayload] = useState<{
    text: string;
    contextPassage?: string;
    autoAction?: ReadingAiAction;
    autoRunSeq: number;
  }>({ text: '', autoRunSeq: 0 });

  const palette = useMemo(() => resolveReaderPalette(prefs), [prefs]);
  const dark = palette.isDark;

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
          blob = new Blob([localBin.data.slice(0)], { type: localBin.mimeType || 'application/epub+zip' });
        } else if (epubUrl) {
          const res = await fetch(epubUrl, { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          blob = await res.blob();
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
            try {
              localStorage.setItem(CFI_STORAGE_PREFIX + book.id, cfi);
            } catch {}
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
            const hit = wordAtPoint(doc, ev.clientX, ev.clientY);
            if (hit) setTappedWord({ word: hit.word, contextSentence: hit.sentence });
          });
          let selTimer = 0;
          doc.addEventListener('selectionchange', () => {
            window.clearTimeout(selTimer);
            selTimer = window.setTimeout(() => {
              const sel = doc.getSelection?.();
              const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
              if (text && text.length <= 60 && text.split(/\s+/).length <= 4) {
                setTappedWord({ word: text, contextSentence: text });
              }
            }, 350);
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

  // 真纸翻页：先起纸（PaperFlip 覆盖层），稍后让 foliate 在纸下完成平滑翻页
  const turnWithFlip = useCallback(
    (dir: 'next' | 'prev') => {
      const el = mountRef.current;
      const spread = !!el && el.clientWidth > el.clientHeight && flow === 'paginated';
      triggerFlip({
        dir,
        rtl,
        spread,
        paper: palette.paper,
        paperBack: palette.surface,
        snapshot: null,
      });
      window.setTimeout(() => {
        if (dir === 'next') void viewRef.current?.next?.();
        else void viewRef.current?.prev?.();
      }, 110);
    },
    [flow, palette.paper, palette.surface, rtl, triggerFlip],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        turnWithFlip(rtl ? 'next' : 'prev');
      } else if (e.key === 'ArrowRight') {
        turnWithFlip(rtl ? 'prev' : 'next');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rtl, turnWithFlip]);

  // 底栏左右按钮按视觉方向：RTL 书里左侧是「下一页」
  const prevPage = () => turnWithFlip(rtl ? 'next' : 'prev');
  const nextPage = () => turnWithFlip(rtl ? 'prev' : 'next');

  const persistNote = useCallback(
    async (p: { selectedText: string; note: string; aiExplanation: string }) => {
      const payload = {
        chapterId: '',
        selectedText: p.selectedText,
        note: p.note,
        aiExplanation: p.aiExplanation,
        kind: 'note' as const,
        pageIndex: 1,
      };
      try {
        const res = await fetch(`/api/library/books/${encodeURIComponent(book.id)}/annotations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => null);
        const saved = res.ok && data?.annotation
          ? data.annotation
          : { id: `ann_local_${Date.now()}`, bookId: book.id, createdAt: new Date().toISOString(), ...payload };
        saveLocalAnnotation(book.id, saved);
      } catch {
        saveLocalAnnotation(book.id, {
          id: `ann_local_${Date.now()}`,
          bookId: book.id,
          createdAt: new Date().toISOString(),
          ...payload,
        } as any);
      }
    },
    [book.id],
  );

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
      className="fixed inset-0 z-[120] flex flex-col"
      style={{ backgroundColor: palette.paper, color: palette.ink }}
    >
      <header
        className="min-h-14 pt-[env(safe-area-inset-top)] px-3 sm:px-5 flex items-center justify-between gap-2 shrink-0 border-b"
        style={{ borderColor: palette.border }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <button type="button" onClick={onClose} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
            <ArrowLeft className={`w-4 h-4 ${uiRtl ? 'rotate-180' : ''}`} />
          </button>
          <span className="text-[14px] font-medium truncate">{book.title}</span>
        </div>
        <div className="flex items-center gap-1">
          {toc.length > 0 && (
            <button type="button" onClick={() => setShowToc((v) => !v)} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
              <ListTree className="w-4 h-4" />
            </button>
          )}
          <button type="button" onClick={() => setShowSettings((v) => !v)} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
            <Settings2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="relative flex-1 flex overflow-hidden">
        {showToc && (
          <aside className="w-72 max-w-[80vw] p-3 overflow-y-auto shrink-0 border-e" style={{ borderColor: palette.border }}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-medium opacity-70">目录</span>
              <button type="button" onClick={() => setShowToc(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {toc.map((item, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  void viewRef.current?.goTo?.(item.href);
                  setShowToc(false);
                }}
                className="w-full text-start px-2.5 py-2 rounded-lg text-[13px] hover:bg-black/5 truncate"
                style={{ paddingInlineStart: `${10 + item.depth * 14}px` }}
              >
                {item.label}
              </button>
            ))}
          </aside>
        )}

        <div className="relative flex-1 min-w-0">
          <div ref={mountRef} className="w-full h-full" />
          {flip && <PaperFlipOverlay flip={flip} onDone={flipDone} />}
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin opacity-60" />
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[14px] text-[#A8382B]">
              {error}
            </div>
          )}

          {showSettings && (
            <div
              className="absolute top-2 end-2 w-72 max-w-[86vw] max-h-[76%] overflow-y-auto rounded-2xl border p-3 shadow-xl z-10"
              style={{ backgroundColor: palette.paper, borderColor: palette.border }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[12.5px] font-medium opacity-70">阅读设置</span>
                <button type="button" onClick={() => setShowSettings(false)}>
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">翻页方式</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: palette.border }}>
                  <button
                    type="button"
                    onClick={() => setFlow('paginated')}
                    className="px-3 py-1 text-[12px]"
                    style={flow === 'paginated' ? { backgroundColor: '#B8381F', color: '#fff' } : undefined}
                  >
                    分页
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlow('scrolled')}
                    className="px-3 py-1 text-[12px]"
                    style={flow === 'scrolled' ? { backgroundColor: '#B8381F', color: '#fff' } : undefined}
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
                    style={{ borderColor: palette.border }}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[13px] w-8 text-center">{prefs.fontSize}</span>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ fontSize: Math.min(34, prefs.fontSize + 1) })}
                    className="w-7 h-7 rounded-full border flex items-center justify-center"
                    style={{ borderColor: palette.border }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">底色</span>
                <div className="flex gap-1.5">
                  {(Object.keys(READER_BG_PRESETS) as Array<Exclude<ReaderBgPresetId, 'custom' | 'night'>>).map((id) => {
                    const p = READER_BG_PRESETS[id];
                    const active = prefs.bgPreset === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        title={p.label}
                        onClick={() => updatePrefs({ bgPreset: id })}
                        className="w-7 h-7 rounded-full border"
                        style={{
                          backgroundColor: p.paper,
                          borderColor: active ? '#B8381F' : palette.border,
                          boxShadow: active ? '0 0 0 1.5px #B8381F' : undefined,
                        }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between py-2">
                <span className="text-[13px]">版心</span>
                <div className="flex rounded-full border overflow-hidden" style={{ borderColor: palette.border }}>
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
                      style={prefs.widthMode === o.id ? { backgroundColor: '#B8381F', color: '#fff' } : undefined}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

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
                            borderColor: active ? '#B8381F' : palette.border,
                            color: active ? '#B8381F' : undefined,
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

      <footer
        className="h-12 px-4 border-t flex items-center justify-between shrink-0"
        style={{ borderColor: palette.border }}
      >
        <button type="button" onClick={prevPage} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-[12px] opacity-60 tabular-nums">{progressPct}%</span>
        <button type="button" onClick={nextPage} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
          <ChevronRight className="w-4 h-4" />
        </button>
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

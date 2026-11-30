import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ListTree, Loader2, Sun, Moon, BookOpen, X } from 'lucide-react';
import ePub from 'epubjs';
import type { Book } from '../../../types/index.ts';
import { isBookRtl, type LibraryLocale } from './libraryTypes.ts';
import { loadLocalBookBinary } from './libraryStorage.ts';

export interface EpubNativeFallbackProps {
  book: Book;
  epubUrl?: string;
  locale: LibraryLocale;
  initialCfi?: string;
  onClose: () => void;
  onCfiChange?: (cfi: string, progressPct: number) => void;
}

export const EpubNativeFallback: React.FC<EpubNativeFallbackProps> = ({
  book,
  epubUrl,
  locale,
  initialCfi,
  onClose,
  onCfiChange,
}) => {
  const rtl = isBookRtl(book);
  const uiRtl = locale === 'ar';
  const mountRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'day' | 'paper' | 'night'>('paper');
  const [toc, setToc] = useState<Array<{ label: string; href: string }>>([]);
  const [showToc, setShowToc] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let epubInstance: any = null;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const localBin = await loadLocalBookBinary(book.id);
        let source: ArrayBuffer | string | null = localBin?.data ? localBin.data.slice(0) : null;
        if (!source && epubUrl) {
          const res = await fetch(epubUrl, { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          source = await res.arrayBuffer();
        }
        if (!source) throw new Error('EPUB binary unavailable');
        if (cancelled || !mountRef.current) return;

        epubInstance = ePub(source);
        const rendition = epubInstance.renderTo(mountRef.current, {
          width: '100%',
          height: '100%',
          spread: 'none',
          flow: 'paginated',
        });
        renditionRef.current = rendition;

        rendition.themes.register('day', { body: { background: '#FCFBF9', color: '#1E1D1B' } });
        rendition.themes.register('paper', { body: { background: '#FAF7F0', color: '#211C16' } });
        rendition.themes.register('night', { body: { background: '#161614', color: '#E4DFD6' } });
        rendition.themes.select(theme);

        await rendition.display(initialCfi || undefined);
        if (cancelled) return;
        setLoading(false);

        const nav = await epubInstance.loaded.navigation;
        if (!cancelled && Array.isArray(nav?.toc)) {
          setToc(nav.toc.map((n: any) => ({ label: String(n.label || '').trim(), href: String(n.href || '') })));
        }

        rendition.on('relocated', (loc: any) => {
          const cfi = loc?.start?.cfi;
          const pct = Math.round((Number(loc?.start?.percentage) || 0) * 100);
          if (cfi) onCfiChange?.(cfi, pct);
        });
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Failed to open EPUB');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        epubInstance?.destroy?.();
      } catch {}
    };
  }, [book.id, epubUrl, initialCfi]);

  useEffect(() => {
    try {
      renditionRef.current?.themes?.select(theme);
    } catch {}
  }, [theme]);

  const prevPage = () => {
    if (rtl) renditionRef.current?.next?.();
    else renditionRef.current?.prev?.();
  };

  const nextPage = () => {
    if (rtl) renditionRef.current?.prev?.();
    else renditionRef.current?.next?.();
  };

  const bgClass =
    theme === 'night'
      ? 'bg-[#161614] text-[#E4DFD6]'
      : theme === 'day'
        ? 'bg-[#FCFBF9] text-[#1E1D1B]'
        : 'bg-[#FAF7F0] text-[#211C16]';

  return (
    <div dir={uiRtl ? 'rtl' : 'ltr'} className={`fixed inset-0 z-[120] flex flex-col ${bgClass}`}>
      <header className="h-14 px-4 border-b border-current/10 flex items-center justify-between gap-2 shrink-0">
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
          <button
            type="button"
            onClick={() => setTheme((m) => (m === 'paper' ? 'night' : m === 'night' ? 'day' : 'paper'))}
            className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5"
          >
            {theme === 'night' ? <Moon className="w-4 h-4" /> : theme === 'day' ? <Sun className="w-4 h-4" /> : <BookOpen className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <div className="relative flex-1 flex overflow-hidden">
        {showToc && (
          <aside className="w-72 max-w-[80vw] border-e border-current/10 p-3 overflow-y-auto shrink-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12.5px] font-medium opacity-70">EPUB TOC</span>
              <button type="button" onClick={() => setShowToc(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {toc.map((item, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  renditionRef.current?.display?.(item.href);
                  setShowToc(false);
                }}
                className="w-full text-start px-2.5 py-2 rounded-lg text-[13px] hover:bg-black/5 truncate"
              >
                {item.label}
              </button>
            ))}
          </aside>
        )}

        <div className="relative flex-1">
          <div ref={mountRef} className="w-full h-full" />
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
        </div>
      </div>

      <footer className="h-12 px-4 border-t border-current/10 flex items-center justify-between shrink-0">
        <button type="button" onClick={prevPage} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-[12px] opacity-60">EPUB 3</span>
        <button type="button" onClick={nextPage} className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-black/5">
          <ChevronRight className="w-4 h-4" />
        </button>
      </footer>
    </div>
  );
};

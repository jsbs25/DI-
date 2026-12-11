import React, { useMemo, useState } from 'react';
import { Check, Globe, Search, Star, X } from 'lucide-react';
import type { InterpreterLanguageSpec, ProviderAvailability } from '../../services/interpreter/types';

interface LanguageSelectorModalProps {
  open: boolean;
  title: string;
  languages: InterpreterLanguageSpec[];
  selectedCode: string;
  allowAuto?: boolean;
  availability?: ProviderAvailability;
  onSelect: (code: string) => void;
  onClose: () => void;
}

const RECENTS_KEY = 'one_interpreter_recent_langs_v1';
const FAVS_KEY = 'one_interpreter_fav_langs_v1';

function readStoredList(key: string, fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(0, 12) : fallback;
  } catch {
    return fallback;
  }
}

export const LanguageSelectorModal: React.FC<LanguageSelectorModalProps> = ({
  open,
  title,
  languages,
  selectedCode,
  allowAuto = false,
  availability,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'primary' | 'favorites'>('all');
  const [recents, setRecents] = useState<string[]>(() => readStoredList(RECENTS_KEY, ['zh', 'en', 'ar', 'fr', 'es']));
  const [favorites, setFavorites] = useState<string[]>(() => readStoredList(FAVS_KEY, ['zh', 'en', 'ar']));

  const toggleFavorite = (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const next = prev.includes(code) ? prev.filter((c) => c !== code) : [code, ...prev].slice(0, 16);
      try {
        localStorage.setItem(FAVS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleChoose = (code: string) => {
    if (code !== 'auto') {
      setRecents((prev) => {
        const next = [code, ...prev.filter((c) => c !== code)].slice(0, 8);
        try {
          localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    }
    onSelect(code);
    onClose();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return languages.filter((lang) => {
      if (filterMode === 'primary' && !lang.openaiRealtimeOutput) return false;
      if (filterMode === 'favorites' && !favorites.includes(lang.code)) return false;
      if (!q) return true;
      return (
        lang.code.toLowerCase().includes(q) ||
        lang.nameEn.toLowerCase().includes(q) ||
        lang.nameNative.toLowerCase().includes(q) ||
        lang.nameZh.toLowerCase().includes(q) ||
        (lang.regionHint || '').toLowerCase().includes(q)
      );
    });
  }, [languages, query, filterMode, favorites]);

  const recentSpecs = useMemo(
    () => recents.map((c) => languages.find((l) => l.code === c)).filter(Boolean) as InterpreterLanguageSpec[],
    [recents, languages],
  );

  if (!open) return null;

  const getCapabilityNote = (lang: InterpreterLanguageSpec) => {
    if (lang.openaiRealtimeOutput) {
      return availability?.openaiConfigured
        ? 'WebRTC Direct · Live Speech'
        : '13-Lang Primary Tier · Gemini Live';
    }
    if (lang.geminiLiveTranslateOutput) {
      return 'Gemini Live Speech · Extended';
    }
    return 'Universal Fallback Pipeline';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--i2-border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Globe className="h-4 w-4 text-[var(--i2-text-secondary)]" />
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            <span className="text-xs text-[var(--i2-text-secondary)] tabular-nums">
              {languages.length} languages
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--i2-text-secondary)] transition hover:bg-[var(--i2-surface-elevated)] hover:text-[var(--i2-text)]"
            aria-label="Close language selector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Filter */}
        <div className="border-b border-[var(--i2-border)] px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-secondary)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search English, native script, 中文, or ISO code (e.g. ar, zh, en)..."
              autoFocus
              className="w-full rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] py-2.5 pl-9 pr-3 text-sm text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-secondary)] focus:border-[var(--i2-brand)]"
            />
          </div>
          <div className="mt-2.5 flex items-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`border-b-2 pb-1 font-medium transition ${
                filterMode === 'all'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              All ({languages.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('primary')}
              className={`border-b-2 pb-1 font-medium transition ${
                filterMode === 'primary'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              13 OpenAI Direct Outputs
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('favorites')}
              className={`border-b-2 pb-1 font-medium transition ${
                filterMode === 'favorites'
                  ? 'border-[var(--i2-text)] text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              Favorites ({favorites.length})
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-3 py-2">
          {allowAuto && !query.trim() && filterMode === 'all' && (
            <button
              type="button"
              onClick={() => handleChoose('auto')}
              className={`mb-2 flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition ${
                selectedCode === 'auto'
                  ? 'bg-[var(--i2-surface-elevated)] font-medium'
                  : 'hover:bg-[var(--i2-surface-elevated)]/60'
              }`}
            >
              <div>
                <div className="text-sm font-medium">Auto-Detect Source Language</div>
                <div className="text-xs text-[var(--i2-text-secondary)]">
                  Detects across all 74 documented input languages automatically
                </div>
              </div>
              {selectedCode === 'auto' && <Check className="h-4 w-4 text-[var(--i2-brand)]" />}
            </button>
          )}

          {!query.trim() && filterMode === 'all' && recentSpecs.length > 0 && (
            <div className="mb-3 px-2">
              <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-[var(--i2-text-secondary)]">
                Recent
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentSpecs.map((lang) => (
                  <button
                    key={`rec_${lang.code}`}
                    type="button"
                    onClick={() => handleChoose(lang.code)}
                    className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                      selectedCode === lang.code
                        ? 'border-[var(--i2-text)] bg-[var(--i2-text)] text-[var(--i2-bg)]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)] hover:border-[var(--i2-text-secondary)]'
                    }`}
                  >
                    {lang.nameNative} · {lang.code.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="divide-y divide-[var(--i2-border)]/60">
            {filtered.map((lang) => {
              const isSelected = selectedCode === lang.code;
              const isFav = favorites.includes(lang.code);
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => handleChoose(lang.code)}
                  className={`flex w-full items-center justify-between px-3 py-2.5 text-left transition ${
                    isSelected ? 'bg-[var(--i2-surface-elevated)]' : 'hover:bg-[var(--i2-surface-elevated)]/50'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-medium text-[var(--i2-text)]">{lang.nameEn}</span>
                      <span
                        className="text-sm text-[var(--i2-text-secondary)]"
                        dir={lang.rtl ? 'rtl' : 'ltr'}
                      >
                        {lang.nameNative}
                      </span>
                      <span className="text-xs text-[var(--i2-text-secondary)]">{lang.nameZh}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--i2-text-secondary)]">
                      <span className="font-mono uppercase">{lang.code}</span>
                      <span>·</span>
                      <span>{getCapabilityNote(lang)}</span>
                      {lang.rtl && (
                        <>
                          <span>·</span>
                          <span>RTL</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => toggleFavorite(lang.code, e)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') toggleFavorite(lang.code, e as any);
                      }}
                      className="rounded p-1 text-[var(--i2-text-secondary)] hover:text-amber-500"
                      aria-label={isFav ? 'Remove favorite' : 'Add favorite'}
                    >
                      <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                    </span>
                    {isSelected && <Check className="h-4 w-4 text-[var(--i2-brand)]" />}
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="py-10 text-center text-sm text-[var(--i2-text-secondary)]">
                No languages matched “{query}”.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

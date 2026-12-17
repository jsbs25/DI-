import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, Star, X } from 'lucide-react';
import type { InterpreterLanguageSpec, ProviderAvailability } from '../../services/interpreter/types';
import type { Language } from '../../types/index.ts';

interface LanguageSelectorModalProps {
  open: boolean;
  title: string;
  lang: Language;
  pinkTheme?: boolean;
  languages: InterpreterLanguageSpec[];
  selectedCode: string;
  availability?: ProviderAvailability;
  onSelect: (code: string) => void;
  onClose: () => void;
}

const RECENT_KEY = 'one_interpreter_recent_langs_v1';
const FAV_KEY = 'one_interpreter_fav_langs_v1';

const POPULAR_CODES = ['zh', 'en', 'ar', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'pt', 'it', 'th'];

function readStringList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveStringList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 16)));
  } catch {}
}

export const LanguageSelectorModal: React.FC<LanguageSelectorModalProps> = ({
  open,
  title,
  lang,
  languages,
  selectedCode,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [recents, setRecents] = useState<string[]>(() => readStringList(RECENT_KEY));
  const [favorites, setFavorites] = useState<string[]>(() => readStringList(FAV_KEY));
  const inputRef = useRef<HTMLInputElement>(null);

  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const byCode = useMemo(() => {
    const m = new Map<string, InterpreterLanguageSpec>();
    for (const l of languages) m.set(l.code, l);
    return m;
  }, [languages]);

  const toggleFavorite = (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => {
      const next = prev.includes(code) ? prev.filter((c) => c !== code) : [code, ...prev];
      saveStringList(FAV_KEY, next);
      return next;
    });
  };

  const handlePick = (code: string) => {
    const nextRecents = [code, ...recents.filter((c) => c !== code)].slice(0, 8);
    setRecents(nextRecents);
    saveStringList(RECENT_KEY, nextRecents);
    onSelect(code);
    onClose();
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return languages;
    return languages.filter(
      (l) =>
        l.code.toLowerCase().includes(q) ||
        l.nameEn.toLowerCase().includes(q) ||
        l.nameZh.toLowerCase().includes(q) ||
        l.nameNative.toLowerCase().includes(q),
    );
  }, [languages, query]);

  const quickList = useMemo(() => {
    const seen = new Set<string>();
    const out: InterpreterLanguageSpec[] = [];
    for (const code of [...favorites, ...recents, ...POPULAR_CODES]) {
      if (seen.has(code)) continue;
      const spec = byCode.get(code);
      if (spec) {
        seen.add(code);
        out.push(spec);
      }
      if (out.length >= 10) break;
    }
    return out;
  }, [favorites, recents, byCode]);

  if (!open) return null;

  const displayName = (l: InterpreterLanguageSpec) => {
    if (l.code === 'zh') return isZh ? '中文（简体）' : 'Chinese (Simplified)';
    return isZh ? l.nameZh : l.nameEn;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[8vh] backdrop-blur-[2px]"
      onClick={onClose}
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[78vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Command Palette Search Header */}
        <div className="flex items-center gap-2.5 border-b border-[var(--i2-border)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--i2-text-tertiary)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isZh
                ? `${title} — 搜索语言名称或代码…`
                : isAr
                  ? `${title} — ابحث عن لغة…`
                  : `${title} — Search language or code…`
            }
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded-md p-1 text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--i2-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)] cursor-pointer"
          >
            ESC
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {/* Quick access row */}
          {!query.trim() && quickList.length > 0 && (
            <div className="mb-4">
              <div className="mb-2 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
                {isZh ? '常用语言' : isAr ? 'شائعة' : 'Quick Access'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickList.map((l) => {
                  const active = l.code === selectedCode;
                  return (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => handlePick(l.code)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                        active
                          ? 'border-[var(--ae-accent)] bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
                          : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)]'
                      }`}
                    >
                      <span>{displayName(l)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Full Language Directory */}
          <div>
            <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--i2-text-tertiary)]">
              <span>{isZh ? `全部语言 (${filtered.length})` : `All Languages (${filtered.length})`}</span>
            </div>
            {filtered.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--i2-text-tertiary)]">
                {isZh ? '未找到匹配的语言' : 'No matching languages'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {filtered.map((l) => {
                  const active = l.code === selectedCode;
                  const fav = favorites.includes(l.code);
                  return (
                    <div
                      key={l.code}
                      role="button"
                      tabIndex={0}
                      onClick={() => handlePick(l.code)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handlePick(l.code);
                        }
                      }}
                      className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition cursor-pointer ${
                        active
                          ? 'bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
                          : 'text-[var(--i2-text)] hover:bg-[var(--i2-surface)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                          <span className="truncate">{displayName(l)}</span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--ae-accent)]" />}
                        </div>
                        <div className="truncate text-[11px] text-[var(--i2-text-tertiary)]">
                          {l.nameNative} · <span className="font-mono uppercase">{l.code}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => toggleFavorite(l.code, e)}
                        className={`shrink-0 rounded p-1 transition cursor-pointer ${
                          fav
                            ? 'text-amber-500'
                            : 'text-[var(--i2-text-tertiary)] opacity-0 group-hover:opacity-100 hover:text-[var(--i2-text)]'
                        }`}
                        aria-label={isZh ? '收藏语言' : 'Favorite'}
                      >
                        <Star className={`h-3.5 w-3.5 ${fav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LanguageSelectorModal;

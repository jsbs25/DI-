import React, { useMemo, useState } from 'react';
import { Check, Globe, Search, Star, X } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import type { InterpreterLanguageSpec, ProviderAvailability } from '../../services/interpreter/types';

interface LanguageSelectorModalProps {
  open: boolean;
  lang?: Language;
  pinkTheme?: boolean;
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
  lang = 'zh',
  pinkTheme = false,
  title,
  languages,
  selectedCode,
  allowAuto = false,
  onSelect,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'live' | 'favorites'>('all');
  const [recents, setRecents] = useState<string[]>(() => readStoredList(RECENTS_KEY, ['zh', 'en', 'ar', 'ja', 'fr', 'es']));
  const [favorites, setFavorites] = useState<string[]>(() => readStoredList(FAVS_KEY, ['zh', 'en', 'ar']));

  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-seal, var(--i2-brand))';
  const accentSoft = pinkTheme ? 'var(--i2-pink-soft)' : 'var(--i2-brand-soft)';

  const toggleFavorite = (code: string, e: React.MouseEvent | React.KeyboardEvent) => {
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

  const liveCount = useMemo(
    () => languages.filter((item) => item.geminiLiveTranslateOutput || item.openaiRealtimeOutput).length,
    [languages],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return languages.filter((item) => {
      if (filterMode === 'live' && !item.geminiLiveTranslateOutput && !item.openaiRealtimeOutput) return false;
      if (filterMode === 'favorites' && !favorites.includes(item.code)) return false;
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.nameNative.toLowerCase().includes(q) ||
        item.nameZh.toLowerCase().includes(q) ||
        (item.regionHint || '').toLowerCase().includes(q)
      );
    });
  }, [languages, query, filterMode, favorites]);

  const recentSpecs = useMemo(
    () => recents.map((c) => languages.find((l) => l.code === c)).filter(Boolean) as InterpreterLanguageSpec[],
    [recents, languages],
  );

  if (!open) return null;

  const getPrimaryName = (item: InterpreterLanguageSpec) => {
    if (isZh) return item.nameZh || item.nameNative;
    if (isAr) return item.nameNative;
    return item.nameEn;
  };

  const getSecondaryName = (item: InterpreterLanguageSpec) => {
    if (isZh) return `${item.nameNative} · ${item.nameEn}`;
    if (isAr) return `${item.nameEn} · ${item.nameZh}`;
    return `${item.nameNative} · ${item.nameZh}`;
  };

  const getCapabilityNote = (item: InterpreterLanguageSpec) => {
    if (item.geminiLiveTranslateOutput || item.openaiRealtimeOutput) {
      return isZh ? '极速同声语音' : isAr ? 'ترجمة صوتية فورية' : 'Instant live speech';
    }
    return isZh ? '标准语音翻译' : isAr ? 'ترجمة صوتية قياسية' : 'Standard voice translation';
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="i2-glass-strong flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden text-[var(--i2-text)] shadow-2xl"
        style={{ borderRadius: '26px' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--i2-separator)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Globe className="h-4 w-4" style={{ color: accent }} />
            <h2 className="qh-serif text-base font-medium tracking-wide">{title}</h2>
            <span className="i2-text-caption1 tabular-nums text-[var(--i2-text-secondary)]">
              {isZh ? `共 ${languages.length} 种` : isAr ? `${languages.length} لغة` : `${languages.length} total`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] transition hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            aria-label={isZh ? '关闭语言选择' : isAr ? 'إغلاق' : 'Close language selector'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Filter */}
        <div className="border-b border-[var(--i2-separator)] px-5 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isZh
                  ? '搜索中文名、母语名称、英文或语言代码（如 zh、en、ar）…'
                  : isAr
                    ? 'ابحث بالاسم أو رمز اللغة (مثل ar، en، zh)…'
                    : 'Search language name, native script, or code (zh, en, ar)…'
              }
              autoFocus
              className="w-full rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-bg)]/80 py-2.5 pl-10 pr-3.5 text-sm text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--i2-brand)]"
            />
          </div>

          <div className="mt-3 flex items-center gap-5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`border-b-2 pb-1 font-medium transition cursor-pointer ${
                filterMode === 'all'
                  ? 'text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
              style={{ borderColor: filterMode === 'all' ? accent : 'transparent' }}
            >
              {isZh ? `全部语种 (${languages.length})` : isAr ? `الكل (${languages.length})` : `All (${languages.length})`}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('live')}
              className={`border-b-2 pb-1 font-medium transition cursor-pointer ${
                filterMode === 'live'
                  ? 'text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
              style={{ borderColor: filterMode === 'live' ? accent : 'transparent' }}
            >
              {isZh ? `极速语音 (${liveCount})` : isAr ? `صوت فوري (${liveCount})` : `Live Voice (${liveCount})`}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('favorites')}
              className={`border-b-2 pb-1 font-medium transition cursor-pointer ${
                filterMode === 'favorites'
                  ? 'text-[var(--i2-text)]'
                  : 'border-transparent text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
              style={{ borderColor: filterMode === 'favorites' ? accent : 'transparent' }}
            >
              {isZh ? `常用收藏 (${favorites.length})` : isAr ? `المفضلة (${favorites.length})` : `Favorites (${favorites.length})`}
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-3 py-2.5">
          {allowAuto && !query.trim() && filterMode === 'all' && (
            <button
              type="button"
              onClick={() => handleChoose('auto')}
              className="mb-2 flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
              style={selectedCode === 'auto' ? { background: accentSoft } : undefined}
            >
              <div>
                <div className="text-sm font-medium">
                  {isZh ? '自动识别语种' : isAr ? 'تعرّف تلقائي على اللغة' : 'Auto-detect language'}
                </div>
                <div className="text-xs text-[var(--i2-text-secondary)]">
                  {isZh
                    ? '智能识别发言语种并即时翻译'
                    : isAr
                      ? 'يكتشف لغة المتحدث تلقائياً'
                      : 'Automatically detects spoken language'}
                </div>
              </div>
              {selectedCode === 'auto' && <Check className="h-4 w-4" style={{ color: accent }} />}
            </button>
          )}

          {!query.trim() && filterMode === 'all' && recentSpecs.length > 0 && (
            <div className="mb-3 px-2 pt-1">
              <div className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[var(--i2-text-tertiary)]">
                {isZh ? '最近使用' : isAr ? 'المستخدمة مؤخراً' : 'Recent'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentSpecs.map((item) => {
                  const active = selectedCode === item.code;
                  return (
                    <button
                      key={`rec_${item.code}`}
                      type="button"
                      onClick={() => handleChoose(item.code)}
                      className="rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer"
                      style={
                        active
                          ? { borderColor: accent, background: accent, color: '#FFFFFF' }
                          : { borderColor: 'var(--i2-border)', background: 'var(--i2-bg)', color: 'var(--i2-text)' }
                      }
                    >
                      {isZh ? item.nameZh : item.nameNative}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="divide-y divide-[var(--i2-separator)]/70">
            {filtered.map((item) => {
              const isSelected = selectedCode === item.code;
              const isFav = favorites.includes(item.code);
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => handleChoose(item.code)}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                  style={isSelected ? { background: accentSoft } : undefined}
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium text-[var(--i2-text)]">{getPrimaryName(item)}</span>
                      <span className="text-xs text-[var(--i2-text-secondary)]" dir={item.rtl ? 'rtl' : 'ltr'}>
                        {getSecondaryName(item)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--i2-text-tertiary)]">
                      <span className="font-mono uppercase">{item.code}</span>
                      <span>·</span>
                      <span>{getCapabilityNote(item)}</span>
                      {item.rtl && (
                        <>
                          <span>·</span>
                          <span>{isZh ? '从右向左排版' : isAr ? 'من اليمين لليسار' : 'RTL'}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => toggleFavorite(item.code, e)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') toggleFavorite(item.code, e);
                      }}
                      className="rounded-lg p-1.5 text-[var(--i2-text-tertiary)] transition hover:text-amber-500"
                      aria-label={
                        isFav
                          ? isZh
                            ? '取消收藏'
                            : 'Remove favorite'
                          : isZh
                            ? '加入常用'
                            : 'Add favorite'
                      }
                    >
                      <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                    </span>
                    {isSelected && <Check className="h-4 w-4" style={{ color: accent }} />}
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="py-10 text-center text-sm text-[var(--i2-text-secondary)]">
                {isZh
                  ? `未找到与“${query}”匹配的语种`
                  : isAr
                    ? `لم يتم العثور على لغة مطابقة لـ «${query}»`
                    : `No languages matched “${query}”.`}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

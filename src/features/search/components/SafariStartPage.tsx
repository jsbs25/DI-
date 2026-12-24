import React, { useState } from 'react';
import { ArrowRight, Clock, Compass, Globe, Plus, Search, X } from 'lucide-react';
import {
  extractSiteMonogram,
  formatRelativeVisitTime,
  type FavoriteSite,
  type FavoriteTone,
  type RecentVisit,
} from '../services/browserStorage';

export interface SafariStartPageProps {
  uiLang: 'zh' | 'en' | 'ar';
  favorites: FavoriteSite[];
  recentVisits: RecentVisit[];
  loading: boolean;
  activeSessionDomain?: string | null;
  onResumeSession?: () => void;
  onNavigate: (raw: string) => void;
  onOpenAddFavorite: () => void;
  onRemoveFavorite: (id: string) => void;
  onRemoveRecent: (url: string) => void;
  onClearRecent: () => void;
}

const TONE_SURFACE: Record<FavoriteTone, string> = {
  blue: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  crimson: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
  indigo: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  stone: 'bg-stone-500/12 text-stone-700 dark:text-stone-300',
  zinc: 'bg-zinc-500/12 text-zinc-800 dark:text-zinc-200',
  slate: 'bg-slate-500/12 text-slate-700 dark:text-slate-300',
  amber: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  emerald: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
};

export function SafariStartPage({
  uiLang,
  favorites,
  recentVisits,
  loading,
  activeSessionDomain,
  onResumeSession,
  onNavigate,
  onOpenAddFavorite,
  onRemoveFavorite,
  onRemoveRecent,
  onClearRecent,
}: SafariStartPageProps) {
  const [heroQuery, setHeroQuery] = useState('');
  const [editingFavorites, setEditingFavorites] = useState(false);

  const zh = uiLang === 'zh';
  const ar = uiLang === 'ar';

  const handleHeroSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = heroQuery.trim();
    if (!trimmed || loading) return;
    onNavigate(trimmed);
  };

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col px-4 pt-8 pb-10 sm:px-8 sm:pt-14 sm:pb-16">
      {/* Quiet Brand Header + Iconic Frosted Hero Search Box */}
      <section aria-label={zh ? '浏览器搜索' : 'Browser search'} className="flex flex-col items-center text-center">
        <div className="mb-6 flex items-center gap-2.5 text-[var(--i2-text)]">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] shadow-xs">
            <Compass className="h-5 w-5 text-[var(--i2-text)]" strokeWidth={1.6} />
          </span>
          <span className="text-[22px] font-semibold tracking-[-0.02em] sm:text-[26px]">
            ONE
          </span>
        </div>

        <form
          role="search"
          onSubmit={handleHeroSubmit}
          className="group relative flex h-[54px] w-full max-w-[600px] items-center gap-3 rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] px-4 shadow-[0_2px_10px_rgba(0,0,0,0.03),0_12px_32px_rgba(0,0,0,0.05)] backdrop-blur-xl transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--i2-brand)] focus-within:shadow-[0_0_0_3px_var(--i2-brand-soft),0_12px_32px_rgba(0,0,0,0.06)] sm:h-[58px] sm:px-5"
        >
          <Search
            aria-hidden="true"
            className="h-[18px] w-[18px] shrink-0 text-[var(--i2-text-tertiary)] transition-colors group-focus-within:text-[var(--i2-text)]"
            strokeWidth={2}
          />
          <input
            type="text"
            inputMode="url"
            value={heroQuery}
            onChange={(event) => setHeroQuery(event.target.value)}
            placeholder={
              zh
                ? '搜索或输入网站名称'
                : ar
                  ? 'ابحث أو أدخل اسم موقع'
                  : 'Search or enter website name'
            }
            aria-label={zh ? '搜索或输入网站名称' : 'Search or enter website name'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)]"
          />
          {heroQuery && (
            <button
              type="button"
              onClick={() => setHeroQuery('')}
              aria-label={zh ? '清空输入' : 'Clear search'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--i2-text-tertiary)] transition-colors hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="submit"
            disabled={loading || !heroQuery.trim()}
            aria-label={zh ? '前往或搜索' : 'Search or open'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform,opacity] duration-150 active:scale-95 ${
              heroQuery.trim()
                ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] shadow-xs hover:opacity-90'
                : 'bg-[var(--i2-fill)] text-[var(--i2-text-tertiary)] opacity-60'
            } disabled:cursor-not-allowed`}
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {activeSessionDomain && onResumeSession && (
          <button
            type="button"
            onClick={onResumeSession}
            className="mt-4 inline-flex min-h-[36px] items-center gap-1.5 text-[13px] text-[var(--i2-text-secondary)] underline-offset-4 transition-colors hover:text-[var(--i2-text)] hover:underline"
          >
            <Globe className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
            <span>
              {zh
                ? `返回正在浏览的页面 · ${activeSessionDomain}`
                : ar
                  ? `العودة إلى الصفحة المفتوحة · ${activeSessionDomain}`
                  : `Return to open page · ${activeSessionDomain}`}
            </span>
          </button>
        )}
      </section>

      {/* Favorites Grid — macOS / iOS Safari Start Page Tile Grid */}
      <section aria-labelledby="safari-favorites-heading" className="mt-10 sm:mt-12">
        <div className="mb-4 flex items-center justify-between">
          <h2
            id="safari-favorites-heading"
            className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--i2-text)]"
          >
            {zh ? '常去网站' : ar ? 'المفضلة' : 'Favorites'}
          </h2>
          <div className="flex items-center gap-4 text-[13px]">
            {favorites.length > 0 && (
              <button
                type="button"
                onClick={() => setEditingFavorites((prev) => !prev)}
                className="min-h-[36px] px-1 text-[var(--i2-text-tertiary)] transition-colors hover:text-[var(--i2-text)]"
              >
                {editingFavorites
                  ? zh ? '完成' : ar ? 'تم' : 'Done'
                  : zh ? '编辑' : ar ? 'تعديل' : 'Edit'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAddFavorite}
              className="inline-flex min-h-[36px] items-center gap-1 px-1 font-medium text-[var(--i2-text-secondary)] transition-colors hover:text-[var(--i2-text)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{zh ? '添加' : ar ? 'إضافة' : 'Add'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-x-3 gap-y-5 sm:grid-cols-6 sm:gap-x-4 md:grid-cols-8">
          {favorites.map((site) => {
            const monogram = extractSiteMonogram(site.title, site.url);
            const toneClass = TONE_SURFACE[site.tone] || TONE_SURFACE.slate;
            return (
              <div key={site.id} className="group relative flex flex-col items-center">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    if (editingFavorites) return;
                    onNavigate(site.url);
                  }}
                  title={`${site.title} · ${site.url}`}
                  className="flex w-full flex-col items-center gap-2 rounded-xl p-1 text-center transition-transform duration-150 hover:-translate-y-0.5 active:scale-95 disabled:opacity-50"
                >
                  <span
                    className={`flex h-14 w-14 items-center justify-center rounded-[16px] border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)] shadow-[0_2px_8px_rgba(0,0,0,0.03)] backdrop-blur-md transition-[border-color,box-shadow] duration-150 group-hover:border-[var(--i2-border-strong)] group-hover:shadow-[0_6px_16px_rgba(0,0,0,0.06)]`}
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-[11px] text-[16px] font-semibold tracking-tight ${toneClass}`}
                    >
                      {monogram}
                    </span>
                  </span>
                  <span className="w-full truncate text-[12px] font-medium text-[var(--i2-text-secondary)] transition-colors group-hover:text-[var(--i2-text)]">
                    {site.title}
                  </span>
                </button>

                {editingFavorites && (
                  <button
                    type="button"
                    onClick={() => onRemoveFavorite(site.id)}
                    aria-label={zh ? `移除 ${site.title}` : `Remove ${site.title}`}
                    className="absolute top-0 end-1 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--i2-border-strong)] bg-[var(--i2-surface-elevated)] text-[var(--i2-text-secondary)] shadow-xs transition-colors hover:bg-rose-500 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenAddFavorite}
            className="group flex flex-col items-center gap-2 rounded-xl p-1 text-center transition-transform duration-150 hover:-translate-y-0.5 active:scale-95"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-[16px] border border-dashed border-[var(--i2-border-strong)] bg-transparent text-[var(--i2-text-tertiary)] transition-colors group-hover:border-[var(--i2-text-secondary)] group-hover:bg-[var(--i2-fill-secondary)] group-hover:text-[var(--i2-text)]">
              <Plus className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <span className="w-full truncate text-[12px] text-[var(--i2-text-tertiary)] group-hover:text-[var(--i2-text-secondary)]">
              {zh ? '添加网站' : ar ? 'إضافة' : 'Add Site'}
            </span>
          </button>
        </div>
      </section>

      {/* Recently Visited — Clean Single-Elevation Hairline List */}
      <section aria-labelledby="safari-recent-heading" className="mt-10 sm:mt-12">
        <div className="mb-3 flex items-center justify-between">
          <h2
            id="safari-recent-heading"
            className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--i2-text)]"
          >
            {zh ? '最近浏览' : ar ? 'الزيارات الأخيرة' : 'Recently Visited'}
          </h2>
          {recentVisits.length > 0 && (
            <button
              type="button"
              onClick={onClearRecent}
              className="min-h-[36px] px-1 text-[13px] text-[var(--i2-text-tertiary)] transition-colors hover:text-[var(--i2-text)]"
            >
              {zh ? '清空' : ar ? 'مسح الكل' : 'Clear'}
            </button>
          )}
        </div>

        {recentVisits.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)]/70 px-4 py-5 text-[13px] text-[var(--i2-text-tertiary)]">
            <Clock className="h-4 w-4 shrink-0 opacity-70" />
            <span>
              {zh
                ? '你访问过的网页会安静地记录在这里，仅保存在本机。'
                : ar
                  ? 'ستظهر المواقع التي تزورها هنا، وتُحفظ محلياً على هذا الجهاز فقط.'
                  : 'Pages you visit appear here and stay stored only on this device.'}
            </span>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/80 backdrop-blur-md">
            <ul className="divide-y divide-[var(--i2-border)]">
              {recentVisits.slice(0, 12).map((item) => (
                <li key={item.url} className="group flex items-center transition-colors hover:bg-[var(--i2-fill-secondary)]">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => onNavigate(item.url)}
                    className="flex min-h-[54px] min-w-0 flex-1 items-center gap-3.5 px-4 py-2.5 text-start disabled:opacity-50"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[12px] font-semibold text-[var(--i2-text-secondary)]">
                      {extractSiteMonogram(item.title, item.url)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium text-[var(--i2-text)]">
                        {item.title}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--i2-text-tertiary)]">
                        <span className="truncate">{item.hostname}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 tabular-nums">
                          {formatRelativeVisitTime(item.visitedAt, uiLang)}
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveRecent(item.url)}
                    aria-label={zh ? `删除 ${item.title}` : `Remove ${item.title}`}
                    className="me-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] opacity-70 transition-colors hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

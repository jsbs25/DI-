/**
 * ONE Digital Library — 伊斯兰典籍馆 (Islamic Classics & Open Archive Hall)
 * Connects AlQuran.cloud (114 Surahs trilingual + Tafsir), GitHub fawazahmed0/hadith-api
 * (Six Canonical Hadith Books + Muwatta + Nawawi 40 + Qudsi 40), HadeethEnc.com (ZH+AR+Commentary),
 * IslamHouse API v3 (ZH/AR/EN PDFs), and Internet Archive (164,000+ Islamic PDFs/EPUBs)
 * directly into ONE's native OneBookReader & PdfReader2.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Globe2,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import type { ExternalRecord } from '../ExternalBookSearch.tsx';
import { BookCover } from './BookCover.tsx';
import type { LibraryLocale } from './libraryTypes.ts';
import {
  ISLAMIC_OPEN_CLASSICS,
  fetchIslamHouseBooks,
  hydrateIslamicClassicBook,
  matchIslamicClassics,
  searchArchiveIslamicBooks,
  type IslamicHallCategory,
  type IslamicOpenClassic,
} from '../islamicOpenCatalog.ts';

export interface IslamicLibraryHallProps {
  locale: LibraryLocale;
  onOpenClassicBook: (book: Book) => Promise<void> | void;
  onOpenExternalRecord: (record: ExternalRecord) => Promise<void>;
  onInspectExternalRecord: (record: ExternalRecord) => void;
  openingExternalId: string | null;
}

const QUICK_SEARCH_PRESETS = [
  { label: '古兰经', q: '古兰经' },
  { label: '布哈里圣训', q: '布哈里' },
  { label: '脑威四十段', q: '脑威' },
  { label: '信仰学', q: '信仰' },
  { label: '教法与礼拜', q: '教法' },
  { label: 'تفسير', q: 'تفسير' },
  { label: 'صحيح', q: 'صحيح' },
  { label: 'Fiqh', q: 'fiqh' },
];

export const IslamicLibraryHall: React.FC<IslamicLibraryHallProps> = ({
  locale,
  onOpenClassicBook,
  onOpenExternalRecord,
  onInspectExternalRecord,
  openingExternalId,
}) => {
  const isEn = locale === 'en';
  const isAr = locale === 'ar';

  const [category, setCategory] = useState<IslamicHallCategory>('all');
  const [query, setQuery] = useState('');
  const [islamHouseLang, setIslamHouseLang] = useState<'zh' | 'ar' | 'en'>('zh');
  const [islamHouseBooks, setIslamHouseBooks] = useState<ExternalRecord[]>([]);
  const [loadingIslamHouse, setLoadingIslamHouse] = useState(false);
  const [archiveBooks, setArchiveBooks] = useState<ExternalRecord[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [hydratingId, setHydratingId] = useState<string | null>(null);
  const [hydratingMsg, setHydratingMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Instant 0ms matching across the 18 curated full-text open Islamic classics
  const matchedClassics = useMemo(() => {
    const base = matchIslamicClassics(query);
    if (category === 'all') return base;
    if (category === 'quran' || category === 'hadith' || category === 'encyclopedia') {
      return base.filter((c) => c.hallCategory === category);
    }
    return [];
  }, [category, query]);

  // Load IslamHouse ZH/AR/EN live shelf
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setLoadingIslamHouse(true);
    fetchIslamHouseBooks({
      lang: islamHouseLang,
      page: 1,
      limit: 30,
      query,
      signal: ctrl.signal,
    })
      .then((rows) => {
        if (!cancelled) setIslamHouseBooks(rows);
      })
      .finally(() => {
        if (!cancelled) setLoadingIslamHouse(false);
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [islamHouseLang, query]);

  // Load Internet Archive 164k+ Islamic texts when browsing archive or typing a query
  useEffect(() => {
    if (category !== 'archive' && !query.trim()) {
      setArchiveBooks([]);
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setLoadingArchive(true);
      searchArchiveIslamicBooks(query, 18, ctrl.signal)
        .then((rows) => {
          if (!cancelled) setArchiveBooks(rows);
        })
        .finally(() => {
          if (!cancelled) setLoadingArchive(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [category, query]);

  const handleReadClassic = useCallback(
    async (classic: IslamicOpenClassic) => {
      if (hydratingId) return;
      setHydratingId(classic.id);
      setHydratingMsg(isEn ? 'Loading full text…' : '正在同步完整典籍正文…');
      setErrorMsg(null);
      try {
        const book = await hydrateIslamicClassicBook(classic, (m) => setHydratingMsg(m));
        await onOpenClassicBook(book);
      } catch (err: any) {
        setErrorMsg(err?.message || (isEn ? 'Failed to load edition.' : '典籍同步失败，请稍后重试'));
      } finally {
        setHydratingId(null);
        setHydratingMsg('');
      }
    },
    [hydratingId, isEn, onOpenClassicBook],
  );

  const tabs: Array<{ id: IslamicHallCategory; label: string; count?: string }> = [
    { id: 'all', label: isEn ? 'All Editions' : isAr ? 'جميع الكتب' : '全部典籍' },
    { id: 'quran', label: isEn ? 'Quran & Tafsir' : isAr ? 'القرآن والتفسير' : '古兰经与经注', count: '3' },
    { id: 'hadith', label: isEn ? 'Six Hadith Books' : isAr ? 'كتب الحديث' : '圣训六大部', count: '9' },
    { id: 'encyclopedia', label: isEn ? 'ZH·AR Commentary' : isAr ? 'موسوعة الحديث' : '中阿圣训详解', count: '6' },
    { id: 'islamhouse', label: 'IslamHouse', count: islamHouseBooks.length ? String(islamHouseBooks.length) : undefined },
    { id: 'archive', label: isEn ? 'World Archive 160K+' : isAr ? 'أرشيف التراث' : '全球档案馆 16万+' },
  ];

  const showClassics = category === 'all' || category === 'quran' || category === 'hadith' || category === 'encyclopedia';
  const showIslamHouse = category === 'all' || category === 'islamhouse';
  const showArchive = category === 'archive' || (category === 'all' && query.trim().length > 0);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-8 pb-16">
      {/* Architectural Monograph Header */}
      <section className="border-b border-[var(--hairline-strong)] pb-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="atelier-mono text-[10.5px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
              ALQURAN · GITHUB HADITH-API · HADEETHENC · ISLAMHOUSE · ARCHIVE.ORG
            </div>
            <h2 className="mt-2 atelier-serif-zh text-[26px] sm:text-[32px] font-normal tracking-[0.03em] text-[var(--ink-primary)]">
              {isEn ? 'Islamic Classical & Open Library' : isAr ? 'المكتبة الإسلامية المفتوحة' : '伊斯兰典籍馆 · 全球开源直读'}
            </h2>
            <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-[var(--ink-stone)]">
              {isEn
                ? 'Directly linked to global open-access Islamic repositories and GitHub corpora. Search in Chinese, Arabic, or English and read full chapters immediately inside ONE Reader.'
                : '直连全球权威开源伊斯兰图书馆与 GitHub 圣训/经文数据仓库：支持中文、阿拉伯语、英语即时检索，点击任意典籍即刻在站内沉浸阅读并自动收入你的书架。'}
            </p>
          </div>
          <div className="flex items-center gap-2 atelier-mono text-[11px] text-[var(--ink-archive)]">
            <Globe2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
            <span>{ISLAMIC_OPEN_CLASSICS.length} 部全本直读 + 164,000+ 全球开放馆藏</span>
          </div>
        </div>

        {/* Sculpted Federated Search Input */}
        <div className="mt-5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <div className="one-quantum-beam relative flex-1 flex items-center rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3.5 h-11">
            <Search className="h-4 w-4 text-[var(--accent-brass)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isEn
                  ? 'Search Quran, Bukhari, Muslim, Tafsir, Fiqh, Arabic or Chinese titles…'
                  : '检索《古兰经》、布哈里、穆斯林、经注、教法、信仰、先知传、تفسير、صحيح…'
              }
              className="flex-1 bg-transparent px-3 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-archive)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="p-1 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Search Presets */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {QUICK_SEARCH_PRESETS.map((p) => (
            <button
              key={p.q}
              type="button"
              onClick={() => setQuery(p.q)}
              className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] transition-colors cursor-pointer ${
                query === p.q
                  ? 'border-[var(--accent-brass)] bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                  : 'border-[var(--hairline)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Category Filter Strip */}
        <div className="mt-5 flex items-center gap-5 overflow-x-auto no-scrollbar border-t border-[var(--hairline)] pt-3.5">
          {tabs.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`relative shrink-0 pb-1.5 text-[13px] transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--ink-primary)] font-medium'
                    : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count && (
                  <span className="ml-1.5 atelier-mono text-[10px] text-[var(--accent-brass)]">{tab.count}</span>
                )}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent-brass)]" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-[8px] border border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion-soft)] px-4 py-2.5 text-[12.5px] text-[var(--ink-primary)] flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-xs underline cursor-pointer">
            关闭
          </button>
        </div>
      )}

      {hydratingId && (
        <div className="rounded-[8px] border border-[var(--accent-brass)]/45 bg-[var(--bg-elevated)] px-4 py-3 text-[13px] text-[var(--ink-primary)] flex items-center gap-3">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brass)] shrink-0" />
          <span>{hydratingMsg || '正在加载完整章节…'}</span>
        </div>
      )}

      {/* 1. Curated Full-Text Open Islamic Classics (Instant Direct Read in OneBookReader) */}
      {showClassics && matchedClassics.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2.5">
            <h3 className="atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)]">
              {isEn ? 'Authoritative Full-Text Editions (Instant Reader)' : '权威全本原典 · 点击即刻站内直读'}
            </h3>
            <span className="atelier-mono text-[11px] text-[var(--accent-brass)]">
              {matchedClassics.length} EDITIONS
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {matchedClassics.map((classic) => {
              const busy = hydratingId === classic.id;
              return (
                <article
                  key={classic.id}
                  className="one-quantum-card group flex gap-4 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/90 p-4 hover:border-[var(--accent-brass)]/45 transition-all"
                >
                  <button
                    type="button"
                    disabled={Boolean(hydratingId)}
                    onClick={() => void handleReadClassic(classic)}
                    className="shrink-0 cursor-pointer focus:outline-none"
                  >
                    <BookCover
                      title={classic.language === 'ar' ? classic.titleAr : classic.title}
                      author={classic.author}
                      language={classic.language}
                      size="sm"
                      className="transition-transform duration-300 group-hover:-translate-y-0.5"
                    />
                  </button>
                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="atelier-mono text-[10px] tracking-[0.08em] text-[var(--accent-brass)]">
                          {classic.sourceBadge}
                        </span>
                        <span className="text-[10.5px] text-[var(--ink-archive)] truncate">
                          {classic.sourceLabel}
                        </span>
                      </div>
                      <h4 className="mt-1 atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] line-clamp-1 group-hover:text-[var(--accent-brass)] transition-colors">
                        {classic.title}
                      </h4>
                      <div dir="rtl" className="atelier-arabic text-[13px] text-[var(--ink-stone)] truncate">
                        {classic.titleAr}
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
                        {classic.description}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-[var(--hairline)]">
                      <span className="text-[11px] text-[var(--ink-archive)] truncate">{classic.author}</span>
                      <button
                        type="button"
                        disabled={Boolean(hydratingId)}
                        onClick={() => void handleReadClassic(classic)}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <BookOpen className="h-3 w-3" />
                        )}
                        <span>{busy ? '同步中…' : isEn ? 'Read Now' : '立即阅读'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. IslamHouse Live Multilingual Library (ZH / AR / EN Direct PDF/EPUB) */}
      {showIslamHouse && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-2.5">
            <div>
              <h3 className="atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)]">
                IslamHouse 全球伊斯兰电子书库（中·阿·英）
              </h3>
              <p className="text-[12px] text-[var(--ink-stone)]">
                官方公开书库实时拉取，点击即可直接导入你的书架并在阅读器内阅读
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] p-0.5">
              {(['zh', 'ar', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setIslamHouseLang(l)}
                  className={`rounded-[5px] px-2.5 py-1 text-[11.5px] transition-colors cursor-pointer ${
                    islamHouseLang === l
                      ? 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] font-medium'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {l === 'zh' ? '中文书库' : l === 'ar' ? 'العربية' : 'English'}
                </button>
              ))}
            </div>
          </div>

          {loadingIslamHouse ? (
            <div className="flex items-center gap-2 py-8 text-[13px] text-[var(--ink-stone)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brass)]" />
              <span>正在同步 IslamHouse 实时馆藏…</span>
            </div>
          ) : islamHouseBooks.length === 0 ? (
            <div className="py-6 text-[13px] text-[var(--ink-stone)]">
              当前关键词在该语种 IslamHouse 首页未命中，可切换语种或在下方「全球档案馆 16万+」检索。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {islamHouseBooks.slice(0, category === 'islamhouse' ? 30 : 9).map((rec) => {
                const opening = openingExternalId === rec.id;
                return (
                  <article
                    key={rec.id}
                    className="one-quantum-card group flex gap-3.5 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/85 p-3.5 hover:border-[var(--accent-brass)]/45 transition-all"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectExternalRecord(rec)}
                      className="shrink-0 cursor-pointer"
                    >
                      <BookCover title={rec.title} author={rec.author} language={rec.language} size="sm" />
                    </button>
                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="atelier-mono text-[10px] uppercase tracking-[0.08em] text-[var(--accent-brass)]">
                          ISLAMHOUSE · {(rec.format || 'PDF').toUpperCase()}
                        </div>
                        <h4
                          dir={rec.language === 'ar' ? 'rtl' : 'ltr'}
                          className="mt-1 atelier-serif-zh text-[14.5px] font-medium text-[var(--ink-primary)] line-clamp-2"
                        >
                          {rec.title}
                        </h4>
                        {rec.author && (
                          <div className="mt-0.5 text-[11.5px] text-[var(--ink-stone)] truncate">{rec.author}</div>
                        )}
                      </div>
                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={opening}
                          onClick={() => void onOpenExternalRecord(rec)}
                          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] px-2.5 py-1 text-[11.5px] text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition-colors cursor-pointer"
                        >
                          {opening ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowUpRight className="h-3 w-3" />}
                          <span>{opening ? '导入阅读中…' : '导入并阅读'}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 3. Internet Archive 164,000+ Open Islamic Texts */}
      {showArchive && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2.5">
            <h3 className="atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)]">
              Internet Archive 全球伊斯兰古籍与文献档案馆（164,000+）
            </h3>
            <span className="atelier-mono text-[10.5px] text-[var(--ink-archive)]">ARCHIVE.ORG · OPEN PDF</span>
          </div>

          {loadingArchive ? (
            <div className="flex items-center gap-2 py-8 text-[13px] text-[var(--ink-stone)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brass)]" />
              <span>正在检索全球开放档案馆…</span>
            </div>
          ) : archiveBooks.length === 0 ? (
            <div className="py-6 text-[13px] text-[var(--ink-stone)]">未检出匹配的开放 PDF 典籍，请尝试换用阿语或英语关键词。</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {archiveBooks.map((rec) => {
                const opening = openingExternalId === rec.id;
                return (
                  <article
                    key={rec.id}
                    className="one-quantum-card group flex gap-3.5 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/85 p-3.5 hover:border-[var(--accent-brass)]/45 transition-all"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectExternalRecord(rec)}
                      className="shrink-0 cursor-pointer"
                    >
                      <BookCover
                        src={rec.coverImage}
                        title={rec.title}
                        author={rec.author}
                        language={rec.language}
                        size="sm"
                      />
                    </button>
                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="atelier-mono text-[10px] uppercase tracking-[0.08em] text-[var(--ink-archive)]">
                          ARCHIVE.ORG · PDF {rec.year ? `· ${rec.year}` : ''}
                        </div>
                        <h4
                          dir={rec.language === 'ar' ? 'rtl' : 'ltr'}
                          className="mt-1 atelier-serif-zh text-[14.5px] font-medium text-[var(--ink-primary)] line-clamp-2"
                        >
                          {rec.title}
                        </h4>
                        <div className="mt-0.5 text-[11.5px] text-[var(--ink-stone)] truncate">{rec.author}</div>
                      </div>
                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={opening}
                          onClick={() => void onOpenExternalRecord(rec)}
                          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--accent-brass)]/45 bg-[var(--accent-brass-soft)] px-2.5 py-1 text-[11.5px] text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition-colors cursor-pointer"
                        >
                          {opening ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowUpRight className="h-3 w-3" />}
                          <span>{opening ? '载入中…' : '站内阅读'}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

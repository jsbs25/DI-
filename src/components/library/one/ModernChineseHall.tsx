/**
 * ONE Digital Library — 现代中文文学馆 (Modern & Contemporary Chinese Literature Hall)
 * Dedicated Noir Atelier hall for modern vernacular Chinese literature (ZERO ancient classical文言文):
 *  - 12 Public-Domain Modern Vernacular Full-Text Editions (萧红/朱自清/鲁迅/许地山/徐志摩/郁达夫)
 *    streamed in crisp Simplified Chinese directly into OneBookReader
 *  - 12 Contemporary Bestselling Chinese Books Hub (大冰《乖，摸摸头》系列、余华《活着》、李娟《我的阿勒泰》、
 *    史铁生《我与地坛》、汪曾祺《人间草木》、马伯庸《长安的荔枝》、刘慈欣《三体》等) with legal
 *    AI Study Guide, 1-click local EPUB/PDF import, and official WeRead/Douban reading links
 *  - Live Chinese Wikisource open full-text search
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  Loader2,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { Book } from '../../../types/index.ts';
import { BookCover } from './BookCover.tsx';
import type { LibraryLocale } from './libraryTypes.ts';
import {
  CONTEMPORARY_CHINESE_BOOKS,
  MODERN_CHINESE_OPEN_BOOKS,
  buildContemporaryStudyGuideBook,
  hydrateModernZhOpenBook,
  hydrateSingleWikisourceWork,
  matchContemporaryChineseBooks,
  matchModernZhOpenBooks,
  searchModernChineseWikisource,
  type ContemporaryChineseBook,
  type LiveWikisourceHit,
  type ModernZhCategory,
  type ModernZhOpenBook,
} from '../modernChineseCatalog.ts';

export interface ModernChineseHallProps {
  locale: LibraryLocale;
  onOpenModernBook: (book: Book) => Promise<void> | void;
  onOpenImportModal: () => void;
}

const MODERN_QUICK_TAGS = [
  { label: '大冰 · 乖，摸摸头', q: '大冰' },
  { label: '呼兰河传', q: '呼兰河传' },
  { label: '背影 · 荷塘月色', q: '背影' },
  { label: '欧游杂记', q: '欧游杂记' },
  { label: '朝花夕拾', q: '朝花夕拾' },
  { label: '活着 · 余华', q: '活着' },
  { label: '我的阿勒泰', q: '阿勒泰' },
  { label: '人间草木', q: '人间草木' },
];

export const ModernChineseHall: React.FC<ModernChineseHallProps> = ({
  locale,
  onOpenModernBook,
  onOpenImportModal,
}) => {
  const isEn = locale === 'en';
  const [category, setCategory] = useState<ModernZhCategory>('all');
  const [query, setQuery] = useState('');
  const [hydratingId, setHydratingId] = useState<string | null>(null);
  const [hydratingMsg, setHydratingMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [liveWikiHits, setLiveWikiHits] = useState<LiveWikisourceHit[]>([]);
  const [searchingWiki, setSearchingWiki] = useState(false);

  const matchedOpenBooks = useMemo(() => {
    const base = matchModernZhOpenBooks(query);
    if (category === 'all') return base;
    if (category === 'healing_essay' || category === 'modern_fiction') {
      return base.filter((b) => b.category === category);
    }
    return [];
  }, [category, query]);

  const matchedContemporary = useMemo(() => {
    if (category === 'healing_essay' || category === 'modern_fiction') return [];
    return matchContemporaryChineseBooks(query);
  }, [category, query]);

  // Live Wikisource search when user types a custom query
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setLiveWikiHits([]);
      setSearchingWiki(false);
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchingWiki(true);
      searchModernChineseWikisource(q, ctrl.signal)
        .then((rows) => {
          if (!cancelled) setLiveWikiHits(rows);
        })
        .finally(() => {
          if (!cancelled) setSearchingWiki(false);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  const handleReadOpenBook = useCallback(
    async (spec: ModernZhOpenBook) => {
      if (hydratingId) return;
      setHydratingId(spec.id);
      setHydratingMsg(`正在同步《${spec.title}》现代简体全本…`);
      setErrorMsg(null);
      try {
        const book = await hydrateModernZhOpenBook(spec, (m) => setHydratingMsg(m));
        await onOpenModernBook(book);
      } catch (err: any) {
        setErrorMsg(err?.message || '同步全文失败，请稍后重试');
      } finally {
        setHydratingId(null);
        setHydratingMsg('');
      }
    },
    [hydratingId, onOpenModernBook],
  );

  const handleReadLiveWiki = useCallback(
    async (hit: LiveWikisourceHit) => {
      const key = `ws_${hit.pageid}`;
      if (hydratingId) return;
      setHydratingId(key);
      setHydratingMsg(`正在拉取《${hit.simplifiedTitle}》全文并转为简体…`);
      setErrorMsg(null);
      try {
        const book = await hydrateSingleWikisourceWork(hit);
        await onOpenModernBook(book);
      } catch (err: any) {
        setErrorMsg(err?.message || '读取全文失败');
      } finally {
        setHydratingId(null);
        setHydratingMsg('');
      }
    },
    [hydratingId, onOpenModernBook],
  );

  const handleOpenContemporaryGuide = useCallback(
    async (item: ContemporaryChineseBook) => {
      const guideBook = buildContemporaryStudyGuideBook(item);
      await onOpenModernBook(guideBook);
    },
    [onOpenModernBook],
  );

  const tabs: Array<{ id: ModernZhCategory; label: string; count?: string }> = [
    { id: 'all', label: isEn ? 'All Modern Chinese' : '全部现代文学' },
    {
      id: 'healing_essay',
      label: isEn ? 'Healing Essays & Travel' : '治愈散文与行旅（全本直读）',
      count: String(MODERN_CHINESE_OPEN_BOOKS.filter((b) => b.category === 'healing_essay').length),
    },
    {
      id: 'modern_fiction',
      label: isEn ? 'Modern Fiction' : '现代成长小说（全本直读）',
      count: String(MODERN_CHINESE_OPEN_BOOKS.filter((b) => b.category === 'modern_fiction').length),
    },
    {
      id: 'contemporary',
      label: isEn ? 'Contemporary Bestsellers' : '当代热书精选（大冰/余华/李娟…）',
      count: String(CONTEMPORARY_CHINESE_BOOKS.length),
    },
  ];

  return (
    <div className="space-y-8 pb-16">
      {/* Editorial Monograph Header */}
      <section className="border-b border-[var(--hairline-strong)] pb-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="atelier-mono text-[10.5px] uppercase tracking-[0.2em] text-[var(--accent-brass)]">
              MODERN VERNACULAR CHINESE · ZERO CLASSICAL WENYAN
            </div>
            <h2 className="mt-2 atelier-serif-zh text-[26px] sm:text-[32px] font-normal tracking-[0.03em] text-[var(--ink-primary)]">
              {isEn ? 'Modern Chinese Literature Hall' : '现代中文文学馆 · 白话治愈与当代热书'}
            </h2>
            <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-[var(--ink-stone)]">
              拒绝晦涩古籍文言！精选 12 部现代白话治愈散文、行旅随笔与成长小说（自动简体精排、站内全本直读），并同步收录大冰《乖，摸摸头》系列、余华《活着》、李娟《我的阿勒泰》等当代热书的合法深度导读、官方正版入口与一键本地 EPUB 导入。
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenImportModal}
            className="inline-flex items-center gap-2 self-start lg:self-end rounded-[6px] border border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] px-3.5 py-2 text-[12px] font-medium text-[var(--accent-brass)] hover:bg-[var(--accent-brass)] hover:text-[var(--i2-on-brand)] transition-colors cursor-pointer shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>导入我的正版 EPUB / PDF</span>
          </button>
        </div>

        {/* Sculpted Search Bar */}
        <div className="mt-5">
          <div className="one-quantum-beam relative flex items-center rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3.5 h-11">
            <Search className="h-4 w-4 text-[var(--accent-brass)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索大冰、乖摸摸头、呼兰河传、背影、欧游杂记、活着、我的阿勒泰、人间草木…"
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
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {MODERN_QUICK_TAGS.map((tag) => (
              <button
                key={tag.q}
                type="button"
                onClick={() => setQuery(tag.q)}
                className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] transition-colors cursor-pointer ${
                  query === tag.q
                    ? 'border-[var(--accent-brass)] bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {tag.label}
              </button>
            ))}
          </div>
        </div>

        {/* Category Filter Tabs */}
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
                {active && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent-brass)]" />}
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
          <span>{hydratingMsg || '正在加载现代简体全文…'}</span>
        </div>
      )}

      {/* 1. Contemporary Bestsellers (大冰《乖，摸摸头》系列、余华、李娟、史铁生、汪曾祺等) */}
      {matchedContemporary.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--hairline)] pb-2.5">
            <div>
              <h3 className="atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)]">
                当代热书精选 · 大冰 / 余华 / 李娟 / 史铁生 / 汪曾祺
              </h3>
              <p className="text-[11.5px] text-[var(--ink-stone)]">
                尊重正版版权：提供站内 AI 深度导读本、微信读书/豆瓣正版直达，以及一键导入你的本地正版 EPUB/PDF
              </p>
            </div>
            <span className="atelier-mono text-[10.5px] text-[var(--accent-brass)]">
              {matchedContemporary.length} TITLES
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {matchedContemporary.map((item) => (
              <article
                key={item.id}
                className="one-quantum-card group flex flex-col justify-between rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/92 p-4 hover:border-[var(--accent-brass)]/45 transition-all"
              >
                <div className="flex gap-3.5">
                  <BookCover title={item.title} author={item.author} language="zh" size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="atelier-mono text-[10px] tracking-[0.06em] text-[var(--accent-brass)] truncate">
                      {item.genre} · {item.year}
                    </div>
                    <h4 className="mt-1 atelier-serif-zh text-[16px] font-medium text-[var(--ink-primary)] truncate group-hover:text-[var(--accent-brass)] transition-colors">
                      {item.title}
                    </h4>
                    <div className="text-[12px] text-[var(--ink-stone)]">{item.author}</div>
                    <p className="mt-1.5 text-[11.5px] italic text-[var(--ink-stone)]/90 line-clamp-2">
                      “{item.tagline}”
                    </p>
                  </div>
                </div>

                <p className="mt-3 text-[12px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
                  {item.description}
                </p>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--hairline)]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleOpenContemporaryGuide(item)}
                      className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--accent-brass)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] transition-colors cursor-pointer"
                    >
                      <BookOpen className="h-3 w-3" />
                      <span>站内导读本</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenImportModal}
                      className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] px-2 py-1 text-[11px] text-[var(--ink-stone)] hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                    >
                      <Upload className="h-3 w-3" />
                      <span>导入正版</span>
                    </button>
                  </div>
                  <a
                    href={item.wereadSearchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-archive)] hover:text-[var(--accent-brass)] transition-colors"
                  >
                    <span>微信读书</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* 2. 12 Open-Access Full-Text Modern Vernacular Chinese Works (Instant Simplified Chinese in OneBookReader!) */}
      {matchedOpenBooks.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2.5">
            <div>
              <h3 className="atelier-serif-zh text-[18px] font-medium text-[var(--ink-primary)]">
                现代白话文学全本 · 点击即刻站内直读（简体精排）
              </h3>
              <p className="text-[11.5px] text-[var(--ink-stone)]">
                纯现代白话治愈散文、行旅随笔与成长小说，零文言文，自动简体排版并收入你的书架
              </p>
            </div>
            <span className="atelier-mono text-[10.5px] text-[var(--accent-brass)]">
              {matchedOpenBooks.length} FULL-TEXT
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {matchedOpenBooks.map((spec) => {
              const busy = hydratingId === spec.id;
              return (
                <article
                  key={spec.id}
                  className="one-quantum-card group flex gap-4 rounded-[10px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/90 p-4 hover:border-[var(--accent-brass)]/45 transition-all"
                >
                  <button
                    type="button"
                    disabled={Boolean(hydratingId)}
                    onClick={() => void handleReadOpenBook(spec)}
                    className="shrink-0 cursor-pointer"
                  >
                    <BookCover
                      title={spec.title}
                      author={spec.author}
                      language="zh"
                      size="sm"
                      className="transition-transform duration-300 group-hover:-translate-y-0.5"
                    />
                  </button>
                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="atelier-mono text-[10px] tracking-[0.06em] text-[var(--accent-brass)] truncate">
                        {spec.badge} · {spec.year}
                      </div>
                      <h4 className="mt-1 atelier-serif-zh text-[15.5px] font-medium text-[var(--ink-primary)] line-clamp-1 group-hover:text-[var(--accent-brass)] transition-colors">
                        {spec.title}
                      </h4>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
                        {spec.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-[var(--hairline)]">
                      <span className="text-[11.5px] text-[var(--ink-archive)] truncate">{spec.author}</span>
                      <button
                        type="button"
                        disabled={Boolean(hydratingId)}
                        onClick={() => void handleReadOpenBook(spec)}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-brass)] px-3 py-1 text-[11.5px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--accent-brass-hover)] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <BookOpen className="h-3 w-3" />}
                        <span>{busy ? '同步中…' : '全本直读'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Live Chinese Wikisource Full-Text Search Results */}
      {query.trim().length >= 2 && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between border-b border-[var(--hairline)] pb-2">
            <h3 className="atelier-serif-zh text-[16px] font-medium text-[var(--ink-primary)]">
              全网开放中文文库实时检索
            </h3>
            {searchingWiki && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brass)]" />}
          </div>
          {liveWikiHits.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {liveWikiHits.slice(0, 8).map((hit) => {
                const busy = hydratingId === `ws_${hit.pageid}`;
                return (
                  <button
                    key={hit.pageid}
                    type="button"
                    disabled={Boolean(hydratingId)}
                    onClick={() => void handleReadLiveWiki(hit)}
                    className="one-quantum-card flex items-center justify-between gap-3 rounded-[8px] border border-[var(--hairline)] bg-[var(--bg-elevated)]/85 px-4 py-3 text-left hover:border-[var(--accent-brass)]/50 transition-all cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="atelier-serif-zh text-[14px] font-medium text-[var(--ink-primary)] truncate">
                        {hit.simplifiedTitle}
                      </div>
                      {hit.snippet && (
                        <div className="mt-0.5 text-[11.5px] text-[var(--ink-stone)] line-clamp-1">
                          {hit.snippet}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 atelier-mono text-[10.5px] text-[var(--accent-brass)]">
                      {busy ? '加载中…' : '直读 →'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

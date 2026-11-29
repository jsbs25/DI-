import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { Search, Home, MessageSquare, BookOpen, GraduationCap, Music2, Clapperboard, User, FileText, Sparkles, Loader2 } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../utils/aiProfile.ts';

/**
 * ONE 生态 §13 全局搜索：核心入口 + 真实内容搜索（/api/search/global，服务端已做权限过滤，
 * 001/002 对普通会员不可见）+ AI 对话（sessions 接口）。分类呈现、直达原文。
 */

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSearch: (q: string) => void;
  onOpenBook?: (bookId: string) => void;
  lang: Language;
  // 002 专属模块名（只改她看到的入口文字）
  wifeNames?: boolean;
};

const ITEMS = [
  { tab: 'globe', zh: 'EARTH ONE · 首页', en: 'EARTH ONE · Home', icon: Home },
  { tab: 'library', zh: '图书馆', en: 'Library', icon: BookOpen },
  { tab: 'arabic-learning', zh: '语言学习中心', en: 'Language Learning Center', icon: GraduationCap },
  { tab: 'chat', zh: '通讯中心', en: 'Communications Center', icon: MessageSquare },
  { tab: 'venus', zh: '音乐中心', en: 'Music Center', icon: Music2 },
  { tab: 'video', zh: '视频中心', en: 'Video Center', icon: Clapperboard },
];

interface GlobalResults {
  books: any[];
  users: any[];
  posts: any[];
  knowledge: any[];
  resources: any[];
}

interface SessionHit {
  id: string;
  label: string;
}

const groupHeadingClass =
  'mt-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-slate-500 dark:[&_[cmdk-group-heading]]:text-sky-300/70';
const itemClass =
  'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-slate-800 dark:text-sky-50 aria-selected:bg-sky-500/14 dark:aria-selected:bg-sky-400/18 transition-colors';
const iconWrapClass =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/12 dark:bg-sky-400/12 border border-sky-400/20 text-sky-600 dark:text-sky-300';

export const CommandPalette: React.FC<Props> = ({ open, onOpenChange, onSelectTab, onSearch, onOpenBook, lang, wifeNames = false }) => {
  const isZh = lang === 'zh';
  const [value, setValue] = useState('');
  const [results, setResults] = useState<GlobalResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [sessions, setSessions] = useState<SessionHit[]>([]);
  const debounceRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  // 打开时拉一次 AI 对话列表（客户端过滤）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/ai/sessions?profileKey=${encodeURIComponent(getAiProfileKey())}&channel=hub`, {
          headers: aiMemoryTokenHeaders(),
        });
        const d = await res.json().catch(() => null);
        if (!cancelled && d?.success && Array.isArray(d.sessions)) {
          setSessions(
            d.sessions.map((s: any) => ({
              id: String(s.id),
              label: String(s.title || s.activeTopic || s.rollingSummary || '').slice(0, 60) || (isZh ? '未命名对话' : 'Untitled'),
            })),
          );
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [open, isZh]);

  // 内容搜索（防抖 300ms，≥2 字）
  useEffect(() => {
    const q = value.trim();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (q.length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const seq = ++reqSeqRef.current;
    debounceRef.current = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search/global?q=${encodeURIComponent(q)}`);
        const d = await res.json().catch(() => null);
        if (reqSeqRef.current !== seq) return;
        if (d?.success && d.results) {
          setResults({
            books: Array.isArray(d.results.books) ? d.results.books : [],
            users: Array.isArray(d.results.users) ? d.results.users : [],
            posts: Array.isArray(d.results.posts) ? d.results.posts : [],
            knowledge: Array.isArray(d.results.knowledge) ? d.results.knowledge : [],
            resources: Array.isArray(d.results.resources) ? d.results.resources : [],
          });
        } else {
          setResults(null);
        }
      } catch {
        if (reqSeqRef.current === seq) setResults(null);
      } finally {
        if (reqSeqRef.current === seq) setSearching(false);
      }
    }, 300);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [value]);

  const q = value.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!q) return ITEMS;
    return ITEMS.filter((i) => `${i.zh} ${i.en} ${i.tab}`.toLowerCase().includes(q));
  }, [q]);
  const filteredSessions = useMemo(() => {
    if (!q) return sessions.slice(0, 3);
    return sessions.filter((s) => s.label.toLowerCase().includes(q)).slice(0, 5);
  }, [q, sessions]);

  if (!open) return null;

  const wifeZh: Record<string, string> = { library: '晓晓的书库', 'arabic-learning': '晓晓的语言中心', chat: '晓晓的电话厅', venus: '晓晓的音乐馆', video: '晓晓的影视馆' };
  const go = (tab: string) => {
    onSelectTab(tab);
    onOpenChange(false);
  };
  const hasResults = !!results && (results.books.length + results.users.length + results.posts.length + results.knowledge.length + results.resources.length > 0);

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 sm:px-6">
      <div className="i2-modal-backdrop i2-fade-in absolute inset-0 bg-[#030916]/58" onClick={() => onOpenChange(false)} />
      <Command className="i2-scale-in relative w-full max-w-[540px] overflow-hidden rounded-[26px] border border-sky-900/15 dark:border-sky-300/22 bg-[#f4f9ff]/84 dark:bg-[#081326]/82 shadow-[0_24px_70px_rgba(2,8,23,0.48)] backdrop-blur-2xl" shouldFilter={false}>
        <div className="flex items-center gap-3 border-b border-sky-900/12 dark:border-sky-300/14 px-4 py-3.5">
          <span className="dark:hidden shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="light" />
          </span>
          <span className="hidden dark:inline-flex shrink-0">
            <ParadiseBrandEmblem variant="medallion" size={26} surface="dark" />
          </span>
          {searching ? (
            <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0 animate-spin" />
          ) : (
            <Search className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
          )}
          <Command.Input
            autoFocus
            value={value}
            onValueChange={setValue}
            placeholder={isZh ? '搜索书、对话、知识、联系人…' : 'Search books, chats, knowledge, people…'}
            className="flex-1 bg-transparent text-[14px] text-slate-900 dark:text-sky-50 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center rounded-md border border-sky-900/15 dark:border-sky-300/20 bg-white/60 dark:bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">ESC</kbd>
        </div>
        <Command.List className="max-h-[56vh] overflow-y-auto p-2.5">
          <Command.Empty className="px-3 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {searching ? (isZh ? '正在搜索…' : 'Searching…') : isZh ? '无匹配结果' : 'No results'}
          </Command.Empty>

          {filteredSessions.length > 0 && (
            <Command.Group heading={isZh ? 'AI 对话' : 'AI Chats'} className={groupHeadingClass}>
              {filteredSessions.map((s) => (
                <Command.Item
                  key={s.id}
                  value={`session-${s.id}`}
                  onSelect={() => {
                    window.dispatchEvent(new CustomEvent('one-open-ai-chat'));
                    onOpenChange(false);
                  }}
                  className={itemClass}
                >
                  <span className={iconWrapClass}><Sparkles className="w-4 h-4" /></span>
                  <span className="truncate">{s.label}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {results && results.books.length > 0 && (
            <Command.Group heading={isZh ? '书籍' : 'Books'} className={groupHeadingClass}>
              {results.books.map((b: any) => (
                <Command.Item
                  key={String(b.id)}
                  value={`book-${b.id}`}
                  onSelect={() => {
                    if (onOpenBook) onOpenBook(String(b.id));
                    else go('library');
                    onOpenChange(false);
                  }}
                  className={itemClass}
                >
                  <span className={iconWrapClass}><BookOpen className="w-4 h-4" /></span>
                  <span className="min-w-0">
                    <span className="block truncate">{String(b.title || '')}</span>
                    {b.author ? <span className="block truncate text-[11px] opacity-60">{String(b.author)}</span> : null}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {results && results.users.length > 0 && (
            <Command.Group heading={isZh ? '联系人' : 'People'} className={groupHeadingClass}>
              {results.users.map((u: any) => (
                <Command.Item key={String(u.id)} value={`user-${u.id}`} onSelect={() => go('chat')} className={itemClass}>
                  <span className={iconWrapClass}><User className="w-4 h-4" /></span>
                  <span className="truncate">{String(u.displayName || u.username || '')}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {results && results.knowledge.length > 0 && (
            <Command.Group heading={isZh ? '知识' : 'Knowledge'} className={groupHeadingClass}>
              {results.knowledge.map((k: any, i: number) => (
                <Command.Item key={`k-${i}`} value={`knowledge-${i}`} onSelect={() => go('library')} className={itemClass}>
                  <span className={iconWrapClass}><FileText className="w-4 h-4" /></span>
                  <span className="truncate">{String(k.title || k.name || k.text || '').slice(0, 60)}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {results && results.posts.length > 0 && (
            <Command.Group heading={isZh ? '动态' : 'Posts'} className={groupHeadingClass}>
              {results.posts.map((p: any) => (
                <Command.Item key={String(p.id)} value={`post-${p.id}`} onSelect={() => go('chat')} className={itemClass}>
                  <span className={iconWrapClass}><MessageSquare className="w-4 h-4" /></span>
                  <span className="truncate">{String(p.content || '').slice(0, 60)}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {results && results.resources.length > 0 && (
            <Command.Group heading={isZh ? '资源' : 'Resources'} className={groupHeadingClass}>
              {results.resources.map((r: any, i: number) => (
                <Command.Item key={`r-${i}`} value={`resource-${i}`} onSelect={() => go('library')} className={itemClass}>
                  <span className={iconWrapClass}><FileText className="w-4 h-4" /></span>
                  <span className="truncate">{String(r.title || r.name || '').slice(0, 60)}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {filteredItems.length > 0 && (
            <Command.Group heading={isZh ? '核心入口' : 'Core Portals'} className={groupHeadingClass}>
              {filteredItems.map((item) => {
                const Icon = item.icon;
                const label = isZh ? (wifeNames && wifeZh[item.tab] ? wifeZh[item.tab] : item.zh) : item.en;
                return (
                  <Command.Item key={item.tab} value={`${label} ${item.tab}`} onSelect={() => go(item.tab)} className={itemClass}>
                    <span className={iconWrapClass}><Icon className="w-4 h-4" /></span>
                    <span className="truncate">{label}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>
          )}

          {q.length >= 2 && !searching && !hasResults && (
            <div className="px-3 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {isZh ? '没搜到，试试让 ONE AI 帮你找' : 'Nothing found — ask ONE AI'}
              <button
                type="button"
                onClick={() => {
                  onSearch(value.trim());
                  window.dispatchEvent(new CustomEvent('one-open-ai-chat', { detail: { prompt: value.trim() } }));
                  onOpenChange(false);
                }}
                className="mt-2 block mx-auto rounded-full border px-3 py-1.5 text-[12px] cursor-pointer"
              >
                {isZh ? '问 ONE AI' : 'Ask ONE AI'}
              </button>
            </div>
          )}
        </Command.List>
      </Command>
    </div>
  );
};

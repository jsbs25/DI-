import React, { useEffect, useState } from 'react';
import { BookOpen, Bot, ChevronRight, MessageCircle } from 'lucide-react';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../utils/aiProfile.ts';
import { getRuntimeHealth, listRuntimeTasks, pickArray } from '../ai/agentWorkspaceApi.ts';

/**
 * ONE NEXT §5C 个人活动扩展：继续阅读（书架真实进度）+ 最近 AI 对话 + 后台任务。
 * 全部真实接口数据；无数据时整块不渲染，不放装饰卡。
 */

interface ContinueItem {
  bookId: string;
  title: string;
  lastReadPage: number;
  updatedAt: number;
}

interface SessionItem {
  id: string;
  label: string;
  updatedAt: number;
}

interface Props {
  isZh: boolean;
  pinkTheme?: boolean;
  onOpenBook?: (bookId: string) => void;
  onSelectTab: (tab: string) => void;
}

export const HomeActivityFeed: React.FC<Props> = ({ isZh, pinkTheme, onOpenBook, onSelectTab }) => {
  const [continueItems, setContinueItems] = useState<ContinueItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activeTaskCount, setActiveTaskCount] = useState(0);
  const [latestTaskTitle, setLatestTaskTitle] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/library/shelf');
        const d = await res.json().catch(() => null);
        if (!cancelled && d?.success && Array.isArray(d.items)) {
          const items = d.items
            .filter((it: any) => Number(it.lastReadPage || 0) > 0 && it.book)
            .sort((a: any, b: any) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
            .slice(0, 2)
            .map((it: any) => ({
              bookId: String(it.bookId),
              title: String(it.book.title || ''),
              lastReadPage: Number(it.lastReadPage || 0),
              updatedAt: Number(it.updatedAt || 0),
            }));
          setContinueItems(items);
        }
      } catch {}
      try {
        const res = await fetch(`/api/ai/sessions?profileKey=${encodeURIComponent(getAiProfileKey())}&channel=hub`, {
          headers: aiMemoryTokenHeaders(),
        });
        const d = await res.json().catch(() => null);
        if (!cancelled && d?.success && Array.isArray(d.sessions)) {
          setSessions(
            d.sessions.slice(0, 2).map((s: any) => ({
              id: String(s.id),
              label: String(s.title || s.activeTopic || s.rollingSummary || '').slice(0, 40) || (isZh ? '未命名对话' : 'Untitled'),
              updatedAt: Number(s.updatedAt || 0),
            })),
          );
        }
      } catch {}
      try {
        const health = await getRuntimeHealth();
        if (!cancelled && health?.ok) {
          const t = await listRuntimeTasks();
          if (!cancelled && t?.ok) {
            const tasks = pickArray(t.data, ['tasks', 'items']);
            const active = tasks.filter((x: any) => ['queued', 'running', 'waiting_confirm', 'paused'].includes(String(x.status)));
            setActiveTaskCount(active.length);
            if (active[0]) setLatestTaskTitle(String(active[0].title || active[0].prompt || '').slice(0, 40));
          }
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [isZh]);

  if (continueItems.length === 0 && sessions.length === 0 && activeTaskCount === 0) return null;

  const accent = pinkTheme ? 'var(--i2-pink-strong)' : 'var(--i2-brand)';
  const accentSoft = pinkTheme ? 'var(--i2-pink-soft)' : 'var(--i2-brand-soft)';
  const secondary = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)';
  const tertiary = 'var(--i2-text-tertiary)';
  const surfaceStyle = pinkTheme ? { background: 'var(--i2-pink-surface)', borderColor: 'var(--i2-pink-border)' } : undefined;

  const rows: Array<{ key: string; icon: React.ReactNode; title: string; sub: string; action: () => void }> = [
    ...continueItems.map((c) => ({
      key: `book-${c.bookId}`,
      icon: <BookOpen className="h-4 w-4" aria-hidden="true" />,
      title: c.title,
      sub: isZh ? `继续阅读 · 第 ${c.lastReadPage} 页` : `Continue · page ${c.lastReadPage}`,
      action: () => (onOpenBook ? onOpenBook(c.bookId) : onSelectTab('library')),
    })),
    ...sessions.map((s) => ({
      key: `session-${s.id}`,
      icon: <MessageCircle className="h-4 w-4" aria-hidden="true" />,
      title: s.label,
      sub: isZh ? '最近 AI 对话' : 'Recent AI chat',
      action: () => window.dispatchEvent(new CustomEvent('one-open-ai-chat')),
    })),
    ...(activeTaskCount > 0
      ? [
          {
            key: 'tasks',
            icon: <Bot className="h-4 w-4" aria-hidden="true" />,
            title: latestTaskTitle || (isZh ? '后台任务' : 'Background tasks'),
            sub: isZh ? `${activeTaskCount} 个任务进行中` : `${activeTaskCount} task(s) running`,
            action: () => window.dispatchEvent(new CustomEvent('one-open-ai-chat')),
          },
        ]
      : []),
  ];

  return (
    <section className="i2-fade-in mt-7" aria-label={isZh ? '继续你的事' : 'Continue'}>
      <h2 className="i2-text-title3 mb-3">{isZh ? '继续你的事' : 'Continue'}</h2>
      <div className="i2-card-grouped overflow-hidden" style={surfaceStyle}>
        {rows.map((r, i) => (
          <button
            key={r.key}
            type="button"
            onClick={r.action}
            className="flex w-full items-center gap-3 px-4 py-3 text-left cursor-pointer"
            style={i > 0 ? { borderTop: '1px solid var(--i2-separator)' } : undefined}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: accentSoft, color: accent }}>
              {r.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="i2-text-body block truncate">{r.title}</span>
              <span className="i2-text-footnote block truncate" style={{ color: secondary }}>{r.sub}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0" style={{ color: tertiary }} aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
};

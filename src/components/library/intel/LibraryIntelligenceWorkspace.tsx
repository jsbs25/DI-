import React, { useState } from 'react';
import { BookOpen, GraduationCap, Loader2, Microscope, Network, RefreshCw, Search } from 'lucide-react';
import { LibraryIntelHome } from './LibraryIntelHome.tsx';
import { LibraryFullTextSearch } from './LibraryFullTextSearch.tsx';
import { KnowledgePanel } from './KnowledgePanel.tsx';
import { ResearchRoom } from './ResearchRoom.tsx';
import { StudyPanel } from './StudyPanel.tsx';

type WorkspaceView = 'home' | 'search' | 'research' | 'knowledge' | 'study';

export interface LibraryIntelligenceWorkspaceProps {
  theme?: 'light' | 'dark';
  onOpenDoc?: (docId: string, locator?: Record<string, unknown>) => void;
  onSyncExistingShelf?: () => Promise<{ indexed: number; skipped: number; failed: number }>;
}

const VIEWS: Array<{ id: WorkspaceView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: '智能书库', icon: BookOpen },
  { id: 'search', label: '全文检索', icon: Search },
  { id: 'research', label: '研究室', icon: Microscope },
  { id: 'knowledge', label: '知识图谱', icon: Network },
  { id: 'study', label: '学习复习', icon: GraduationCap },
];

/**
 * Adds the existing Library Intelligence surfaces to the main ONE Library.
 * It deliberately reuses the current Intel components and authenticated API;
 * the legacy bookshelf, PDF/EPUB engines and their records remain untouched.
 */
export const LibraryIntelligenceWorkspace: React.FC<LibraryIntelligenceWorkspaceProps> = ({
  theme = 'light',
  onOpenDoc,
  onSyncExistingShelf,
}) => {
  const [view, setView] = useState<WorkspaceView>('home');
  const [homeRevision, setHomeRevision] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const surface = theme === 'dark'
    ? 'bg-[#14110C] text-[#F5F3EE]'
    : 'bg-[var(--i2-bg)] text-[var(--i2-text)]';

  return (
    <section className={`min-h-full ${surface}`} aria-label="ONE Library Intelligence">
      <div className="mx-auto w-full max-w-6xl px-3 pb-12 pt-4 sm:px-5 sm:pt-6">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--i2-text-tertiary)]">
              ONE / LIBRARY INTELLIGENCE
            </p>
            <h1 className="mt-1 text-[23px] font-semibold tracking-tight sm:text-[26px]">
              图书智能引擎
            </h1>
            <p className="mt-1 text-[12.5px] text-[var(--i2-text-secondary)]">
              从阅读、原文证据到知识整理、间隔复习与专题研究。
            </p>
          </div>
          {onSyncExistingShelf && (
            <button
              type="button"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true);
                setSyncMessage(null);
                try {
                  const result = await onSyncExistingShelf();
                  setSyncMessage(`索引完成：${result.indexed} 本已建立或已有索引，暂无正文跳过 ${result.skipped} 本，失败 ${result.failed} 本。原书和书架均未改动。`);
                  setHomeRevision((value) => value + 1);
                } catch (err) {
                  setSyncMessage(err instanceof Error ? err.message : '书架索引失败。');
                } finally {
                  setSyncing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2 text-[12px] font-medium text-[var(--i2-text-secondary)] transition hover:bg-[var(--i2-fill)] disabled:opacity-50"
            >
              {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {syncing ? '正在建立索引…' : '索引我的书架'}
            </button>
          )}
        </header>
        {syncMessage && (
          <p className="mb-4 rounded-xl border border-[var(--i2-border)] px-3 py-2 text-[12px] text-[var(--i2-text-secondary)]" role="status">
            {syncMessage}
          </p>
        )}

        <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-[var(--i2-border)] pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="图书智能工具">
          {VIEWS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setView(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] transition-colors ${
                  active
                    ? 'bg-[var(--i2-text)] text-[var(--i2-bg)] font-medium'
                    : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0">
          {view === 'home' && (
            <LibraryIntelHome
              key={homeRevision}
              theme={theme}
              onOpenDoc={onOpenDoc}
              onOpenResearch={() => setView('research')}
              onOpenKnowledge={() => setView('knowledge')}
              onOpenStudy={() => setView('study')}
            />
          )}
          {view === 'search' && (
            <LibraryFullTextSearch
              theme={theme}
              onOpenDoc={onOpenDoc}
            />
          )}
          {view === 'research' && (
            <ResearchRoom
              theme={theme}
              onClose={() => setView('home')}
              onOpenDoc={onOpenDoc}
            />
          )}
          {view === 'knowledge' && (
            <KnowledgePanel
              theme={theme}
              onClose={() => setView('home')}
              onOpenDoc={onOpenDoc}
            />
          )}
          {view === 'study' && (
            <StudyPanel
              theme={theme}
              onClose={() => setView('home')}
              onOpenDoc={(docId) => onOpenDoc?.(docId)}
            />
          )}
        </div>
      </div>
    </section>
  );
};

export default LibraryIntelligenceWorkspace;

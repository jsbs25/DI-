import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Bot, History, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../utils/aiProfile.ts';
import { listRuntimeNotifications, listRuntimeTasks, markNotificationRead, pickArray } from './agentWorkspaceApi.ts';

/**
 * ONE NEXT §6.1 AI 主页面板：最近对话 / 后台任务 / 通知 / 上下文建议。
 * 全部真实后端数据（/api/ai/sessions、/api/agent-runtime/*），无数据时如实空状态。
 */

interface SessionItem {
  id: string;
  title: string;
  activeTopic: string;
  rollingSummary: string;
  turnCount: number;
  updatedAt: number;
}

interface MemoryLike {
  category: string;
  summary: string;
  importance: number;
}

interface Props {
  isZh: boolean;
  currentSessionId: string;
  memories: MemoryLike[];
  runtimeEnabled: boolean;
  onSwitchSession: (sessionId: string) => void;
  onNewChat: () => void;
  onOpenWorkspace: () => void;
  onSendPrompt: (text: string) => void;
  onClose: () => void;
}

function relativeTime(ts: number, isZh: boolean): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return isZh ? '刚刚' : 'just now';
  if (min < 60) return isZh ? `${min} 分钟前` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return isZh ? `${hr} 小时前` : `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return isZh ? `${day} 天前` : `${day}d ago`;
  return new Date(ts).toLocaleDateString();
}

const TASK_STATUS_LABEL: Record<string, { zh: string; en: string }> = {
  queued: { zh: '排队中', en: 'Queued' },
  running: { zh: '进行中', en: 'Running' },
  paused: { zh: '已暂停', en: 'Paused' },
  waiting_confirm: { zh: '等你确认', en: 'Waiting' },
  succeeded: { zh: '已完成', en: 'Done' },
  failed: { zh: '失败', en: 'Failed' },
  cancelled: { zh: '已取消', en: 'Cancelled' },
};

export const AiHomePanel: React.FC<Props> = ({
  isZh,
  currentSessionId,
  memories,
  runtimeEnabled,
  onSwitchSession,
  onNewChat,
  onOpenWorkspace,
  onSendPrompt,
  onClose,
}) => {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [tasks, setTasks] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const res = await fetch(`/api/ai/sessions?profileKey=${encodeURIComponent(getAiProfileKey())}&channel=hub`, {
        headers: aiMemoryTokenHeaders(),
      });
      const d = await res.json().catch(() => null);
      if (d?.success && Array.isArray(d.sessions)) {
        setSessions(
          d.sessions.map((s: any) => ({
            id: String(s.id),
            title: String(s.title || ''),
            activeTopic: String(s.activeTopic || ''),
            rollingSummary: String(s.rollingSummary || ''),
            turnCount: Number(s.turnCount || 0),
            updatedAt: Number(s.updatedAt || 0),
          })),
        );
      }
    } catch {
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadRuntime = useCallback(async () => {
    if (!runtimeEnabled) return;
    try {
      const [t, n] = await Promise.all([listRuntimeTasks(), listRuntimeNotifications()]);
      if (t?.ok) setTasks(pickArray(t.data, ['tasks', 'items']));
      if (n?.ok) setNotifications(pickArray(n.data, ['notifications', 'items']));
    } catch {}
  }, [runtimeEnabled]);

  useEffect(() => {
    void loadSessions();
    void loadRuntime();
  }, [loadSessions, loadRuntime]);

  const deleteSession = async (id: string) => {
    try {
      await fetch(`/api/ai/sessions/${encodeURIComponent(id)}?profileKey=${encodeURIComponent(getAiProfileKey())}`, {
        method: 'DELETE',
        headers: aiMemoryTokenHeaders(),
      });
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch {}
  };

  const activeTasks = tasks.filter((t) => ['queued', 'running', 'waiting_confirm', 'paused'].includes(String(t.status)));
  const unreadNotifications = notifications.filter((n) => !n.read_at && !n.readAt && n.read !== true);

  const suggestions = useMemo(() => {
    const out: string[] = [];
    const latest = sessions[0];
    const topic = latest?.activeTopic?.trim() || latest?.title?.trim();
    if (topic) out.push(isZh ? `继续聊聊「${topic.slice(0, 24)}」` : `Continue: ${topic.slice(0, 32)}`);
    const goals = memories
      .filter((m) => (m.category === 'goal' || m.category === 'project') && m.summary?.trim())
      .sort((a, b) => b.importance - a.importance)
      .slice(0, 2);
    for (const g of goals) out.push(isZh ? `帮我推进：${g.summary.slice(0, 28)}` : `Help me with: ${g.summary.slice(0, 36)}`);
    out.push(isZh ? '帮我查一下约旦今天的新闻' : 'Check today’s news in Jordan');
    out.push(isZh ? '教我一句阿拉伯语日常用语' : 'Teach me an everyday Arabic phrase');
    out.push(isZh ? '总结一下我最近在学的东西' : 'Summarize what I have been learning');
    return [...new Set(out)].slice(0, 5);
  }, [sessions, memories, isZh]);

  const sectionTitle = 'text-[11px] font-medium tracking-[0.08em] uppercase';
  const hairline = { borderColor: 'var(--i2-separator, var(--i2-border))' } as React.CSSProperties;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={isZh ? '对话与任务' : 'Conversations and tasks'}>
      <button type="button" aria-label={isZh ? '关闭' : 'Close'} className="absolute inset-0 bg-black/25 backdrop-blur-[2px]" onClick={onClose} />
      <div
        className="relative flex max-h-[86dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-[26px] border sm:rounded-[26px]"
        style={{
          background: 'var(--i2-glass-bg-strong, var(--i2-surface))',
          borderColor: 'var(--i2-glass-border, var(--i2-border))',
          backdropFilter: 'blur(28px) saturate(185%)',
          WebkitBackdropFilter: 'blur(28px) saturate(185%)',
          boxShadow: 'inset 0 1px 0 var(--i2-glass-highlight, rgba(255,255,255,0.6)), 0 24px 60px rgba(0,0,0,0.18)',
          color: 'var(--i2-text)',
        }}
      >
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-[17px] font-semibold">{isZh ? '对话与任务' : 'Conversations & Tasks'}</h2>
          <button type="button" onClick={onClose} aria-label={isZh ? '关闭' : 'Close'} className="rounded-full p-1.5 cursor-pointer" style={{ color: 'var(--i2-text-tertiary)' }}>
            <X className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {/* 建议动作 */}
          <section aria-label={isZh ? '建议' : 'Suggestions'}>
            <p className={sectionTitle} style={{ color: 'var(--i2-text-tertiary)' }}>{isZh ? '建议' : 'Suggestions'}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSendPrompt(s)}
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] cursor-pointer"
                  style={{ ...hairline, background: 'var(--i2-glass-bg, var(--i2-surface))' }}
                >
                  <Sparkles className="h-3 w-3 shrink-0" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />
                  {s}
                </button>
              ))}
            </div>
          </section>

          {/* 后台任务与通知 */}
          {runtimeEnabled && (
            <section className="mt-6" aria-label={isZh ? '后台任务' : 'Background tasks'}>
              <div className="flex items-center justify-between">
                <p className={sectionTitle} style={{ color: 'var(--i2-text-tertiary)' }}>{isZh ? '后台任务' : 'Background Tasks'}</p>
                <button type="button" onClick={onOpenWorkspace} className="inline-flex items-center gap-1 text-[12px] cursor-pointer" style={{ color: 'var(--i2-brand)' }}>
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  {isZh ? '打开工作台' : 'Workspace'}
                </button>
              </div>
              {activeTasks.length === 0 && unreadNotifications.length === 0 ? (
                <p className="mt-2 text-[13px]" style={{ color: 'var(--i2-text-secondary)' }}>
                  {isZh ? '没有进行中的任务，也没有新通知。' : 'No active tasks or new notifications.'}
                </p>
              ) : (
                <div className="mt-2 space-y-1">
                  {activeTasks.slice(0, 3).map((t) => {
                    const st = TASK_STATUS_LABEL[String(t.status)] || { zh: String(t.status), en: String(t.status) };
                    return (
                      <button key={t.id} type="button" onClick={onOpenWorkspace} className="flex w-full items-center gap-2.5 py-1.5 text-left cursor-pointer">
                        <span className="min-w-0 flex-1 truncate text-[13.5px]">{String(t.title || t.prompt || '').slice(0, 60) || (isZh ? '任务' : 'Task')}</span>
                        <span className="shrink-0 text-[11px]" style={{ color: 'var(--i2-text-tertiary)' }}>{isZh ? st.zh : st.en}</span>
                      </button>
                    );
                  })}
                  {unreadNotifications.slice(0, 3).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        void markNotificationRead(String(n.id)).catch(() => {});
                        setNotifications((prev) => prev.filter((x) => x.id !== n.id));
                        onOpenWorkspace();
                      }}
                      className="flex w-full items-center gap-2.5 py-1.5 text-left cursor-pointer"
                    >
                      <Bell className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-[13.5px]">{String(n.title || n.body || n.message || '').slice(0, 60)}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 最近对话 */}
          <section className="mt-6" aria-label={isZh ? '最近对话' : 'Recent conversations'}>
            <div className="flex items-center justify-between">
              <p className={sectionTitle} style={{ color: 'var(--i2-text-tertiary)' }}>{isZh ? '最近对话' : 'Recent Conversations'}</p>
              <button type="button" onClick={onNewChat} className="inline-flex items-center gap-1 text-[12px] cursor-pointer" style={{ color: 'var(--i2-brand)' }}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {isZh ? '新对话' : 'New'}
              </button>
            </div>
            {sessionsLoading ? (
              <div className="mt-3 space-y-2" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="i2-skeleton h-10 w-full" style={{ borderRadius: 12 }} />
                ))}
              </div>
            ) : sessions.length === 0 ? (
              <p className="mt-2 flex items-center gap-2 text-[13px]" style={{ color: 'var(--i2-text-secondary)' }}>
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                {isZh ? '还没有历史对话。' : 'No past conversations yet.'}
              </p>
            ) : (
              <div className="mt-1">
                {sessions.map((s, i) => {
                  const label = s.title || s.activeTopic || s.rollingSummary.slice(0, 40) || (isZh ? '未命名对话' : 'Untitled');
                  const active = s.id === currentSessionId;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center gap-2 py-2"
                      style={i > 0 ? { borderTop: '1px solid var(--i2-separator, var(--i2-border))' } : undefined}
                    >
                      <button
                        type="button"
                        onClick={() => onSwitchSession(s.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                        aria-current={active ? 'true' : undefined}
                      >
                        <span className="block truncate text-[14px]" style={active ? { color: 'var(--i2-brand)', fontWeight: 600 } : undefined}>
                          {label}
                        </span>
                        <span className="block text-[11px]" style={{ color: 'var(--i2-text-tertiary)' }}>
                          {relativeTime(s.updatedAt, isZh)}
                          {s.turnCount > 0 ? (isZh ? ` · ${s.turnCount} 轮` : ` · ${s.turnCount} turns`) : ''}
                        </span>
                      </button>
                      {!active && (
                        <button
                          type="button"
                          onClick={() => void deleteSession(s.id)}
                          aria-label={isZh ? '删除这段对话' : 'Delete conversation'}
                          className="shrink-0 rounded-full p-1.5 cursor-pointer"
                          style={{ color: 'var(--i2-text-tertiary)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

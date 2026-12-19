/**
 * ONE 3.0 — Personal OS Panel (Home Integration)
 * Integrates:
 *  - Unified Cross-Module Search bar (live `/api/unified/search` + Cmd/Ctrl+K)
 *  - Real Alarm Manager integrated with Home clock (gentle Web Audio chime)
 *  - Tasks & Reminders CRUD + Calendar Schedule Strip + Recent History
 *  - Direct Quiet Intelligence portals to Research & Media
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  Bell,
  Calendar,
  Check,
  Clock,
  Compass,
  Film,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  oneCoreBus,
  type UnifiedCalendarEvent,
  type UnifiedHistoryItem,
  type UnifiedReminder,
  type UnifiedSearchResultItem,
  type UnifiedTask,
} from '../../core/unifiedCore.ts';

interface LocalAlarm {
  id: string;
  time: string; // HH:MM
  label: string;
  enabled: boolean;
  lastFiredDate?: string;
}

const ALARMS_KEY = 'one-v3-personal-alarms';
const GUEST_TASKS_KEY = 'one-v3-guest-tasks';

function loadLocalAlarms(): LocalAlarm[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ALARMS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalAlarms(alarms: LocalAlarm[]): void {
  try {
    window.localStorage.setItem(ALARMS_KEY, JSON.stringify(alarms));
  } catch {}
}

function playGentleAlarmChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.24;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.55);
    });
    window.setTimeout(() => {
      try { void ctx.close(); } catch {}
    }, 1600);
  } catch {}
}

interface PersonalOsPanelProps {
  lang: Language;
  authenticated: boolean;
  onSelectTab: (tab: string) => void;
  onOpenBook?: (bookId: string) => void;
}

export const PersonalOsPanel: React.FC<PersonalOsPanelProps> = ({
  lang,
  authenticated,
  onSelectTab,
  onOpenBook,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';

  const [activeSubTab, setActiveSubTab] = useState<'tasks' | 'alarms' | 'schedule' | 'history'>('tasks');

  // Unified live search
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<UnifiedSearchResultItem[]>([]);
  const [searchElapsedMs, setSearchElapsedMs] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);

  // Tasks, Reminders, Events, History
  const [tasks, setTasks] = useState<UnifiedTask[]>([]);
  const [reminders, setReminders] = useState<UnifiedReminder[]>([]);
  const [events, setEvents] = useState<UnifiedCalendarEvent[]>([]);
  const [history, setHistory] = useState<UnifiedHistoryItem[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventStart, setNewEventStart] = useState('');

  // Alarms
  const [alarms, setAlarms] = useState<LocalAlarm[]>(loadLocalAlarms);
  const [newAlarmTime, setNewAlarmTime] = useState('07:30');
  const [newAlarmLabel, setNewAlarmLabel] = useState('');
  const [ringingAlarm, setRingingAlarm] = useState<LocalAlarm | null>(null);
  const alarmsRef = useRef(alarms);
  alarmsRef.current = alarms;

  // Hydrate Personal OS data
  useEffect(() => {
    if (!authenticated) {
      try {
        const raw = window.localStorage.getItem(GUEST_TASKS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) setTasks(parsed);
      } catch {}
      return;
    }
    let alive = true;
    Promise.all([
      fetch('/api/unified/personal-os/tasks', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/unified/personal-os/reminders', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/unified/personal-os/events', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/unified/personal-os/history?limit=12', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([tData, rData, eData, hData]) => {
        if (!alive) return;
        if (Array.isArray(tData?.tasks)) setTasks(tData.tasks);
        if (Array.isArray(rData?.reminders)) setReminders(rData.reminders);
        if (Array.isArray(eData?.events)) setEvents(eData.events);
        if (Array.isArray(hData?.history)) setHistory(hData.history);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [authenticated]);

  // Real minute-tick alarm watcher
  useEffect(() => {
    const check = () => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const dayKey = now.toISOString().slice(0, 10);
      let changed = false;
      const next = alarmsRef.current.map((a) => {
        if (a.enabled && a.time === hhmm && a.lastFiredDate !== dayKey) {
          changed = true;
          setRingingAlarm(a);
          playGentleAlarmChime();
          return { ...a, lastFiredDate: dayKey };
        }
        return a;
      });
      if (changed) {
        setAlarms(next);
        saveLocalAlarms(next);
      }
    };
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Debounced cross-module live search
  useEffect(() => {
    const q = searchText.trim();
    if (!q) {
      setSearchResults([]);
      setSearchElapsedMs(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/unified/search?q=${encodeURIComponent(q)}&limit=8`, {
          credentials: 'include',
        });
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (cancelled) return;
        setSearchResults(Array.isArray(data?.results) ? data.results : []);
        setSearchElapsedMs(typeof data?.elapsedMs === 'number' ? data.elapsedMs : null);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchText]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;
    setNewTaskTitle('');
    if (authenticated) {
      try {
        const res = await fetch('/api/unified/personal-os/tasks', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, priority: 'medium', sourceModule: 'personal-os' }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.task) {
          setTasks((prev) => [data.task, ...prev]);
          oneCoreBus.emit('one:task:updated', { action: 'created', taskId: data.task.id });
          return;
        }
      } catch {}
    }
    const localTask: UnifiedTask = {
      id: `local_${Date.now().toString(36)}`,
      title,
      priority: 'medium',
      completed: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setTasks((prev) => {
      const next = [localTask, ...prev];
      try { window.localStorage.setItem(GUEST_TASKS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const handleToggleTask = async (task: UnifiedTask) => {
    const nextDone = !task.completed;
    setTasks((prev) => {
      const next = prev.map((t) => (t.id === task.id ? { ...t, completed: nextDone } : t));
      if (!authenticated) {
        try { window.localStorage.setItem(GUEST_TASKS_KEY, JSON.stringify(next)); } catch {}
      }
      return next;
    });
    if (authenticated) {
      await fetch(`/api/unified/personal-os/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: nextDone }),
      }).catch(() => {});
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setTasks((prev) => {
      const next = prev.filter((t) => t.id !== taskId);
      if (!authenticated) {
        try { window.localStorage.setItem(GUEST_TASKS_KEY, JSON.stringify(next)); } catch {}
      }
      return next;
    });
    if (authenticated) {
      await fetch(`/api/unified/personal-os/tasks/${encodeURIComponent(taskId)}`, {
        method: 'DELETE',
        credentials: 'include',
      }).catch(() => {});
    }
  };

  const handleAddAlarm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlarmTime) return;
    const alarm: LocalAlarm = {
      id: `alm_${Date.now().toString(36)}`,
      time: newAlarmTime,
      label: newAlarmLabel.trim() || (isZh ? '定时提醒' : 'Alarm'),
      enabled: true,
    };
    const next = [alarm, ...alarms];
    setAlarms(next);
    saveLocalAlarms(next);
    setNewAlarmLabel('');
  };

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newEventTitle.trim();
    const startAt = newEventStart.trim() || new Date().toISOString().slice(0, 16).replace('T', ' ');
    if (!title) return;
    setNewEventTitle('');
    setNewEventStart('');
    if (authenticated) {
      try {
        const res = await fetch('/api/unified/personal-os/events', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, startAt }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.event) {
          setEvents((prev) => [...prev, data.event]);
          return;
        }
      } catch {}
    }
    setEvents((prev) => [
      ...prev,
      { id: `evt_${Date.now().toString(36)}`, title, startAt, createdAt: new Date().toISOString() },
    ]);
  };

  const openCount = useMemo(() => tasks.filter((t) => !t.completed).length, [tasks]);
  const enabledAlarmsCount = useMemo(() => alarms.filter((a) => a.enabled).length, [alarms]);

  const handleSelectSearchHit = (item: UnifiedSearchResultItem) => {
    setSearchText('');
    if (item.module === 'library' && item.targetId && onOpenBook) {
      onOpenBook(item.targetId);
      return;
    }
    if (item.module === 'personal-os') {
      setActiveSubTab(item.type === 'event' ? 'schedule' : 'tasks');
      return;
    }
    onSelectTab(item.module);
  };

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      aria-label="Personal OS"
      className="space-y-4"
    >
      {/* Active Alarm Ringing Banner */}
      {ringingAlarm && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--qi-bronze)] bg-[var(--qi-bronze-soft)] px-4 py-3 text-xs text-[var(--qi-ink)]">
          <div className="flex items-center gap-2">
            <AlarmClock className="h-4 w-4 text-[var(--qi-bronze)]" />
            <strong className="qi-tabular font-mono">{ringingAlarm.time}</strong>
            <span>{ringingAlarm.label}</span>
          </div>
          <button
            type="button"
            onClick={() => setRingingAlarm(null)}
            className="rounded-lg bg-[var(--qi-bronze)] px-3 py-1 text-xs font-medium text-white cursor-pointer"
          >
            {isZh ? '知道了' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* Unified Cross-Module Search Bar + Direct Portals to Research & Media */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
        <div className="relative md:col-span-8">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-3.5 h-4 w-4 text-[var(--qi-ink-subtle)]" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={
                isZh
                  ? '全站搜索：书籍、笔记、研究报告、任务、消息… (⌘K)'
                  : isAr
                    ? 'بحث موحد: الكتب، الأبحاث، المهام، الرسائل…'
                    : 'Unified search: books, notes, research, tasks, messages… (⌘K)'
              }
              className="h-11 w-full rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface)] ps-10 pe-16 text-sm text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)] focus:border-[var(--qi-bronze)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('one-open-command-palette'))}
              className="absolute end-2.5 rounded-md border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-2 py-1 font-mono text-[10.5px] text-[var(--qi-ink-muted)] hover:text-[var(--qi-ink)] cursor-pointer"
            >
              ⌘K
            </button>
          </div>

          {searchText.trim() && (
            <div className="absolute inset-x-0 top-12 z-30 rounded-xl border border-[var(--qi-border-strong)] bg-[var(--qi-surface)] p-2 shadow-lg">
              <div className="flex items-center justify-between px-2.5 py-1 text-[11px] text-[var(--qi-ink-muted)]">
                <span>{searching ? (isZh ? '搜索中…' : 'Searching…') : `${searchResults.length} ${isZh ? '条结果' : 'results'}`}</span>
                {searchElapsedMs !== null && (
                  <span className="qi-tabular font-mono">{searchElapsedMs}ms</span>
                )}
              </div>
              {searchResults.length === 0 && !searching ? (
                <p className="px-2.5 py-3 text-xs text-[var(--qi-ink-muted)]">
                  {isZh ? '未找到匹配内容。' : 'No matching items found.'}
                </p>
              ) : (
                <div className="divide-y divide-[var(--qi-border)]">
                  {searchResults.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => handleSelectSearchHit(hit)}
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs hover:bg-[var(--qi-surface-warm)] rounded-lg cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--qi-ink)] truncate">{hit.title}</div>
                        {(hit.subtitle || hit.snippet) && (
                          <div className="text-[11px] text-[var(--qi-ink-muted)] truncate">
                            {hit.subtitle || hit.snippet}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 text-[10.5px] text-[var(--qi-bronze)]">{hit.type}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Direct Research & Media Quick Portals */}
        <div className="grid grid-cols-2 gap-2.5 md:col-span-4">
          <button
            type="button"
            onClick={() => onSelectTab('research')}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface)] px-3 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] transition-colors cursor-pointer"
          >
            <Compass className="h-4 w-4 text-[var(--qi-bronze)] shrink-0" />
            <span className="truncate">{isZh ? '研究中心' : isAr ? 'الأبحاث' : 'Research'}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('media')}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface)] px-3 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] transition-colors cursor-pointer"
          >
            <Film className="h-4 w-4 text-[var(--qi-bronze)] shrink-0" />
            <span className="truncate">{isZh ? '媒体空间' : isAr ? 'الوسائط' : 'Media'}</span>
          </button>
        </div>
      </div>

      {/* Personal OS Compact Workbench Card */}
      <div className="qi-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qi-border)] pb-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[var(--qi-ink)]">
              {isZh ? 'Personal OS · 个人中枢' : isAr ? 'النظام الشخصي' : 'Personal OS'}
            </span>
            <span className="text-xs text-[var(--qi-ink-muted)] qi-tabular">
              {openCount} {isZh ? '待办' : 'tasks'} · {enabledAlarmsCount} {isZh ? '闹钟' : 'alarms'} · {events.length}{' '}
              {isZh ? '日程' : 'events'}
            </span>
          </div>

          <div className="flex items-center gap-1 text-xs">
            {(
              [
                { id: 'tasks', label: isZh ? '任务' : 'Tasks', icon: Check },
                { id: 'alarms', label: isZh ? '闹钟' : 'Alarms', icon: AlarmClock },
                { id: 'schedule', label: isZh ? '日历提醒' : 'Calendar', icon: Calendar },
                { id: 'history', label: isZh ? '历史' : 'History', icon: Clock },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeSubTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveSubTab(t.id)}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--qi-ink)] text-[var(--qi-surface)]'
                      : 'text-[var(--qi-ink-muted)] hover:bg-[var(--qi-surface-warm)] hover:text-[var(--qi-ink)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-tab 1: Tasks */}
        {activeSubTab === 'tasks' && (
          <div className="space-y-3">
            <form onSubmit={handleAddTask} className="flex gap-2">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder={isZh ? '添加今日任务或跨模块待办…' : 'Add a task…'}
                className="h-9 flex-1 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 text-xs text-[var(--qi-ink)] placeholder:text-[var(--qi-ink-subtle)] focus:border-[var(--qi-bronze)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newTaskTitle.trim()}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--qi-bronze)] px-3 text-xs font-medium text-white disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '添加' : 'Add'}</span>
              </button>
            </form>
            {tasks.length === 0 ? (
              <p className="py-2 text-xs text-[var(--qi-ink-muted)]">
                {isZh ? '今日暂无待办任务。' : 'No tasks yet.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--qi-border)]">
                {tasks.slice(0, 6).map((task) => (
                  <div key={task.id} className="flex items-center justify-between gap-2 py-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleTask(task)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          task.completed
                            ? 'border-[var(--qi-bronze)] bg-[var(--qi-bronze)] text-white'
                            : 'border-[var(--qi-border-strong)] text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                      <span
                        className={`truncate text-xs ${
                          task.completed ? 'line-through text-[var(--qi-ink-subtle)]' : 'text-[var(--qi-ink)]'
                        }`}
                      >
                        {task.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTask(task.id)}
                      aria-label="Delete task"
                      className="rounded p-1 text-[var(--qi-ink-subtle)] hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-tab 2: Alarms */}
        {activeSubTab === 'alarms' && (
          <div className="space-y-3">
            <form onSubmit={handleAddAlarm} className="flex flex-wrap gap-2">
              <input
                type="time"
                value={newAlarmTime}
                onChange={(e) => setNewAlarmTime(e.target.value)}
                className="h-9 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-2.5 font-mono text-xs text-[var(--qi-ink)] qi-tabular"
              />
              <input
                type="text"
                value={newAlarmLabel}
                onChange={(e) => setNewAlarmLabel(e.target.value)}
                placeholder={isZh ? '闹钟标签（如：晨读 / 约旦语复习）' : 'Alarm label'}
                className="h-9 flex-1 min-w-[160px] rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 text-xs text-[var(--qi-ink)]"
              />
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--qi-bronze)] px-3 text-xs font-medium text-white cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '设闹钟' : 'Set Alarm'}</span>
              </button>
            </form>
            {alarms.length === 0 ? (
              <p className="py-2 text-xs text-[var(--qi-ink-muted)]">
                {isZh ? '暂无已设闹钟，可与上方主页时钟联动提醒。' : 'No alarms configured yet.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--qi-border)]">
                {alarms.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-sm font-semibold qi-tabular text-[var(--qi-ink)]">
                        {a.time}
                      </span>
                      <span className="truncate text-[var(--qi-ink-muted)]">{a.label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const next = alarms.map((x) => (x.id === a.id ? { ...x, enabled: !x.enabled } : x));
                          setAlarms(next);
                          saveLocalAlarms(next);
                        }}
                        className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                          a.enabled
                            ? 'bg-[var(--qi-bronze-soft)] text-[var(--qi-bronze)]'
                            : 'bg-[var(--qi-surface-warm)] text-[var(--qi-ink-subtle)]'
                        }`}
                      >
                        {a.enabled ? (isZh ? '开启' : 'On') : (isZh ? '关闭' : 'Off')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = alarms.filter((x) => x.id !== a.id);
                          setAlarms(next);
                          saveLocalAlarms(next);
                        }}
                        className="rounded p-1 text-[var(--qi-ink-subtle)] hover:text-red-600 cursor-pointer"
                        aria-label="Delete alarm"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-tab 3: Calendar & Reminders */}
        {activeSubTab === 'schedule' && (
          <div className="space-y-3">
            <form onSubmit={handleAddEvent} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newEventTitle}
                onChange={(e) => setNewEventTitle(e.target.value)}
                placeholder={isZh ? '新增日程标题…' : 'New calendar event…'}
                className="h-9 flex-1 min-w-[160px] rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3 text-xs text-[var(--qi-ink)]"
              />
              <input
                type="datetime-local"
                value={newEventStart}
                onChange={(e) => setNewEventStart(e.target.value)}
                className="h-9 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-2.5 text-xs text-[var(--qi-ink)]"
              />
              <button
                type="submit"
                disabled={!newEventTitle.trim()}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--qi-bronze)] px-3 text-xs font-medium text-white disabled:opacity-40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? '记录日程' : 'Add Event'}</span>
              </button>
            </form>
            {events.length === 0 && reminders.length === 0 ? (
              <p className="py-2 text-xs text-[var(--qi-ink-muted)]">
                {isZh ? '近期暂无日程或提醒。' : 'No upcoming schedule items.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--qi-border)]">
                {events.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Calendar className="h-3.5 w-3.5 text-[var(--qi-bronze)] shrink-0" />
                      <span className="truncate font-medium text-[var(--qi-ink)]">{ev.title}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] qi-tabular text-[var(--qi-ink-muted)]">
                      {ev.startAt.replace('T', ' ')}
                    </span>
                  </div>
                ))}
                {reminders.slice(0, 4).map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Bell className="h-3.5 w-3.5 text-[var(--qi-bronze)] shrink-0" />
                      <span className="truncate text-[var(--qi-ink)]">{r.title}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] qi-tabular text-[var(--qi-ink-muted)]">
                      {r.remindAt}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-tab 4: Cross-Module Recent History */}
        {activeSubTab === 'history' && (
          <div className="space-y-1">
            {history.length === 0 ? (
              <p className="py-2 text-xs text-[var(--qi-ink-muted)]">
                {authenticated
                  ? isZh
                    ? '暂无跨模块历史轨迹。使用研究、书库或任务后会自动记录在此。'
                    : 'No cross-module history yet.'
                  : isZh
                    ? '登录后自动聚合您在书库、研究、翻译与任务间的历史轨迹。'
                    : 'Sign in to track cross-module activity history.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--qi-border)]">
                {history.slice(0, 8).map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      if (h.module === 'library' && h.targetId && onOpenBook) {
                        onOpenBook(h.targetId);
                      } else {
                        onSelectTab(h.module);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs hover:text-[var(--qi-bronze)] cursor-pointer"
                  >
                    <span className="truncate font-medium text-[var(--qi-ink)]">{h.title}</span>
                    <span className="shrink-0 text-[11px] text-[var(--qi-ink-muted)]">{h.module}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

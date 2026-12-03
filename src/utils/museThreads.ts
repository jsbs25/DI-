/**
 * ONE AI Center · Muse Multi-Thread & Personal Spaces Store
 *
 * Persists multiple conversation threads (with auto-titles, pinning, search,
 * and safe storage budgeting) plus customizable personal Muse Spaces.
 */

export type MuseMode = 'general' | 'deep' | 'research' | 'code' | 'translate';

export interface MuseStoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  files?: Array<{ name: string; size: number }>;
  model?: string;
  mode?: MuseMode;
  timestamp: string;
  tokens?: number;
  recalledMemories?: any[];
  sources?: any[];
  createdFile?: { name: string; downloadUrl: string; size?: number };
  savedCount?: number;
  movies?: any[];
  timeline?: any[];
  timelinePlan?: any[];
}

export interface MuseThread {
  id: string;
  title: string;
  pinned?: boolean;
  mode: MuseMode;
  updatedAt: number;
  createdAt: number;
  preview: string;
  messageCount: number;
  messages: MuseStoredMessage[];
}

export interface MusePersonalSpace {
  id: string;
  title: string;
  subtitle: string;
  prompt: string;
  mode: MuseMode;
  builtIn?: boolean;
}

const THREADS_STORAGE_KEY = 'earth-one-muse-threads:v1';
const SPACES_STORAGE_KEY = 'earth-one-muse-spaces:v1';
const MAX_THREADS = 28;
const MAX_MESSAGES_PER_THREAD = 36;

export function getDefaultPersonalSpaces(isZh: boolean): MusePersonalSpace[] {
  return [
    {
      id: 'space_daily_brief',
      title: isZh ? '今日简报与天气' : 'Daily Brief & Weather',
      subtitle: isZh ? '实时天气、要闻与日程重点' : 'Live weather, headlines & priorities',
      prompt: isZh
        ? '帮我整理一份简洁清晰的今日简报：查一下我所在城市的实时天气趋势、全球重要科技与世界要闻，并给我 3 条今天最值得关注的建议。'
        : 'Give me a crisp daily brief with live weather, top global & tech headlines, and 3 focused recommendations for today.',
      mode: 'research',
      builtIn: true,
    },
    {
      id: 'space_mini_app',
      title: isZh ? '现场定制小工具' : 'Build a Mini-App',
      subtitle: isZh ? '一句话生成可交互微应用' : 'Generate a live interactive widget in chat',
      prompt: isZh
        ? '请用单个完整 HTML 文件现场为我做一个极简高级的专注计时与习惯打卡小工具（带柔和动效、本地保存与明暗适配），直接输出完整可运行的 HTML 代码块。'
        : 'Create a sleek, self-contained HTML interactive focus timer & daily habit tracker with local persistence and clean typography, output as a single runnable HTML code block.',
      mode: 'code',
      builtIn: true,
    },
    {
      id: 'space_deep_research',
      title: isZh ? '深度调研与核验' : 'Deep Research Brief',
      subtitle: isZh ? '多源交叉核验 · 表格总结' : 'Multi-source synthesis with citations',
      prompt: isZh
        ? '帮我深度调研一个我接下来要问的主题：先告诉我你准备从哪几个维度核验，并随时用表格和原始链接呈现结论。'
        : 'Prepare to run a multi-source deep research brief on my next topic with structured tables and verified source links.',
      mode: 'research',
      builtIn: true,
    },
  ];
}

function deriveThreadTitle(messages: MuseStoredMessage[], fallbackTitle = '新对话'): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (!firstUser) return fallbackTitle;
  const cleaned = firstUser.content
    .replace(/\s+/g, ' ')
    .replace(/^\[已附文档[^\]]*\]\s*/g, '')
    .trim();
  if (!cleaned) return fallbackTitle;
  return cleaned.length > 26 ? `${cleaned.slice(0, 26)}…` : cleaned;
}

function deriveThreadPreview(messages: MuseStoredMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const c = (messages[i]?.content || '').replace(/```[\s\S]*?```/g, '[代码]').replace(/\s+/g, ' ').trim();
    if (c) return c.length > 64 ? `${c.slice(0, 64)}…` : c;
  }
  return '';
}

/** Strip heavy inline base64 images when persisting archived threads to keep localStorage fast & reliable. */
function compactMessagesForStorage(messages: MuseStoredMessage[]): MuseStoredMessage[] {
  return messages.slice(-MAX_MESSAGES_PER_THREAD).map((m) => {
    const safeImages = Array.isArray(m.images)
      ? m.images.filter((src) => typeof src === 'string' && !src.startsWith('data:image/') && src.length < 2048)
      : undefined;
    return {
      ...m,
      images: safeImages && safeImages.length > 0 ? safeImages : undefined,
    };
  });
}

export function loadMuseThreads(): MuseThread[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(THREADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t): t is MuseThread => Boolean(t && typeof t.id === 'string' && Array.isArray(t.messages)))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .slice(0, MAX_THREADS);
  } catch {
    return [];
  }
}

export function saveMuseThreads(threads: MuseThread[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const sorted = [...threads]
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .slice(0, MAX_THREADS);
  try {
    localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // Storage quota fallback: keep the 12 most recent threads with shorter message lists
    try {
      const trimmed = sorted.slice(0, 12).map((t) => ({
        ...t,
        messages: t.messages.slice(-16),
      }));
      localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {}
  }
}

export function upsertMuseThread(
  threads: MuseThread[],
  sessionId: string,
  messages: MuseStoredMessage[],
  mode: MuseMode,
  isZh: boolean
): MuseThread[] {
  if (!sessionId || messages.length === 0) return threads;
  const existing = threads.find((t) => t.id === sessionId);
  const now = Date.now();
  const compacted = compactMessagesForStorage(messages);
  const nextThread: MuseThread = {
    id: sessionId,
    title: existing?.title && existing.title !== '新对话' && existing.title !== 'New chat'
      ? existing.title
      : deriveThreadTitle(compacted, isZh ? '新对话' : 'New chat'),
    pinned: existing?.pinned ?? false,
    mode,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    preview: deriveThreadPreview(compacted),
    messageCount: compacted.length,
    messages: compacted,
  };
  const rest = threads.filter((t) => t.id !== sessionId);
  const next = [nextThread, ...rest].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  saveMuseThreads(next);
  return next.slice(0, MAX_THREADS);
}

export function loadPersonalSpaces(isZh: boolean): MusePersonalSpace[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return getDefaultPersonalSpaces(isZh);
  }
  try {
    const raw = localStorage.getItem(SPACES_STORAGE_KEY);
    if (!raw) return getDefaultPersonalSpaces(isZh);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return getDefaultPersonalSpaces(isZh);
    return parsed.filter((s): s is MusePersonalSpace => Boolean(s && typeof s.id === 'string' && typeof s.title === 'string'));
  } catch {
    return getDefaultPersonalSpaces(isZh);
  }
}

export function savePersonalSpaces(spaces: MusePersonalSpace[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SPACES_STORAGE_KEY, JSON.stringify(spaces.slice(0, 16)));
  } catch {}
}

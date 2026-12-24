/**
 * Jarvis Per-App Single-Instance Pinned Session Registry
 *
 * Enforces strict single-window continuity:
 * Once an app or website (e.g. YouTube, WeChat, Safari) is opened, its window/tab
 * is PINNED as the sole active instance for that appKey. All subsequent commands
 * targeting that app/site are routed strictly inside the existing pinned window
 * and NEVER spawn duplicate windows or reload from scratch unless the user
 * explicitly says "新开 / 新开窗口 / open a new window".
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export type PinnedSessionChannel = 'macos_local' | 'cloud_browser' | 'embedded_browser';

export interface PinnedSession {
  id: string;
  userId: string;
  appKey: string;
  displayName: string;
  channel: PinnedSessionChannel;
  /** macOS app process name (e.g. "WeChat", "Google Chrome", "Safari") or browser sessionId */
  targetHandle: string;
  windowTitle: string;
  currentUrl?: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  lastAction?: string;
}

export interface PinnedResolution {
  appKey: string;
  displayName: string;
  reusePinned: boolean;
  explicitNewWindow: boolean;
  session: PinnedSession | null;
  reason: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const STORE_FILE = path.join(DATA_DIR, 'jarvis-pinned-sessions.json');

const NEW_WINDOW_RE =
  /(?:新开(?:一个|一扇|个)?(?:窗口|界面|页面|标签|tab|youtube|微信)?|再开一个|另开一个|开个新的|open\s+(?:a\s+)?new\s+(?:window|tab|instance))/i;

export function wantsExplicitNewWindow(instruction?: string): boolean {
  if (!instruction) return false;
  return NEW_WINDOW_RE.test(instruction);
}

export function normalizeAppKey(rawTarget: string): { appKey: string; displayName: string } {
  const raw = String(rawTarget || '').trim();
  const lower = raw.toLowerCase();

  if (
    lower.includes('youtube.com') ||
    lower.includes('youtu.be') ||
    lower === 'youtube' ||
    lower === 'yt' ||
    raw.includes('油管') ||
    lower.includes('youtube')
  ) {
    return { appKey: 'youtube', displayName: 'YouTube' };
  }

  if (
    lower === 'wechat' ||
    lower === 'weixin' ||
    lower.startsWith('weixin://') ||
    raw.includes('微信')
  ) {
    return { appKey: 'wechat', displayName: '微信' };
  }

  if (lower.includes('bilibili.com') || lower === 'bilibili' || raw.includes('B站') || raw.includes('哔哩哔哩')) {
    return { appKey: 'bilibili', displayName: 'Bilibili' };
  }

  if (lower === 'safari' || raw.includes('safari浏览器')) {
    return { appKey: 'safari', displayName: 'Safari' };
  }

  if (lower === 'chrome' || lower === 'google chrome' || raw.includes('谷歌浏览器')) {
    return { appKey: 'chrome', displayName: 'Google Chrome' };
  }

  if (lower === 'finder' || raw.includes('访达')) {
    return { appKey: 'finder', displayName: '访达 (Finder)' };
  }

  if (lower === 'notes' || raw.includes('备忘录')) {
    return { appKey: 'notes', displayName: '备忘录' };
  }

  if (lower === 'mail' || raw.includes('邮件')) {
    return { appKey: 'mail', displayName: '邮件' };
  }

  if (lower === 'terminal' || raw.includes('终端')) {
    return { appKey: 'terminal', displayName: '终端' };
  }

  if (/^https?:\/\//i.test(raw)) {
    try {
      const host = new URL(raw).hostname.replace(/^www\.|^m\./i, '').toLowerCase();
      if (host.includes('youtube') || host === 'youtu.be') {
        return { appKey: 'youtube', displayName: 'YouTube' };
      }
      if (host.includes('bilibili')) {
        return { appKey: 'bilibili', displayName: 'Bilibili' };
      }
      return { appKey: `web:${host}`, displayName: host };
    } catch {
      // fall through
    }
  }

  const slug = lower.replace(/[^a-z0-9\u4e00-\u9fa5._-]+/g, '-').replace(/^-|-$/g, '') || 'desktop';
  return { appKey: slug, displayName: raw || '桌面窗口' };
}

class PinnedSessionStore {
  private sessions = new Map<string, PinnedSession>();
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
    this.loadFromDisk();
  }

  private keyOf(userId: string, appKey: string): string {
    return `${userId}::${appKey}`;
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(STORE_FILE)) return;
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.userId === 'string' && typeof item.appKey === 'string') {
            this.sessions.set(this.keyOf(item.userId, item.appKey), item as PinnedSession);
          }
        }
      }
    } catch {
      // ignore corrupt file
    }
  }

  private saveToDisk(): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const list = Array.from(this.sessions.values()).slice(-200);
      fs.writeFileSync(STORE_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  private emitUpdate(userId: string): void {
    this.emitter.emit(`pinned:${userId}`, this.listPinnedSessions(userId));
  }

  public onUpdate(userId: string, listener: (sessions: PinnedSession[]) => void): () => void {
    const ev = `pinned:${userId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  public listPinnedSessions(userId: string): PinnedSession[] {
    return Array.from(this.sessions.values())
      .filter((s) => s.userId === userId && s.pinned)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getPinnedSession(userId: string, rawTarget: string): PinnedSession | null {
    const { appKey } = normalizeAppKey(rawTarget);
    const existing = this.sessions.get(this.keyOf(userId, appKey));
    return existing && existing.pinned ? existing : null;
  }

  public resolveTarget(userId: string, rawTarget: string, instruction?: string): PinnedResolution {
    const { appKey, displayName } = normalizeAppKey(rawTarget);
    const explicitNewWindow = wantsExplicitNewWindow(instruction);
    const existing = this.sessions.get(this.keyOf(userId, appKey));

    if (existing && existing.pinned && !explicitNewWindow) {
      return {
        appKey,
        displayName: existing.displayName || displayName,
        reusePinned: true,
        explicitNewWindow: false,
        session: existing,
        reason: `已锁定「${existing.displayName || displayName}」单实例，所有后续指令直接在原窗口内执行，绝不重复打开新界面。`,
      };
    }

    return {
      appKey,
      displayName,
      reusePinned: false,
      explicitNewWindow,
      session: existing && existing.pinned ? existing : null,
      reason: explicitNewWindow
        ? `检测到明确「新开窗口」指令，允许为「${displayName}」创建新实例并重新锁定。`
        : `首次打开「${displayName}」，打开后将自动锁定为唯一固定窗口。`,
    };
  }

  public pinOrUpdate(opts: {
    userId: string;
    target: string;
    channel: PinnedSessionChannel;
    targetHandle?: string;
    windowTitle?: string;
    currentUrl?: string;
    lastAction?: string;
    forceNew?: boolean;
  }): PinnedSession {
    const { appKey, displayName } = normalizeAppKey(opts.target);
    const k = this.keyOf(opts.userId, appKey);
    const existing = this.sessions.get(k);
    const now = Date.now();

    if (existing && existing.pinned && !opts.forceNew) {
      const updated: PinnedSession = {
        ...existing,
        channel: opts.channel || existing.channel,
        targetHandle: opts.targetHandle || existing.targetHandle,
        windowTitle: opts.windowTitle || existing.windowTitle,
        currentUrl: opts.currentUrl || existing.currentUrl,
        lastAction: opts.lastAction || existing.lastAction,
        updatedAt: now,
      };
      this.sessions.set(k, updated);
      this.saveToDisk();
      this.emitUpdate(opts.userId);
      return updated;
    }

    const created: PinnedSession = {
      id: `pin_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      userId: opts.userId,
      appKey,
      displayName,
      channel: opts.channel,
      targetHandle: opts.targetHandle || `${appKey}_pinned_${opts.userId.slice(0, 8)}`,
      windowTitle: opts.windowTitle || displayName,
      currentUrl: opts.currentUrl,
      pinned: true,
      createdAt: now,
      updatedAt: now,
      lastAction: opts.lastAction || '已打开并固定锁定',
    };
    this.sessions.set(k, created);
    this.saveToDisk();
    this.emitUpdate(opts.userId);
    return created;
  }

  public unpin(userId: string, appKeyOrId: string): boolean {
    const target = String(appKeyOrId || '').trim();
    for (const [k, s] of this.sessions.entries()) {
      if (s.userId !== userId) continue;
      if (s.id === target || s.appKey === target || s.appKey === normalizeAppKey(target).appKey) {
        this.sessions.delete(k);
        this.saveToDisk();
        this.emitUpdate(userId);
        return true;
      }
    }
    return false;
  }

  public clearAllForUser(userId: string): number {
    let removed = 0;
    for (const [k, s] of this.sessions.entries()) {
      if (s.userId === userId) {
        this.sessions.delete(k);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.saveToDisk();
      this.emitUpdate(userId);
    }
    return removed;
  }
}

export const pinnedSessionStore = new PinnedSessionStore();

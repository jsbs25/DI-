import { createHash } from 'node:crypto';
import { assertSafePublicUrl } from '../urlSafety.ts';

type JsonRecord = Record<string, unknown>;

export interface SealSkinConfig {
  baseUrl: string;
  applicationKey: string;
  browserAppId?: string;
  sessionDomain?: string;
  sessionIsolation?: boolean;
  timeoutMs?: number;
}

export interface SealSkinSession {
  sessionId: string;
  viewerUrl: string;
  appId: string;
  homeName: string;
  targetUrl: string;
  reused: boolean;
}

interface SealSkinApplication extends JsonRecord {
  id?: string;
  name?: string;
  url_support?: boolean;
  capabilities?: JsonRecord | string[];
  extensions?: string[];
}

interface SealSkinHome extends JsonRecord {
  name?: string;
  home_name?: string;
}

interface SealSkinSessionRecord extends JsonRecord {
  session_id?: string;
  id?: string;
  app_id?: string;
  home?: string;
  session_url?: string;
  own_origin?: boolean;
  created_at?: number | string;
}

interface SealSkinLaunchResult extends JsonRecord {
  session_id?: string;
  session_url?: string;
}

function cleanBaseUrl(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error('SealSkin must use HTTPS outside localhost.');
  }
  if (parsed.username || parsed.password) throw new Error('Credentials are not allowed in the SealSkin URL.');
  return parsed.toString().replace(/\/$/, '');
}

export function readSealSkinConfig(env: NodeJS.ProcessEnv = process.env): SealSkinConfig | null {
  const rawBaseUrl = String(env.ONE_SEALSKIN_URL || '').trim();
  const rawKey = String(env.ONE_SEALSKIN_APP_KEY || '').trim();
  if (!rawBaseUrl || !rawKey) return null;
  try {
    const baseUrl = cleanBaseUrl(rawBaseUrl);
    // The key may be copied from SealSkin's displayed key-file form:
    // ssk_<id>_<secret>@host:port. The @host suffix is a client routing hint,
    // not part of the Authorization credential.
    const applicationKey = rawKey.replace(/^Bearer\s+/i, '').split('@')[0].trim();
    if (!/^ssk_[A-Za-z0-9_-]+_[A-Za-z0-9_-]+$/.test(applicationKey)) return null;
    const browserAppId = String(env.ONE_SEALSKIN_BROWSER_APP_ID || '').trim() || undefined;
    const sessionDomain = String(env.ONE_SEALSKIN_SESSION_DOMAIN || new URL(baseUrl).hostname).trim().toLowerCase();
    if (!sessionDomain || sessionDomain !== new URL(baseUrl).hostname.toLowerCase()) return null;
    const sessionIsolation = String(env.ONE_SEALSKIN_SESSION_ISOLATION || 'true').trim().toLowerCase() !== 'false';
    return { baseUrl, applicationKey, browserAppId, sessionDomain, sessionIsolation, timeoutMs: 90_000 };
  } catch {
    return null;
  }
}

export function sealSkinHomeName(oneUserId: string): string {
  const digest = createHash('sha256').update(String(oneUserId)).digest('hex').slice(0, 20);
  return `one_${digest}`;
}

export class SealSkinClient {
  private readonly baseUrl: string;
  private readonly applicationKey: string;
  private readonly configuredBrowserAppId?: string;
  private readonly sessionDomain: string;
  private readonly sessionIsolation: boolean;
  private readonly timeoutMs: number;
  private readonly userQueues = new Map<string, Promise<void>>();

  constructor(config: SealSkinConfig, private readonly fetchImpl: typeof fetch = fetch) {
    this.baseUrl = cleanBaseUrl(config.baseUrl);
    this.applicationKey = config.applicationKey.replace(/^Bearer\s+/i, '').split('@')[0].trim();
    if (!/^ssk_[A-Za-z0-9_-]+_[A-Za-z0-9_-]+$/.test(this.applicationKey)) {
      throw new Error('Invalid SealSkin application key.');
    }
    this.configuredBrowserAppId = config.browserAppId;
    this.sessionDomain = String(config.sessionDomain || new URL(this.baseUrl).hostname).toLowerCase();
    if (this.sessionDomain !== new URL(this.baseUrl).hostname.toLowerCase()) {
      throw new Error('SealSkin session domain must match the configured browser hostname.');
    }
    this.sessionIsolation = config.sessionIsolation !== false;
    this.timeoutMs = Math.max(5_000, Math.min(120_000, config.timeoutMs ?? 90_000));
  }

  private async withUserLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.userQueues.get(userId) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const queued = previous.then(() => gate);
    this.userQueues.set(userId, queued);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.userQueues.get(userId) === queued) this.userQueues.delete(userId);
    }
  }

  private async request<T = JsonRecord>(
    path: string,
    options: { method?: string; body?: JsonRecord; timeoutMs?: number } = {},
  ): Promise<T> {
    const url = new URL(path.replace(/^\//, ''), `${this.baseUrl}/`);
    if (url.origin !== new URL(this.baseUrl).origin) throw new Error('SealSkin API origin mismatch.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${this.applicationKey}`,
          'X-SealSkin-App': 'other',
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal,
        redirect: 'error',
      });
      const raw = await response.text();
      let parsed: unknown = {};
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { /* handled below */ }
      if (!response.ok) {
        const detail = parsed && typeof parsed === 'object' && 'detail' in parsed
          ? String((parsed as JsonRecord).detail)
          : `HTTP ${response.status}`;
        throw new Error(`SealSkin request failed (${response.status}): ${detail.slice(0, 240)}`);
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('SealSkin returned an invalid JSON response.');
      }
      return parsed as T;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('SealSkin request timed out.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async listApplications(): Promise<SealSkinApplication[]> {
    const result = await this.request<JsonRecord>('companion/api/applications', {
      method: 'POST',
      body: {},
    });
    const apps = Array.isArray(result) ? result : result.applications ?? result.apps;
    return Array.isArray(apps) ? apps as SealSkinApplication[] : [];
  }

  async listHomes(): Promise<SealSkinHome[]> {
    const result = await this.request<JsonRecord>('companion/api/homedirs');
    const homes = Array.isArray(result) ? result : result.home_dirs ?? result.homedirs ?? result.homes;
    return Array.isArray(homes) ? homes as SealSkinHome[] : [];
  }

  async ensureHome(homeName: string): Promise<void> {
    const homes = await this.listHomes();
    if (homes.some((home) => String(home.name || home.home_name || '') === homeName)) return;
    try {
      await this.request<JsonRecord>('companion/api/homedirs', {
        method: 'POST',
        body: { home_name: homeName },
      });
    } catch (error) {
      // Two One tabs may race to create the same persistent home. Treat the
      // server's conflict as success only when the home now exists.
      if (!(error instanceof Error) || !/HTTP 409/.test(error.message)) throw error;
      const refreshed = await this.listHomes();
      if (!refreshed.some((home) => String(home.name || home.home_name || '') === homeName)) throw error;
    }
  }

  async listSessions(): Promise<SealSkinSessionRecord[]> {
    const result = await this.request<JsonRecord>('companion/api/sessions');
    const sessions = Array.isArray(result) ? result : result.sessions ?? result.items;
    return Array.isArray(sessions) ? sessions as SealSkinSessionRecord[] : [];
  }

  private async resolveBrowserAppId(): Promise<string> {
    if (this.configuredBrowserAppId) return this.configuredBrowserAppId;
    const apps = await this.listApplications();
    const isUrlCapable = (app: SealSkinApplication): boolean =>
      typeof app.url_support === 'boolean'
        ? app.url_support
        : app.capabilities && typeof app.capabilities === 'object'
          ? Boolean((app.capabilities as JsonRecord).url)
          : true;
    const appLabel = (app: SealSkinApplication): string =>
      `${String(app.name || '').toLowerCase()} ${String(app.id || '').toLowerCase()}`;
    // Prefer Chromium/Chrome so One's remote browsing behavior matches the
    // Chrome-like product requirement. Firefox is only a compatibility fallback.
    const candidate =
      apps.find((app) => isUrlCapable(app) && /(chromium|chrome)/.test(appLabel(app))) ||
      apps.find((app) => isUrlCapable(app) && /firefox/.test(appLabel(app))) ||
      apps.find((app) => isUrlCapable(app) && /browser/.test(appLabel(app)));
    const appId = String(candidate?.id || '').trim();
    if (!appId) throw new Error('SealSkin has no installed URL-capable browser application. Install Chromium or Firefox in its app catalog.');
    return appId;
  }

  private makeViewerUrl(sessionUrl: string, sessionId: string, ownOrigin: boolean): string {
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('SealSkin returned an invalid session id.');
    const base = new URL(this.baseUrl);
    const viewerHost = ownOrigin ? `${sessionId}.${this.sessionDomain}` : base.hostname;
    const viewerOrigin = `${base.protocol}//${viewerHost}${base.port ? `:${base.port}` : ''}`;
    const viewer = new URL(sessionUrl, `${viewerOrigin}/`);
    if (viewer.origin !== viewerOrigin) {
      throw new Error('SealSkin returned a session URL on an unexpected origin.');
    }
    viewer.searchParams.set('embedded', 'true');
    return viewer.toString();
  }

  async getUserSession(oneUserId: string): Promise<SealSkinSession | null> {
    const homeName = sealSkinHomeName(oneUserId);
    const [appId, sessions] = await Promise.all([
      this.resolveBrowserAppId(),
      this.listSessions(),
    ]);
    const match = sessions
      .filter((session) =>
        String(session.app_id || '') === appId &&
        String(session.home || '') === homeName &&
        Boolean(session.session_url) &&
        Boolean(session.session_id || session.id),
      )
      .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0))[0];
    if (!match) return null;
    return {
      sessionId: String(match.session_id || match.id),
      viewerUrl: this.makeViewerUrl(String(match.session_url), String(match.session_id || match.id), Boolean(match.own_origin)),
      appId,
      homeName,
      targetUrl: '',
      reused: true,
    };
  }

  async openForUser(
    oneUserId: string,
    rawUrl: string,
    isStillAuthorized?: () => boolean | Promise<boolean>,
  ): Promise<SealSkinSession> {
    return this.withUserLock(oneUserId, async () => {
      if (isStillAuthorized && !(await isStillAuthorized())) {
        throw new Error('One login session expired before the remote browser could open.');
      }
      return this.openForUserUnlocked(oneUserId, rawUrl);
    });
  }

  private async openForUserUnlocked(oneUserId: string, rawUrl: string): Promise<SealSkinSession> {
    const target = await assertSafePublicUrl(rawUrl, { allowHttp: true, maxLength: 4096 });
    const homeName = sealSkinHomeName(oneUserId);
    const appId = await this.resolveBrowserAppId();
    await this.ensureHome(homeName);

    const sessions = await this.listSessions();
    const existing = sessions
      .filter((session) =>
        String(session.app_id || '') === appId &&
        String(session.home || '') === homeName &&
        Boolean(session.session_url) &&
        Boolean(session.session_id || session.id),
      )
      .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0))[0];

    if (existing) {
      const sessionId = String(existing.session_id || existing.id);
      await this.request<JsonRecord>(`companion/api/sessions/${encodeURIComponent(sessionId)}/open_url`, {
        method: 'POST',
        body: { url: target.toString() },
      });
      return {
        sessionId,
        viewerUrl: this.makeViewerUrl(String(existing.session_url), sessionId, Boolean(existing.own_origin)),
        appId,
        homeName,
        targetUrl: target.toString(),
        reused: true,
      };
    }

    const launched = await this.request<SealSkinLaunchResult>('companion/api/launch/url', {
      method: 'POST',
      body: {
        application_id: appId,
        home_name: homeName,
        url: target.toString(),
        language: 'en',
        wayland_mode: true,
      },
      timeoutMs: this.timeoutMs,
    });
    const sessionId = String(launched.session_id || '').trim();
    const sessionUrl = String(launched.session_url || '').trim();
    if (!sessionId || !sessionUrl) throw new Error('SealSkin launch response did not include a session id and URL.');
    const launchedSession = (await this.listSessions()).find((session) =>
      String(session.session_id || session.id || '') === sessionId,
    );
    // Application-key launches are native SealSkin sessions. With session isolation
    // enabled they must be opened on <session-id>.<session-domain>, never on the
    // shared API hostname.
    const ownOrigin = typeof launchedSession?.own_origin === 'boolean'
      ? launchedSession.own_origin
      : this.sessionIsolation;
    return {
      sessionId,
      viewerUrl: this.makeViewerUrl(sessionUrl, sessionId, ownOrigin),
      appId,
      homeName,
      targetUrl: target.toString(),
      reused: false,
    };
  }

  async stopAllForUser(oneUserId: string): Promise<void> {
    return this.withUserLock(oneUserId, async () => {
      const homeName = sealSkinHomeName(oneUserId);
      const [appId, sessions] = await Promise.all([
        this.resolveBrowserAppId(),
        this.listSessions(),
      ]);
      const ownedIds = sessions
        .filter((session) =>
          String(session.app_id || '') === appId &&
          String(session.home || '') === homeName,
        )
        .map((session) => String(session.session_id || session.id || ''))
        .filter((sessionId) => /^[0-9a-f-]{36}$/i.test(sessionId));
      for (const sessionId of ownedIds) {
        await this.request<JsonRecord>(`companion/api/sessions/${encodeURIComponent(sessionId)}`, {
          method: 'DELETE',
        });
      }
    });
  }

  async stopForUser(oneUserId: string, sessionId: string): Promise<void> {
    return this.withUserLock(oneUserId, () => this.stopForUserUnlocked(oneUserId, sessionId));
  }

  private async stopForUserUnlocked(oneUserId: string, sessionId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('Invalid browser session id.');
    const homeName = sealSkinHomeName(oneUserId);
    const [appId, sessions] = await Promise.all([
      this.resolveBrowserAppId(),
      this.listSessions(),
    ]);
    const owned = sessions.some((session) =>
      String(session.session_id || session.id || '') === sessionId &&
      String(session.app_id || '') === appId &&
      String(session.home || '') === homeName,
    );
    if (!owned) throw new Error('Browser session not found.');
    await this.request<JsonRecord>(`companion/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  }
}

/**
 * J.A.R.V.I.S. Outbound Mac Desktop Relay (`/ws/jarvis-desktop`)
 *
 * Solves Chrome 142+ Loopback/Local-Network-Access CORS blocking & Safari Mixed-Content blocking permanently:
 *  - The owner's local Mac `daemon.mjs` opens a persistent OUTBOUND WSS connection to `/ws/jarvis-desktop?token=<SECRET>`.
 *  - The EARTH ONE website talks ONLY to its own same-origin HTTPS endpoints (`/api/jarvis/desktop/status` & `/api/jarvis/desktop/exec`),
 *    authenticating with either the logged-in owner's derived HMAC token OR their paired `X-Jarvis-Bridge-Token`.
 *  - Zero Chrome loopback blocks, zero CORS errors, works in Chrome, Safari, Arc, Edge, and mobile!
 */
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { WebSocket, WebSocketServer } from 'ws';
import { getJarvisDerivedSecret } from './jarvisSecurity.ts';

interface RelayConnection {
  ws: WebSocket;
  channelId: string;
  connectedAt: number;
  lastPongAt: number;
  meta: {
    version: string;
    platform: string;
    realBrowserReady: boolean;
    ocuReady?: boolean;
    downloadsDir: string;
    capabilities: string[];
  };
}

interface PendingExec {
  resolve: (val: Record<string, unknown>) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface JarvisDesktopEvent {
  id: string;
  cursor: number;
  kind: string;
  source: string;
  occurredAt: string;
  title: string;
  summary: string;
  preview?: string;
  replyDraft?: string;
  replyMode?: 'review_before_send' | 'observe_only';
}

interface DesktopEventStream {
  streamId: string;
  nextCursor: number;
  events: JarvisDesktopEvent[];
}

const connections = new Map<string, RelayConnection>();
const pendingExecs = new Map<string, PendingExec>();
const eventStreams = new Map<string, DesktopEventStream>();
const issuedBridgeTokens = new Map<string, { createdAt: number; ownerUserId?: string }>();

export interface EphemeralDesktopFrame {
  data: string;
  mimeType: string;
  hash: string;
  frontmostApp?: string;
  frontmostWindowTitle?: string;
  activeUrl?: string;
  receivedAt: number;
}

const latestDesktopFrames = new Map<string, EphemeralDesktopFrame>();
const FRAME_TTL_MS = 10_000;

export type HumanTakeoverListener = (ev: { channelId: string; reason: string; ts: number }) => void;
const humanTakeoverListeners = new Set<HumanTakeoverListener>();

export function onDesktopHumanTakeover(listener: HumanTakeoverListener): () => void {
  humanTakeoverListeners.add(listener);
  return () => {
    humanTakeoverListeners.delete(listener);
  };
}

export type DesktopScreenFrameListener = (frame: EphemeralDesktopFrame, channelId: string) => void;
const desktopScreenFrameListeners = new Set<{ channelIds: Set<string>; listener: DesktopScreenFrameListener }>();

export function onDesktopScreenFrame(
  candidateTokens: Array<string | undefined | null>,
  listener: DesktopScreenFrameListener,
): () => void {
  const channelIds = new Set(resolveCandidateChannelIds(candidateTokens));
  if (channelIds.size === 0) return () => {};
  const sub = { channelIds, listener };
  desktopScreenFrameListeners.add(sub);
  return () => {
    desktopScreenFrameListeners.delete(sub);
  };
}

function hasActiveScreenFrameSubscribers(channelId: string): boolean {
  for (const sub of desktopScreenFrameListeners) {
    if (sub.channelIds.has(channelId)) return true;
  }
  return false;
}

export function registerIssuedBridgeToken(rawToken: string, ownerUserId?: string): void {
  const clean = String(rawToken || '').trim();
  if (clean.length < 16) return;
  const id = hashChannelId(clean);
  issuedBridgeTokens.set(id, { createdAt: Date.now(), ownerUserId });
  if (issuedBridgeTokens.size > 1000) {
    const oldest = [...issuedBridgeTokens.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [k] of oldest.slice(0, issuedBridgeTokens.size - 800)) {
      issuedBridgeTokens.delete(k);
    }
  }
}

export function isVerifiedBridgeToken(rawToken: string): boolean {
  const clean = String(rawToken || '').trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_-]{16,128}$/.test(clean)) return false;
  const id = hashChannelId(clean);
  return connections.has(id) || issuedBridgeTokens.has(id);
}

export function getIsolatedBridgeUserId(rawToken: string): string {
  const id = hashChannelId(String(rawToken || '').trim());
  const issued = issuedBridgeTokens.get(id);
  if (issued?.ownerUserId) return issued.ownerUserId;
  return `bridge_${id.slice(0, 16)}`;
}

export function getFreshDesktopFrame(
  candidateTokens: Array<string | undefined | null>,
  maxAgeMs = 1800,
): EphemeralDesktopFrame | null {
  const now = Date.now();
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    const frame = latestDesktopFrames.get(id);
    if (frame && now - frame.receivedAt <= maxAgeMs) {
      return frame;
    }
    if (frame && now - frame.receivedAt > FRAME_TTL_MS) {
      latestDesktopFrames.delete(id);
    }
  }
  return null;
}

export function clearEphemeralDesktopFrame(candidateTokens: Array<string | undefined | null>): void {
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    latestDesktopFrames.delete(id);
  }
}

export function setDesktopFrameStreaming(
  candidateTokens: Array<string | undefined | null>,
  enabled: boolean,
  opts?: { intervalMs?: number; maxWidth?: number; taskId?: string; passive?: boolean },
): boolean {
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    const c = connections.get(id);
    if (c && c.ws.readyState === 1) {
      try {
        if (!enabled && hasActiveScreenFrameSubscribers(id)) {
          // A voice live-eyes session is still watching this Mac screen: downgrade to passive ~1 FPS instead of stopping.
          c.ws.send(
            JSON.stringify({
              type: 'start_frame_stream',
              intervalMs: 1100,
              maxWidth: 720,
              passive: true,
            }),
          );
          return true;
        }
        c.ws.send(
          JSON.stringify({
            type: enabled ? 'start_frame_stream' : 'stop_frame_stream',
            intervalMs: opts?.intervalMs ?? 850,
            maxWidth: opts?.maxWidth ?? 720,
            ...(opts?.taskId ? { taskId: opts.taskId } : {}),
            ...(typeof opts?.passive === 'boolean' ? { passive: opts.passive } : {}),
          }),
        );
        if (!enabled) latestDesktopFrames.delete(id);
        return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

function boundedText(value: unknown, maxLength: number): string {
  return String(value || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function appendDesktopEvent(channelId: string, raw: Record<string, unknown>): void {
  const allowedKinds = new Set(['wechat_message', 'system_notification', 'watch_state']);
  const kind = boundedText(raw.kind, 40);
  if (!allowedKinds.has(kind)) return;
  const stream = eventStreams.get(channelId) || { streamId: crypto.randomBytes(4).toString('hex'), nextCursor: 1, events: [] };
  const cursor = stream.nextCursor++;
  const replyMode = raw.replyMode === 'review_before_send' ? 'review_before_send' : 'observe_only';
  const event: JarvisDesktopEvent = {
    id: `de_${stream.streamId}_${cursor.toString(36)}`,
    cursor,
    kind,
    source: boundedText(raw.source, 40) || 'mac',
    occurredAt: new Date().toISOString(),
    title: boundedText(raw.title, 100) || '贾维斯桌面事件',
    summary: boundedText(raw.summary, 240),
    ...(raw.preview ? { preview: boundedText(raw.preview, 600) } : {}),
    ...(raw.replyDraft ? { replyDraft: boundedText(raw.replyDraft, 240) } : {}),
    replyMode,
  };
  const retentionCutoff = Date.now() - 30 * 60 * 1000;
  stream.events = stream.events.filter((existing) => Date.parse(existing.occurredAt) >= retentionCutoff);
  stream.events.push(event);
  if (stream.events.length > 40) stream.events.splice(0, stream.events.length - 40);
  eventStreams.set(channelId, stream);
}

export function getDesktopRelayEvents(
  candidateTokens: Array<string | undefined | null>,
  afterCursor = 0,
): { connected: boolean; cursor: number; events: JarvisDesktopEvent[] } {
  const ids = resolveCandidateChannelIds(candidateTokens);
  const channelId =
    ids.find((id) => connections.get(id)?.ws.readyState === 1) ||
    ids.find((id) => eventStreams.has(id)) ||
    ids.find((id) => connections.has(id));
  if (!channelId) return { connected: ids.some((id) => connections.has(id)), cursor: 0, events: [] };
  const stream = eventStreams.get(channelId) || { streamId: '', nextCursor: 1, events: [] };
  const conn = connections.get(channelId);
  const retentionCutoff = Date.now() - 30 * 60 * 1000;
  stream.events = stream.events.filter((event) => Date.parse(event.occurredAt) >= retentionCutoff);
  const pending = stream.events.filter((event) => event.cursor > afterCursor);
  const events = pending.slice(0, 20);
  return {
    connected: Boolean(conn && conn.ws.readyState === 1),
    cursor: events.length ? events[events.length - 1].cursor : stream.nextCursor - 1,
    events,
  };
}

function hashChannelId(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex').slice(0, 32);
}

function getRelayHmacSecret(): Buffer {
  return getJarvisDerivedSecret('desktop-relay');
}

export function deriveUserBridgeToken(userId: string): string {
  return crypto
    .createHmac('sha256', getRelayHmacSecret())
    .update(`jarvis-desktop-bridge:${userId}`)
    .digest('hex')
    .slice(0, 40);
}

export function resolveCandidateChannelIds(tokens: Array<string | undefined | null>): string[] {
  const ids: string[] = [];
  for (const t of tokens) {
    const clean = String(t || '').trim();
    if (clean.length >= 16) {
      const id = hashChannelId(clean);
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

export function getDesktopRelayStatus(candidateTokens: Array<string | undefined | null>): {
  connected: boolean;
  version?: string;
  platform?: string;
  realBrowserReady?: boolean;
  ocuReady?: boolean;
  downloadsDir?: string;
  capabilities?: string[];
} {
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    const conn = connections.get(id);
    if (conn && conn.ws.readyState === 1) {
      return {
        connected: true,
        ...conn.meta,
      };
    }
  }
  return { connected: false };
}

/** Forward the newest browser-approved JPEG frame to the paired Mac; the daemon stores it only in memory and expires it. */
export function sendDesktopRelayScreenFrame(candidateTokens: Array<string | undefined | null>, data: string | null): boolean {
  let conn: RelayConnection | undefined;
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    const candidate = connections.get(id);
    if (candidate && candidate.ws.readyState === 1) {
      conn = candidate;
      break;
    }
  }
  if (!conn) return false;
  if (data !== null && (data.length < 100 || data.length > 1_500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data))) return false;
  try {
    conn.ws.send(JSON.stringify(data === null ? { type: 'screen_frame', active: false } : { type: 'screen_frame', active: true, data }));
    return true;
  } catch {
    return false;
  }
}

export async function execDesktopRelayAction(
  candidateTokens: Array<string | undefined | null>,
  action: string,
  args: Record<string, unknown> = {},
  timeoutMs = 30_000,
  opts?: { idempotencyKey?: string; taskId?: string },
): Promise<Record<string, unknown> | null> {
  let conn: RelayConnection | undefined;
  for (const id of resolveCandidateChannelIds(candidateTokens)) {
    const c = connections.get(id);
    if (c && c.ws.readyState === 1) {
      conn = c;
      break;
    }
  }
  if (!conn) return null;

  const reqId = `jr_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  return new Promise<Record<string, unknown>>((resolve) => {
    const timer = setTimeout(() => {
      pendingExecs.delete(reqId);
      resolve({ ok: false, timedOut: true, reqId, error: '本机电脑响应超时，请稍后再试（动作可能仍在执行，切勿盲目重复发送）。' });
    }, timeoutMs);

    pendingExecs.set(reqId, { resolve, timer });
    try {
      conn!.ws.send(
        JSON.stringify({
          type: 'exec',
          reqId,
          action,
          args,
          ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
          ...(opts?.taskId ? { taskId: opts.taskId } : {}),
        }),
      );
    } catch {
      clearTimeout(timer);
      pendingExecs.delete(reqId);
      resolve({ ok: false, error: '无法通过通道发送指令到本机电脑。' });
    }
  });
}

// Reconnect receipt cache: if daemon finished an action while WS was dropping, it replays `exec_result`
// with `idempotencyKey` on reconnect so callers/verifiers can inspect the true final outcome.
const replayedReceipts = new Map<string, { result: Record<string, unknown>; ts: number }>();

export function getReplayedReceipt(idempotencyKey: string): Record<string, unknown> | null {
  const hit = replayedReceipts.get(idempotencyKey);
  return hit ? hit.result : null;
}

export function clearExpiredReplayedReceipts(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [k, v] of replayedReceipts) {
    if (v.ts < cutoff) replayedReceipts.delete(k);
  }
}

export function attachJarvisDesktopRelayWs(wss: WebSocketServer): void {
  const pingInterval = setInterval(() => {
    const now = Date.now();
    for (const [id, conn] of connections) {
      if (conn.ws.readyState !== 1 || now - conn.lastPongAt > 90_000) {
        try {
          conn.ws.terminate();
        } catch {}
        connections.delete(id);
        continue;
      }
      try {
        conn.ws.send(JSON.stringify({ type: 'ping', ts: now }));
      } catch {}
    }
  }, 25_000);
  pingInterval.unref?.();

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    let token = '';
    const authHeader = String(req.headers['authorization'] || '').trim();
    const headerTok = String(req.headers['x-jarvis-bridge-token'] || '').trim();
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (headerTok) {
      token = headerTok;
    }
    if (!token) {
      const protoHeader = String(req.headers['sec-websocket-protocol'] || '');
      for (const part of protoHeader.split(',').map((s) => s.trim())) {
        if (part.startsWith('jarvis-tok.')) {
          token = part.slice('jarvis-tok.'.length).trim();
          break;
        }
      }
    }
    if (!token) {
      try {
        const urlObj = new URL(req.url || '/ws/jarvis-desktop', 'http://localhost');
        token = String(urlObj.searchParams.get('token') || '').trim();
      } catch {}
    }

    if (token.length < 16) {
      try {
        ws.close(4001, 'Missing valid bridge token');
      } catch {}
      return;
    }

    const channelId = hashChannelId(token);
    const prev = connections.get(channelId);
    if (prev && prev.ws !== ws) {
      try {
        prev.ws.close(4002, 'Replaced by newer Mac bridge connection');
      } catch {}
    }

    const entry: RelayConnection = {
      ws,
      channelId,
      connectedAt: Date.now(),
      lastPongAt: Date.now(),
      meta: {
        version: '5.3.0',
        platform: 'darwin',
        realBrowserReady: true,
        downloadsDir: '',
        capabilities: [],
      },
    };
    connections.set(channelId, entry);

    ws.on('message', (raw) => {
      const rawText = String(raw || '{}');
      const byteLen = Buffer.byteLength(rawText, 'utf8');
      // Hard upper bound 25 MB (matches server.ts 50 MB maxPayload while allowing screenshots & books)
      if (byteLen > 25 * 1024 * 1024) return;
      let msg: any;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const msgType = typeof msg.type === 'string' ? msg.type : '';
      // Per-message-type size limits: keep small control frames tight while allowing screenshots & exec_result!
      if (msgType === 'screen_frame_update') {
        if (byteLen > 2 * 1024 * 1024) return;
      } else if (msgType !== 'exec_result') {
        if (byteLen > 64_000) return;
      }
      entry.lastPongAt = Date.now();

      if (msgType === 'screen_frame_update') {
        const data = typeof msg.data === 'string' ? msg.data : '';
        if (data.length >= 100 && data.length <= 1_800_000) {
          const frame: EphemeralDesktopFrame = {
            data,
            mimeType: typeof msg.mimeType === 'string' ? msg.mimeType : 'image/jpeg',
            hash: typeof msg.hash === 'string' ? msg.hash : crypto.createHash('sha1').update(data.slice(0, 4096)).digest('hex').slice(0, 16),
            frontmostApp: typeof msg.frontmostApp === 'string' ? boundedText(msg.frontmostApp, 80) : undefined,
            frontmostWindowTitle: typeof msg.frontmostWindowTitle === 'string' ? boundedText(msg.frontmostWindowTitle, 160) : undefined,
            activeUrl: typeof msg.activeUrl === 'string' ? boundedText(msg.activeUrl, 500) : undefined,
            receivedAt: Date.now(),
          };
          latestDesktopFrames.set(channelId, frame);
          for (const sub of desktopScreenFrameListeners) {
            if (sub.channelIds.has(channelId)) {
              try {
                sub.listener(frame, channelId);
              } catch {}
            }
          }
        }
        return;
      }

      if (msgType === 'human_takeover') {
        const reason = boundedText(msg.reason, 200) || '检测到您移动了鼠标，已立即交还电脑控制权。';
        const ts = typeof msg.ts === 'number' ? msg.ts : Date.now();
        for (const listener of humanTakeoverListeners) {
          try {
            listener({ channelId, reason, ts });
          } catch {}
        }
        return;
      }

      if (msg.type === 'hello') {
        entry.meta = {
          version: String(msg.version || '5.3.0'),
          platform: String(msg.platform || 'darwin'),
          realBrowserReady: Boolean(msg.realBrowserReady),
          ocuReady: Boolean(msg.ocuReady),
          downloadsDir: String(msg.downloadsDir || ''),
          capabilities: Array.isArray(msg.capabilities) ? msg.capabilities : [],
        };
        try {
          ws.send(JSON.stringify({ type: 'hello_ack', ok: true, channelId }));
        } catch {}
        return;
      }

      if (msg.type === 'pong') {
        return;
      }

      if (msg.type === 'desktop_event' && msg.event && typeof msg.event === 'object' && !Array.isArray(msg.event)) {
        appendDesktopEvent(channelId, msg.event as Record<string, unknown>);
        return;
      }

      if (msg.type === 'exec_result' && typeof msg.reqId === 'string') {
        const resultObj =
          msg.result && typeof msg.result === 'object'
            ? (msg.result as Record<string, unknown>)
            : { ok: false, error: '无效的本机执行返回' };
        if (typeof msg.idempotencyKey === 'string' && msg.idempotencyKey) {
          clearExpiredReplayedReceipts();
          replayedReceipts.set(msg.idempotencyKey, { result: resultObj, ts: Date.now() });
        }
        const pending = pendingExecs.get(msg.reqId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingExecs.delete(msg.reqId);
          pending.resolve(resultObj);
        }
      }
    });

    ws.on('close', () => {
      if (connections.get(channelId)?.ws === ws) {
        connections.delete(channelId);
        latestDesktopFrames.delete(channelId);
      }
    });

    ws.on('error', () => {
      if (connections.get(channelId)?.ws === ws) {
        connections.delete(channelId);
      }
    });
  });
}

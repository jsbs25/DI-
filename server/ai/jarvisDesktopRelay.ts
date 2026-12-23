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

const connections = new Map<string, RelayConnection>();
const pendingExecs = new Map<string, PendingExec>();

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
    try {
      const urlObj = new URL(req.url || '/ws/jarvis-desktop', 'http://localhost');
      token = String(urlObj.searchParams.get('token') || '').trim();
    } catch {}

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
        version: '3.1.0',
        platform: 'darwin',
        realBrowserReady: true,
        downloadsDir: '',
        capabilities: [],
      },
    };
    connections.set(channelId, entry);

    ws.on('message', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw || '{}'));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      entry.lastPongAt = Date.now();

      if (msg.type === 'hello') {
        entry.meta = {
          version: String(msg.version || '3.1.0'),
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
      }
    });

    ws.on('error', () => {
      if (connections.get(channelId)?.ws === ws) {
        connections.delete(channelId);
      }
    });
  });
}

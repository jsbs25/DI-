/**
 * Jarvis macOS Local Desktop Control Bridge Hub
 *
 * Manages authenticated WebSocket connections from the user's macOS companion
 * daemon (or Electron desktop app) at `/ws/desktop-bridge`.
 *
 * Security:
 * - Short-lived cryptographically random pairing tokens bound to a single userId
 * - Constant-time token verification
 * - Strict user isolation (commands from user A only reach user A's Mac)
 * - Instant emergency stop broadcast that aborts any queued local input
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { WebSocket, WebSocketServer } from 'ws';

export interface DesktopBridgeNodeInfo {
  userId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  arch: string;
  screenWidth: number;
  screenHeight: number;
  scaleFactor: number;
  frontmostApp?: string;
  frontmostTitle?: string;
  permissions: {
    screenRecording: boolean;
    accessibility: boolean;
  };
  connectedAt: number;
  lastHeartbeatAt: number;
  online: boolean;
}

export interface DesktopScreenshotFrame {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  frontmostApp?: string;
  frontmostTitle?: string;
  capturedAt: number;
}

export interface DesktopCommandResult {
  ok: boolean;
  data?: Record<string, unknown>;
  screenshot?: DesktopScreenshotFrame;
  error?: string;
  durationMs: number;
}

interface PairingTokenEntry {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

interface ConnectedNode extends DesktopBridgeNodeInfo {
  ws: WebSocket;
}

interface PendingRpc {
  userId: string;
  startedAt: number;
  resolve: (res: DesktopCommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

const PAIRING_TTL_MS = 15 * 60 * 1000;
const HEARTBEAT_STALE_MS = 45_000;

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

class DesktopBridgeHub {
  private pairingTokens = new Map<string, PairingTokenEntry>();
  private nodesByUser = new Map<string, ConnectedNode>();
  private latestFrameByUser = new Map<string, DesktopScreenshotFrame>();
  private pendingRpcs = new Map<string, PendingRpc>();
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
    const sweep = setInterval(() => this.sweepExpired(), 30_000);
    sweep.unref?.();
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [k, entry] of this.pairingTokens.entries()) {
      if (now > entry.expiresAt) {
        this.pairingTokens.delete(k);
      }
    }
    for (const [uid, node] of this.nodesByUser.entries()) {
      if (now - node.lastHeartbeatAt > HEARTBEAT_STALE_MS * 2) {
        try {
          node.ws.close(1001, 'Heartbeat timeout');
        } catch {}
        this.nodesByUser.delete(uid);
        this.emitNodeStatus(uid);
      }
    }
  }

  public createPairingToken(userId: string): { token: string; expiresAt: number } {
    const token = `jvs_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashToken(token);
    const now = Date.now();
    const expiresAt = now + PAIRING_TTL_MS;
    this.pairingTokens.set(tokenHash, {
      tokenHash,
      userId,
      createdAt: now,
      expiresAt,
    });
    return { token, expiresAt };
  }

  private verifyToken(rawToken: string): PairingTokenEntry | null {
    const clean = String(rawToken || '').trim();
    if (!clean || clean.length < 20) return null;
    const h = hashToken(clean);
    const now = Date.now();
    for (const entry of this.pairingTokens.values()) {
      if (timingSafeEqualHex(entry.tokenHash, h)) {
        if (now > entry.expiresAt) {
          this.pairingTokens.delete(entry.tokenHash);
          return null;
        }
        return entry;
      }
    }
    return null;
  }

  public getNodeStatus(userId: string): DesktopBridgeNodeInfo | null {
    const node = this.nodesByUser.get(userId);
    if (!node) return null;
    const isAlive = node.ws.readyState === 1;
    if (!isAlive) return null;
    const { ws: _ws, ...info } = node;
    return { ...info, online: true };
  }

  public getLatestFrame(userId: string): DesktopScreenshotFrame | null {
    return this.latestFrameByUser.get(userId) || null;
  }

  public isMacConnected(userId: string): boolean {
    const node = this.nodesByUser.get(userId);
    return Boolean(node && node.ws.readyState === 1);
  }

  public onStatusChange(userId: string, listener: (info: DesktopBridgeNodeInfo | null) => void): () => void {
    const ev = `status:${userId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  public onFrame(userId: string, listener: (frame: DesktopScreenshotFrame) => void): () => void {
    const ev = `frame:${userId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  private emitNodeStatus(userId: string): void {
    this.emitter.emit(`status:${userId}`, this.getNodeStatus(userId));
  }

  public attachWs(wss: WebSocketServer): void {
    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      let authedUserId: string | null = null;
      const urlObj = new URL(req.url || '/ws/desktop-bridge', 'http://localhost');
      const queryToken = urlObj.searchParams.get('token') || '';
      const headerAuth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const initialEntry = this.verifyToken(queryToken || headerAuth);

      const authTimeout = setTimeout(() => {
        if (!authedUserId) {
          try {
            ws.close(4001, 'Authentication timeout');
          } catch {}
        }
      }, 10_000);

      const registerNode = (userId: string, meta: Record<string, unknown>) => {
        authedUserId = userId;
        clearTimeout(authTimeout);
        const existing = this.nodesByUser.get(userId);
        if (existing && existing.ws !== ws) {
          try {
            existing.ws.close(1000, 'Replaced by newer Mac connection');
          } catch {}
        }
        const now = Date.now();
        const node: ConnectedNode = {
          ws,
          userId,
          deviceId: String(meta.deviceId || `mac_${crypto.randomBytes(4).toString('hex')}`),
          deviceName: String(meta.deviceName || 'MacBook').slice(0, 80),
          platform: String(meta.platform || 'darwin'),
          arch: String(meta.arch || 'arm64'),
          screenWidth: Number(meta.screenWidth) || 1440,
          screenHeight: Number(meta.screenHeight) || 900,
          scaleFactor: Number(meta.scaleFactor) || 2,
          frontmostApp: typeof meta.frontmostApp === 'string' ? meta.frontmostApp : undefined,
          frontmostTitle: typeof meta.frontmostTitle === 'string' ? meta.frontmostTitle : undefined,
          permissions: {
            screenRecording: Boolean((meta.permissions as any)?.screenRecording ?? true),
            accessibility: Boolean((meta.permissions as any)?.accessibility ?? true),
          },
          connectedAt: now,
          lastHeartbeatAt: now,
          online: true,
        };
        this.nodesByUser.set(userId, node);
        try {
          ws.send(JSON.stringify({ type: 'paired_ok', userId, deviceId: node.deviceId }));
        } catch {}
        this.emitNodeStatus(userId);
      };

      if (initialEntry) {
        registerNode(initialEntry.userId, {});
      }

      ws.on('message', (rawBuf) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(rawBuf));
        } catch {
          return;
        }
        const msgType = String(msg.type || '');

        if (msgType === 'hello') {
          const entry = initialEntry || this.verifyToken(String(msg.token || ''));
          if (!entry) {
            try {
              ws.send(JSON.stringify({ type: 'auth_error', error: '配对码无效或已过期，请在网页端重新生成。' }));
              ws.close(4003, 'Invalid pairing token');
            } catch {}
            return;
          }
          registerNode(entry.userId, msg);
          return;
        }

        if (!authedUserId) {
          try {
            ws.close(4001, 'Unauthenticated');
          } catch {}
          return;
        }

        const node = this.nodesByUser.get(authedUserId);
        if (node) {
          node.lastHeartbeatAt = Date.now();
          if (typeof msg.frontmostApp === 'string') node.frontmostApp = msg.frontmostApp;
          if (typeof msg.frontmostTitle === 'string') node.frontmostTitle = msg.frontmostTitle;
          if (typeof msg.screenWidth === 'number' && msg.screenWidth > 0) node.screenWidth = msg.screenWidth;
          if (typeof msg.screenHeight === 'number' && msg.screenHeight > 0) node.screenHeight = msg.screenHeight;
        }

        if (msgType === 'heartbeat') {
          try {
            ws.send(JSON.stringify({ type: 'heartbeat_ack', ts: Date.now() }));
          } catch {}
          return;
        }

        if (msgType === 'frame' && typeof msg.imageBase64 === 'string' && msg.imageBase64.length > 64) {
          const frame: DesktopScreenshotFrame = {
            imageBase64: msg.imageBase64,
            mimeType: msg.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
            width: Number(msg.width) || node?.screenWidth || 1440,
            height: Number(msg.height) || node?.screenHeight || 900,
            frontmostApp: typeof msg.frontmostApp === 'string' ? msg.frontmostApp : node?.frontmostApp,
            frontmostTitle: typeof msg.frontmostTitle === 'string' ? msg.frontmostTitle : node?.frontmostTitle,
            capturedAt: Date.now(),
          };
          this.latestFrameByUser.set(authedUserId, frame);
          this.emitter.emit(`frame:${authedUserId}`, frame);
          return;
        }

        if (msgType === 'rpc_result' && typeof msg.requestId === 'string') {
          const pending = this.pendingRpcs.get(msg.requestId);
          if (!pending || pending.userId !== authedUserId) return;
          this.pendingRpcs.delete(msg.requestId);
          clearTimeout(pending.timer);
          const rawShot = msg.screenshot as Record<string, unknown> | undefined;
          let screenshot: DesktopScreenshotFrame | undefined;
          if (rawShot && typeof rawShot.imageBase64 === 'string' && rawShot.imageBase64.length > 64) {
            screenshot = {
              imageBase64: rawShot.imageBase64,
              mimeType: rawShot.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
              width: Number(rawShot.width) || node?.screenWidth || 1440,
              height: Number(rawShot.height) || node?.screenHeight || 900,
              frontmostApp: typeof rawShot.frontmostApp === 'string' ? rawShot.frontmostApp : node?.frontmostApp,
              frontmostTitle: typeof rawShot.frontmostTitle === 'string' ? rawShot.frontmostTitle : node?.frontmostTitle,
              capturedAt: Date.now(),
            };
            this.latestFrameByUser.set(authedUserId, screenshot);
            this.emitter.emit(`frame:${authedUserId}`, screenshot);
          }
          pending.resolve({
            ok: Boolean(msg.ok),
            data: (msg.data as Record<string, unknown>) || undefined,
            screenshot,
            error: typeof msg.error === 'string' ? msg.error : undefined,
            durationMs: Date.now() - pending.startedAt,
          });
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        if (authedUserId) {
          const current = this.nodesByUser.get(authedUserId);
          if (current && current.ws === ws) {
            this.nodesByUser.delete(authedUserId);
            this.emitNodeStatus(authedUserId);
          }
          for (const [reqId, pending] of this.pendingRpcs.entries()) {
            if (pending.userId === authedUserId) {
              this.pendingRpcs.delete(reqId);
              clearTimeout(pending.timer);
              pending.resolve({
                ok: false,
                error: 'Mac 本机控制连接已断开',
                durationMs: Date.now() - pending.startedAt,
              });
            }
          }
        }
      });
    });
  }

  public async sendCommand(
    userId: string,
    action: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 22_000,
  ): Promise<DesktopCommandResult> {
    const startedAt = Date.now();
    const node = this.nodesByUser.get(userId);
    if (!node || node.ws.readyState !== 1) {
      return {
        ok: false,
        error: 'Mac 伴侣控制端尚未连接。请在右侧「电脑接管控制台」点击「连接我的 Mac」运行一键接入命令。',
        durationMs: 0,
      };
    }

    const requestId = `dcmd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    return new Promise<DesktopCommandResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingRpcs.has(requestId)) {
          this.pendingRpcs.delete(requestId);
          resolve({
            ok: false,
            error: `Mac 本机动作「${action}」响应超时（${timeoutMs}ms）`,
            durationMs: Date.now() - startedAt,
          });
        }
      }, timeoutMs);

      this.pendingRpcs.set(requestId, { userId, startedAt, resolve, timer });
      try {
        node.ws.send(
          JSON.stringify({
            type: 'rpc_call',
            requestId,
            action,
            payload,
          }),
        );
      } catch (err) {
        this.pendingRpcs.delete(requestId);
        clearTimeout(timer);
        resolve({
          ok: false,
          error: err instanceof Error ? err.message : '发送指令到 Mac 失败',
          durationMs: Date.now() - startedAt,
        });
      }
    });
  }

  public emergencyStop(userId: string): boolean {
    const node = this.nodesByUser.get(userId);
    for (const [reqId, pending] of this.pendingRpcs.entries()) {
      if (pending.userId === userId) {
        this.pendingRpcs.delete(reqId);
        clearTimeout(pending.timer);
        pending.resolve({
          ok: false,
          error: '已触发急停接管，动作立即终止。',
          durationMs: Date.now() - pending.startedAt,
        });
      }
    }
    if (!node || node.ws.readyState !== 1) return false;
    try {
      node.ws.send(JSON.stringify({ type: 'emergency_stop', ts: Date.now() }));
      return true;
    } catch {
      return false;
    }
  }

  public disconnectUserMac(userId: string): boolean {
    const node = this.nodesByUser.get(userId);
    if (!node) return false;
    try {
      node.ws.close(1000, 'Disconnected by user');
    } catch {}
    this.nodesByUser.delete(userId);
    this.emitNodeStatus(userId);
    return true;
  }
}

export const desktopBridgeHub = new DesktopBridgeHub();

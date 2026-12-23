import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage } from "node:http";
import type { Express, Request, Response } from "express";
import type { WebSocket, WebSocketServer } from "ws";
import { DatabaseSync } from "node:sqlite";
import {
  parseDeviceEvidence,
  parseDeviceHello,
  type DeviceCapability,
  type DeviceCommand,
  type DeviceCommandReceipt,
  type DeviceHello,
} from "../../packages/one-device-agent/src/protocol.ts";

const PAIRING_TTL_MS = 5 * 60 * 1000;
const DEVICE_COMMAND_TTL_MS = 60 * 1000;
const MAX_WS_MESSAGE_BYTES = 128 * 1024;
const DEVICE_TOKEN_BYTES = 32;

export interface DeviceAgentUser {
  id?: string;
}
export interface DeviceAgentRouteDeps {
  getAuthUser?: (req: Request) => DeviceAgentUser | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  registry?: DeviceAgentRegistry;
}

export interface RegisteredDevice {
  deviceId: string;
  ownerUserId: string;
  deviceName: string;
  platform: string;
  deviceClass: string;
  appVersion: string;
  protocolVersion: string;
  capabilities: DeviceCapability[];
  status: "online" | "offline" | "revoked";
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function timingSafeHashEquals(expectedHex: string, suppliedHex: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHex) || !/^[a-f0-9]{64}$/i.test(suppliedHex)) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const supplied = Buffer.from(suppliedHex, "hex");
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}
function parseCapabilities(raw: string): DeviceCapability[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value as DeviceCapability[] : [];
  } catch {
    return [];
  }
}
function isBoundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function safeJsonSize(value: unknown): number {
  try { return Buffer.byteLength(JSON.stringify(value), "utf8"); } catch { return Number.MAX_SAFE_INTEGER; }
}

export class DeviceAgentRegistry {
  private readonly db: DatabaseSync;

  constructor(databasePath?: string) {
    const filePath = databasePath || process.env.EARTH_ONE_AI_DB_FILE ||
      path.join(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), "server_data"), "one_ai.db");
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS one_device_agent_pairing (
        code_hash TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        consumed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_one_device_agent_pairing_expiry
        ON one_device_agent_pairing(expires_at, consumed_at);

      CREATE TABLE IF NOT EXISTS one_device_agent_devices (
        device_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        platform TEXT NOT NULL,
        device_class TEXT NOT NULL,
        app_version TEXT NOT NULL,
        protocol_version TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        credential_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'paired',
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_one_device_agent_credential
        ON one_device_agent_devices(credential_hash);
      CREATE INDEX IF NOT EXISTS idx_one_device_agent_owner
        ON one_device_agent_devices(owner_user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS one_device_agent_receipts (
        command_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        owner_user_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_one_device_agent_receipts_owner
        ON one_device_agent_receipts(owner_user_id, created_at DESC);
    `);
  }

  issuePairingChallenge(ownerUserId: string, now = Date.now()): { code: string; expiresAt: string } {
    if (!ownerUserId || ownerUserId.length > 200) throw new Error("Authenticated owner identity is required.");
    const code = crypto.randomBytes(24).toString("base64url");
    const expiresAt = now + PAIRING_TTL_MS;
    this.db.prepare(
      "INSERT INTO one_device_agent_pairing(code_hash, owner_user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    ).run(sha256(code), ownerUserId, expiresAt, now);
    this.db.prepare("DELETE FROM one_device_agent_pairing WHERE expires_at < ? OR consumed_at IS NOT NULL").run(now - 60_000);
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  pairDevice(
    code: string,
    hello: DeviceHello,
    credentialToken: string,
    now = Date.now(),
  ): { ok: true; ownerUserId: string } | { ok: false; reason: "invalid_or_expired_code" | "device_id_in_use" } {
    if (!isBoundedText(code, 256) || !isBoundedText(credentialToken, 256) || !parseDeviceHello(hello)) {
      return { ok: false, reason: "invalid_or_expired_code" };
    }
    const codeHash = sha256(code);
    try {
      this.db.exec("BEGIN IMMEDIATE");
      const challenge = this.db.prepare(
        "SELECT owner_user_id, expires_at, consumed_at FROM one_device_agent_pairing WHERE code_hash = ?",
      ).get(codeHash) as { owner_user_id: string; expires_at: number; consumed_at: number | null } | undefined;
      if (!challenge || challenge.consumed_at !== null || challenge.expires_at <= now) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: "invalid_or_expired_code" };
      }
      this.db.prepare("UPDATE one_device_agent_pairing SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL")
        .run(now, codeHash);
      const timestamp = new Date(now).toISOString();
      this.db.prepare(`
        INSERT INTO one_device_agent_devices
          (device_id, owner_user_id, device_name, platform, device_class, app_version,
           protocol_version, capabilities_json, credential_hash, status, last_seen_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paired', ?, ?, ?)
      `).run(
        hello.deviceId, challenge.owner_user_id, hello.deviceName, hello.platform, hello.deviceClass,
        hello.appVersion, hello.protocolVersion, JSON.stringify(hello.capabilities),
        sha256(credentialToken), timestamp, timestamp, timestamp,
      );
      this.db.exec("COMMIT");
      return { ok: true, ownerUserId: challenge.owner_user_id };
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch {}
      const message = error instanceof Error ? error.message : "";
      if (/UNIQUE|PRIMARY KEY/i.test(message)) return { ok: false, reason: "device_id_in_use" };
      throw error;
    }
  }

  authenticateDevice(deviceId: string, credentialToken: string): { ownerUserId: string } | null {
    if (!isBoundedText(deviceId, 128) || !isBoundedText(credentialToken, 256)) return null;
    const row = this.db.prepare(
      "SELECT owner_user_id, credential_hash, revoked_at FROM one_device_agent_devices WHERE device_id = ?",
    ).get(deviceId) as { owner_user_id: string; credential_hash: string; revoked_at: string | null } | undefined;
    if (!row || row.revoked_at || !timingSafeHashEquals(row.credential_hash, sha256(credentialToken))) return null;
    return { ownerUserId: row.owner_user_id };
  }

  updateDeviceHello(deviceId: string, ownerUserId: string, hello: DeviceHello, now = Date.now()): boolean {
    if (!parseDeviceHello(hello) || hello.deviceId !== deviceId) return false;
    const result = this.db.prepare(`
      UPDATE one_device_agent_devices
      SET device_name = ?, platform = ?, device_class = ?, app_version = ?,
          protocol_version = ?, capabilities_json = ?, last_seen_at = ?, status = 'paired', updated_at = ?
      WHERE device_id = ? AND owner_user_id = ? AND revoked_at IS NULL
    `).run(
      hello.deviceName, hello.platform, hello.deviceClass, hello.appVersion, hello.protocolVersion,
      JSON.stringify(hello.capabilities), new Date(now).toISOString(), new Date(now).toISOString(),
      deviceId, ownerUserId,
    );
    return Number(result.changes) === 1;
  }

  heartbeat(deviceId: string, ownerUserId: string, now = Date.now()): boolean {
    const timestamp = new Date(now).toISOString();
    const result = this.db.prepare(
      "UPDATE one_device_agent_devices SET last_seen_at = ?, updated_at = ? WHERE device_id = ? AND owner_user_id = ? AND revoked_at IS NULL",
    ).run(timestamp, timestamp, deviceId, ownerUserId);
    return Number(result.changes) === 1;
  }

  getDeviceForOwner(deviceId: string, ownerUserId: string): RegisteredDevice | null {
    const row = this.db.prepare(
      "SELECT * FROM one_device_agent_devices WHERE device_id = ? AND owner_user_id = ?",
    ).get(deviceId, ownerUserId) as any;
    return row ? this.toRegisteredDevice(row, false) : null;
  }

  listDevices(ownerUserId: string, onlineDeviceIds: Set<string> = new Set()): RegisteredDevice[] {
    const rows = this.db.prepare(
      "SELECT * FROM one_device_agent_devices WHERE owner_user_id = ? ORDER BY created_at DESC",
    ).all(ownerUserId) as any[];
    return rows.map((row) => this.toRegisteredDevice(row, onlineDeviceIds.has(String(row.device_id))));
  }

  revokeDevice(deviceId: string, ownerUserId: string, now = Date.now()): boolean {
    const timestamp = new Date(now).toISOString();
    const result = this.db.prepare(`
      UPDATE one_device_agent_devices
      SET revoked_at = ?, status = 'revoked', updated_at = ?
      WHERE device_id = ? AND owner_user_id = ? AND revoked_at IS NULL
    `).run(timestamp, timestamp, deviceId, ownerUserId);
    return Number(result.changes) === 1;
  }

  recordReceipt(ownerUserId: string, receipt: DeviceCommandReceipt): void {
    if (!receipt || safeJsonSize(receipt) > 32 * 1024) throw new Error("Device receipt is invalid or too large.");
    this.db.prepare(`
      INSERT INTO one_device_agent_receipts
        (command_id, device_id, owner_user_id, task_id, idempotency_key, status, receipt_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(command_id) DO UPDATE SET
        status = excluded.status, receipt_json = excluded.receipt_json, created_at = excluded.created_at
    `).run(
      receipt.commandId, receipt.deviceId, ownerUserId, receipt.taskId, receipt.idempotencyKey,
      receipt.status, JSON.stringify(receipt), new Date().toISOString(),
    );
  }

  private toRegisteredDevice(row: any, online: boolean): RegisteredDevice {
    return {
      deviceId: String(row.device_id),
      ownerUserId: String(row.owner_user_id),
      deviceName: String(row.device_name),
      platform: String(row.platform),
      deviceClass: String(row.device_class),
      appVersion: String(row.app_version),
      protocolVersion: String(row.protocol_version),
      capabilities: parseCapabilities(String(row.capabilities_json || "[]")),
      status: row.revoked_at ? "revoked" : (online ? "online" : "offline"),
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}

interface LiveDeviceConnection {
  ws: WebSocket;
  deviceId: string;
  ownerUserId: string;
  connectedAt: number;
  lastHeartbeatAt: number;
}
const DEVICE_HEARTBEAT_INTERVAL_MS = 25_000;
const DEVICE_HEARTBEAT_TIMEOUT_MS = 90_000;
const liveConnections = new Map<string, LiveDeviceConnection>();
const pendingCommands = new Map<string, {
  resolve: (receipt: DeviceCommandReceipt | null) => void;
  timer: ReturnType<typeof setTimeout>;
  taskId: string;
  capabilityId: string;
}>();
const inFlightCommandDispatches = new Map<string, {
  fingerprint: string;
  promise: Promise<DeviceCommandReceipt | null>;
}>();
let sharedRegistry: DeviceAgentRegistry | null = null;
let sharedRegistryPath = "";

export function getSharedDeviceAgentRegistry(): DeviceAgentRegistry {
  const expectedPath = process.env.EARTH_ONE_AI_DB_FILE ||
    path.join(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), "server_data"), "one_ai.db");
  if (!sharedRegistry || sharedRegistryPath !== expectedPath) {
    sharedRegistry = new DeviceAgentRegistry(expectedPath);
    sharedRegistryPath = expectedPath;
  }
  return sharedRegistry;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): boolean {
  if (ws.readyState !== 1) return false;
  try { ws.send(JSON.stringify(payload)); return true; } catch { return false; }
}

function parseReceipt(value: unknown, deviceId: string): DeviceCommandReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const statuses = new Set(["completed_verified", "completed_unverified", "failed", "needs_approval", "blocked", "unsupported", "expired"]);
  if (raw.type !== "device_command_receipt" || raw.deviceId !== deviceId ||
      !isBoundedText(raw.commandId, 128) || !isBoundedText(raw.taskId, 128) ||
      !isBoundedText(raw.idempotencyKey, 160) || !isBoundedText(raw.capabilityId, 100) ||
      !statuses.has(String(raw.status)) || !isBoundedText(raw.startedAt, 64) ||
      !isBoundedText(raw.finishedAt, 64) || !isBoundedText(raw.summary, 400) ||
      typeof raw.verified !== "boolean" || !Array.isArray(raw.evidence) || raw.evidence.length > 20) return null;
  const evidence = raw.evidence.map(parseDeviceEvidence).filter((item) => item !== null);
  if (evidence.length !== raw.evidence.length) return null;
  if (raw.status === "completed_verified" && (raw.verified !== true || evidence.length === 0)) return null;
  if (raw.status !== "completed_verified" && raw.verified === true) return null;

  // A remote agent's own assertion is not a server-side verification.
  // Until the gateway has a platform-specific independent verifier, keep it unverified.
  if (raw.status === "completed_verified") {
    return {
      ...(raw as unknown as DeviceCommandReceipt),
      status: "completed_unverified",
      verified: false,
      summary: `设备报告操作完成；ONE 网关尚未独立核验最终状态。原始回执：${String(raw.summary).slice(0, 240)}`,
    };
  }
  return raw as unknown as DeviceCommandReceipt;
}

export function isDeviceOnline(deviceId: string): boolean {
  const connection = liveConnections.get(deviceId);
  return Boolean(
    connection &&
    connection.ws.readyState === 1 &&
    Date.now() - connection.lastHeartbeatAt <= DEVICE_HEARTBEAT_TIMEOUT_MS,
  );
}

/** True only for the authenticated owner and a live paired node. */
export function hasOnlineOwnerDeviceAgent(ownerUserId: string): boolean {
  if (!ownerUserId) return false;
  const devices = getSharedDeviceAgentRegistry().listDevices(ownerUserId);
  return devices.some((device) =>
    device.status !== "revoked" &&
    isDeviceOnline(device.deviceId),
  );
}

/**
 * Select an online device for a narrow legacy JARVIS action. Existing Mac relay
 * remains preferred by the caller; this is an additive fallback only.
 */
export async function dispatchOwnerDeviceAgentAction(
  ownerUserId: string,
  action: string,
  args: Record<string, unknown>,
  timeoutMs = 30_000,
  opts?: { idempotencyKey?: string; taskId?: string; deviceId?: string },
): Promise<Record<string, unknown> | null> {
  if (!ownerUserId || !/^[a-zA-Z0-9._:-]{2,200}$/.test(ownerUserId)) return null;
  if (!/^[a-z][a-z0-9_]{1,80}$/.test(action)) return null;
  if (safeJsonSize(args) > 64 * 1024) return { ok: false, error: "设备命令参数超出限制。" };

  const capabilityAliases: Record<string, string[]> = {
    check_app: ["mac.check_app", "android.check_app"],
    open_app: ["mac.open_app", "android.open_app"],
    open_url: ["mac.open_url", "android.open_url"],
    real_browser_search: ["mac.real_browser_search", "android.real_browser_search"],
    system_diagnostics: ["mac.system_diagnostics", "android.device_info"],
    find_files: ["mac.find_files"],
  };
  const acceptedIds = capabilityAliases[action] || [];
  if (acceptedIds.length === 0) return null;

  const registry = getSharedDeviceAgentRegistry();
  const devices = registry.listDevices(ownerUserId).filter((device) =>
    device.status !== "revoked" &&
    (!opts?.deviceId || opts.deviceId === device.deviceId) &&
    isDeviceOnline(device.deviceId),
  );
  const candidates = devices
    .map((device) => ({
      device,
      capability: device.capabilities.find((item) => acceptedIds.includes(item.id)),
    }))
    .filter((entry) => Boolean(entry.capability))
    .sort((a, b) => Date.parse(b.device.lastSeenAt || "") - Date.parse(a.device.lastSeenAt || ""));

  const selected = candidates[0];
  if (!selected?.capability) return null;
  const capability = selected.capability;
  if (capability.status !== "ready") {
    return { ok: false, unsupported: true, error: "已配对设备未声明当前动作可用。" };
  }
  if (capability.permission.state !== "granted" && capability.permission.state !== "not_required") {
    return { ok: false, blockedByPermission: true, error: "设备的操作系统权限尚未授予。" };
  }
  if (capability.risk === "high" || capability.risk === "critical" || capability.requiresApproval) {
    return { ok: false, needsApproval: true, error: "该设备能力需要单独的逐命令授权流程，当前未执行。" };
  }

  const now = Date.now();
  const command: DeviceCommand = {
    type: "device_command",
    commandId: `cmd_${crypto.randomUUID()}`,
    taskId: isBoundedText(opts?.taskId, 128) ? String(opts?.taskId) : `task_${crypto.randomUUID()}`,
    idempotencyKey: isBoundedText(opts?.idempotencyKey, 160) ? String(opts?.idempotencyKey) : `idem_${crypto.randomUUID()}`,
    deviceId: selected.device.deviceId,
    capabilityId: capability.id,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + Math.max(10_000, Math.min(timeoutMs, DEVICE_COMMAND_TTL_MS))).toISOString(),
    args,
  };
  const receipt = await dispatchDeviceCommand(selected.device.deviceId, command, timeoutMs);
  if (!receipt) {
    return {
      ok: false,
      timedOut: true,
      deviceId: selected.device.deviceId,
      error: "设备已连接但未返回执行回执；请检查设备状态后再决定是否重试。",
    };
  }

  const summary = receipt.summary || "设备已返回命令回执。";
  if (receipt.status === "completed_verified" && receipt.verified) {
    return { ok: true, verified: true, summary, deviceId: selected.device.deviceId, deviceReceiptStatus: receipt.status };
  }
  if (receipt.status === "completed_unverified") {
    return {
      ok: true,
      verified: false,
      needsHumanVerification: true,
      summary,
      deviceId: selected.device.deviceId,
      deviceReceiptStatus: receipt.status,
    };
  }
  return {
    ok: false,
    verified: false,
    needsHumanVerification: receipt.status === "needs_approval",
    summary,
    error: summary,
    deviceId: selected.device.deviceId,
    deviceReceiptStatus: receipt.status,
  };
}

export async function dispatchDeviceCommand(
  deviceId: string,
  command: DeviceCommand,
  timeoutMs = 45_000,
): Promise<DeviceCommandReceipt | null> {
  const connection = liveConnections.get(deviceId);
  if (!connection || !isDeviceOnline(deviceId)) return null;
  const dispatchKey = `${deviceId}:${command.idempotencyKey}`;
  const fingerprint = sha256(JSON.stringify({
    taskId: command.taskId,
    capabilityId: command.capabilityId,
    args: command.args,
  }));
  const active = inFlightCommandDispatches.get(dispatchKey);
  if (active) return active.fingerprint === fingerprint ? active.promise : null;

  const pending = new Promise<DeviceCommandReceipt | null>((resolve) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(dispatchKey);
      resolve(null);
    }, timeoutMs);
    pendingCommands.set(dispatchKey, {
      resolve,
      timer,
      taskId: command.taskId,
      capabilityId: command.capabilityId,
    });
    if (!sendJson(connection.ws, command as unknown as Record<string, unknown>)) {
      clearTimeout(timer);
      pendingCommands.delete(dispatchKey);
      resolve(null);
    }
  });
  const tracked = pending.finally(() => {
    if (inFlightCommandDispatches.get(dispatchKey)?.promise === tracked) {
      inFlightCommandDispatches.delete(dispatchKey);
    }
  });
  inFlightCommandDispatches.set(dispatchKey, { fingerprint, promise: tracked });
  return tracked;
}

export function attachOneDeviceAgentWs(wss: WebSocketServer, registry = getSharedDeviceAgentRegistry()): void {
  const heartbeatMonitor = setInterval(() => {
    const now = Date.now();
    for (const [deviceId, connection] of liveConnections) {
      if (connection.ws.readyState !== 1 || now - connection.lastHeartbeatAt > DEVICE_HEARTBEAT_TIMEOUT_MS) {
        liveConnections.delete(deviceId);
        try { connection.ws.close(4010, "Device heartbeat timed out"); } catch {}
        continue;
      }
      sendJson(connection.ws, { type: "device_ping", sentAt: new Date(now).toISOString() });
    }
  }, DEVICE_HEARTBEAT_INTERVAL_MS);
  heartbeatMonitor.unref?.();

  wss.on("connection", (ws: WebSocket, _req: IncomingMessage) => {
    let connection: LiveDeviceConnection | null = null;
    const authTimer = setTimeout(() => {
      if (!connection) {
        try { ws.close(4001, "Device authentication required"); } catch {}
      }
    }, 20_000);
    authTimer.unref?.();

    const detach = () => {
      clearTimeout(authTimer);
      if (connection && liveConnections.get(connection.deviceId)?.ws === ws) {
        liveConnections.delete(connection.deviceId);
      }
    };

    ws.on("message", (raw) => {
      const text = typeof raw === "string" ? raw : raw.toString();
      if (Buffer.byteLength(text, "utf8") > MAX_WS_MESSAGE_BYTES) {
        try { ws.close(4009, "Message too large"); } catch {}
        return;
      }
      let message: any;
      try { message = JSON.parse(text); } catch { return; }
      if (!message || typeof message !== "object" || Array.isArray(message)) return;

      if (!connection) {
        if (message.type === "device_pair") {
          const hello = parseDeviceHello(message.device);
          const challenge = String(message.challenge || "");
          if (!hello || !isBoundedText(challenge, 256)) {
            try { ws.close(4002, "Invalid pairing request"); } catch {}
            return;
          }
          const credential = crypto.randomBytes(DEVICE_TOKEN_BYTES).toString("base64url");
          let paired: ReturnType<DeviceAgentRegistry["pairDevice"]>;
          try { paired = registry.pairDevice(challenge, hello, credential); }
          catch {
            try { ws.close(4003, "Pairing failed"); } catch {}
            return;
          }
          if (!paired.ok) {
            try { ws.close(4004, paired.reason); } catch {}
            return;
          }
          connection = { ws, deviceId: hello.deviceId, ownerUserId: paired.ownerUserId, connectedAt: Date.now(), lastHeartbeatAt: Date.now() };
          const old = liveConnections.get(connection.deviceId);
          if (old && old.ws !== ws) {
            try { old.ws.close(4005, "Replaced by a newer device connection"); } catch {}
          }
          liveConnections.set(connection.deviceId, connection);
          registry.heartbeat(connection.deviceId, connection.ownerUserId);
          clearTimeout(authTimer);
          sendJson(ws, {
            type: "device_paired",
            deviceId: connection.deviceId,
            credential,
            pairedAt: new Date().toISOString(),
            credentialMustBeStoredSecurely: true,
          });
          return;
        }

        if (message.type === "device_auth") {
          const deviceId = String(message.deviceId || "");
          const credential = String(message.credential || "");
          const auth = registry.authenticateDevice(deviceId, credential);
          if (!auth) {
            try { ws.close(4006, "Device authentication failed"); } catch {}
            return;
          }
          connection = { ws, deviceId, ownerUserId: auth.ownerUserId, connectedAt: Date.now(), lastHeartbeatAt: Date.now() };
          const old = liveConnections.get(deviceId);
          if (old && old.ws !== ws) {
            try { old.ws.close(4005, "Replaced by a newer device connection"); } catch {}
          }
          liveConnections.set(deviceId, connection);
          registry.heartbeat(deviceId, auth.ownerUserId);
          clearTimeout(authTimer);
          sendJson(ws, { type: "device_auth_ack", ok: true, deviceId, connectedAt: new Date().toISOString() });
          return;
        }

        try { ws.close(4001, "Pair or authenticate first"); } catch {}
        return;
      }

      if (message.deviceId !== undefined && message.deviceId !== connection.deviceId) {
        try { ws.close(4007, "Device identity mismatch"); } catch {}
        return;
      }

      if (message.type === "device_heartbeat" || message.type === "device_pong") {
        connection.lastHeartbeatAt = Date.now();
        registry.heartbeat(connection.deviceId, connection.ownerUserId);
        sendJson(ws, { type: "device_heartbeat_ack", deviceId: connection.deviceId, receivedAt: new Date().toISOString() });
        return;
      }

      if (message.type === "device_hello") {
        connection.lastHeartbeatAt = Date.now();
        const hello = parseDeviceHello(message);
        if (!hello || hello.deviceId !== connection.deviceId) return;
        registry.updateDeviceHello(connection.deviceId, connection.ownerUserId, hello);
        sendJson(ws, { type: "device_hello_ack", ok: true, deviceId: connection.deviceId });
        return;
      }

      if (message.type === "device_command_receipt") {
        const receipt = parseReceipt(message, connection.deviceId);
        if (!receipt) return;
        const dispatchKey = `${connection.deviceId}:${receipt.idempotencyKey}`;
        const pending = pendingCommands.get(dispatchKey);
        // Only accept a receipt that matches a command currently awaiting this
        // authenticated device. This prevents unsolicited/stale task receipts.
        if (!pending || receipt.taskId !== pending.taskId || receipt.capabilityId !== pending.capabilityId) return;
        try { registry.recordReceipt(connection.ownerUserId, receipt); } catch { return; }
        clearTimeout(pending.timer);
        pendingCommands.delete(dispatchKey);
        pending.resolve(receipt);
      }
    });

    ws.on("close", detach);
    ws.on("error", detach);
  });
}

export function mountOneDeviceAgentRoutes(app: Express, deps: DeviceAgentRouteDeps = {}): void {
  const registry = deps.registry || getSharedDeviceAgentRegistry();
  const getOwner = (req: Request, res: Response): string | null => {
    const user = deps.getAuthUser?.(req);
    if (!user?.id) {
      res.status(401).json({ ok: false, error: "请先登录 ONE 账号，再配对设备。" });
      return null;
    }
    return user.id;
  };
  const guardMutation = (req: Request, res: Response): boolean => {
    if (!deps.verifyMutationOrigin) return true;
    return deps.verifyMutationOrigin(req, res);
  };

  app.post("/api/device-agent/pairing", (req, res) => {
    const ownerUserId = getOwner(req, res);
    if (!ownerUserId) return;
    if (!guardMutation(req, res)) return;
    try {
      const challenge = registry.issuePairingChallenge(ownerUserId);
      res.setHeader("Cache-Control", "no-store");
      return res.status(201).json({
        ok: true,
        challenge: challenge.code,
        expiresAt: challenge.expiresAt,
        singleUse: true,
      });
    } catch (error) {
      return res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "Pairing challenge failed." });
    }
  });

  app.get("/api/device-agent/devices", (req, res) => {
    const ownerUserId = getOwner(req, res);
    if (!ownerUserId) return;
    res.setHeader("Cache-Control", "no-store");
    return res.json({ ok: true, devices: registry.listDevices(ownerUserId, new Set(
      Array.from(liveConnections.values()).filter((item) =>
        item.ownerUserId === ownerUserId &&
        item.ws.readyState === 1 &&
        Date.now() - item.lastHeartbeatAt <= DEVICE_HEARTBEAT_TIMEOUT_MS,
      ).map((item) => item.deviceId),
    )) });
  });

  app.post("/api/device-agent/devices/:deviceId/revoke", (req, res) => {
    const ownerUserId = getOwner(req, res);
    if (!ownerUserId) return;
    if (!guardMutation(req, res)) return;
    const deviceId = String(req.params.deviceId || "");
    const revoked = registry.revokeDevice(deviceId, ownerUserId);
    if (!revoked) return res.status(404).json({ ok: false, error: "设备不存在或已经撤销。" });
    const live = liveConnections.get(deviceId);
    if (live?.ownerUserId === ownerUserId) {
      liveConnections.delete(deviceId);
      try { live.ws.close(4008, "Device revoked by owner"); } catch {}
    }
    return res.json({ ok: true, deviceId, revoked: true });
  });

  app.post("/api/device-agent/devices/:deviceId/commands", async (req, res) => {
    const ownerUserId = getOwner(req, res);
    if (!ownerUserId) return;
    if (!guardMutation(req, res)) return;
    const deviceId = String(req.params.deviceId || "");
    const device = registry.getDeviceForOwner(deviceId, ownerUserId);
    if (!device || device.status === "revoked") return res.status(404).json({ ok: false, error: "设备不存在或已撤销。" });
    if (!isDeviceOnline(deviceId)) return res.status(409).json({ ok: false, error: "设备当前离线。" });

    const capabilityId = String(req.body?.capabilityId || "");
    const capability = device.capabilities.find((item) => item.id === capabilityId);
    if (!capability || capability.status !== "ready") {
      return res.status(409).json({ ok: false, error: "设备未声明此能力，或能力当前不可用。" });
    }
    if (capability.permission.state !== "granted" && capability.permission.state !== "not_required") {
      return res.status(403).json({ ok: false, error: "本机操作系统权限尚未授予。" });
    }
    if (capability.risk === "high" || capability.risk === "critical" || capability.requiresApproval) {
      return res.status(409).json({ ok: false, needsApproval: true, error: "此能力需要下一阶段的逐命令审批流程；本版本不会绕过确认。" });
    }
    const args = req.body?.args && typeof req.body.args === "object" && !Array.isArray(req.body.args)
      ? req.body.args as Record<string, unknown> : {};
    if (safeJsonSize(args) > 64 * 1024) return res.status(413).json({ ok: false, error: "命令参数超出限制。" });

    const now = Date.now();
    const command: DeviceCommand = {
      type: "device_command",
      commandId: `cmd_${crypto.randomUUID()}`,
      taskId: isBoundedText(req.body?.taskId, 128) ? req.body.taskId : `task_${crypto.randomUUID()}`,
      idempotencyKey: isBoundedText(req.body?.idempotencyKey, 160) ? req.body.idempotencyKey : `idem_${crypto.randomUUID()}`,
      deviceId,
      capabilityId,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + DEVICE_COMMAND_TTL_MS).toISOString(),
      args,
    };
    const receipt = await dispatchDeviceCommand(deviceId, command);
    if (!receipt) return res.status(504).json({ ok: false, error: "设备无回执或执行超时；请先检查设备状态，不要盲目重复执行。" });
    return res.json({ ok: true, receipt });
  });
}

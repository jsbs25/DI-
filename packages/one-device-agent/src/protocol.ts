/**
 * ONE Device Agent wire contract. Platform adapters implement this narrow
 * protocol while retaining each operating system's permission model.
 */
export const ONE_DEVICE_PROTOCOL_VERSION = "1.0.0";
export const MAX_COMMAND_TTL_MS = 15 * 60 * 1000;
export const MAX_COMMAND_ARGS_BYTES = 64 * 1024;
export const MAX_CAPABILITIES_PER_DEVICE = 200;

export type DevicePlatform = "macos" | "windows" | "linux" | "android" | "ios" | "ipados";
export type DeviceClass = "desktop" | "laptop" | "phone" | "tablet";
export type CapabilityRisk = "read" | "low" | "medium" | "high" | "critical";
export type CapabilityStatus = "ready" | "limited" | "unavailable";
export type PermissionState = "granted" | "denied" | "prompt" | "restricted" | "not_required";

export interface DevicePermission {
  state: PermissionState;
  explanation?: string;
}
export interface DeviceCapability {
  id: string;
  label: string;
  version: string;
  status: CapabilityStatus;
  risk: CapabilityRisk;
  permission: DevicePermission;
  requiresApproval: boolean;
  dataScopes: string[];
}
export interface DeviceHello {
  type: "device_hello";
  protocolVersion: string;
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  deviceClass: DeviceClass;
  appVersion: string;
  capabilities: DeviceCapability[];
}
export interface DeviceHeartbeat {
  type: "device_heartbeat";
  deviceId: string;
  sentAt: string;
  health: "healthy" | "degraded";
  activeTaskIds: string[];
}
export interface DeviceApprovalGrant {
  /** Opaque, short-lived server-signed approval; never log or display it. */
  token: string;
}
export interface DeviceCommand {
  type: "device_command";
  commandId: string;
  taskId: string;
  idempotencyKey: string;
  deviceId: string;
  capabilityId: string;
  issuedAt: string;
  expiresAt: string;
  args: Record<string, unknown>;
  approval?: DeviceApprovalGrant;
}
export interface DeviceEvidence {
  kind: "state_observation" | "system_receipt" | "browser_observation" | "file_metadata" | "user_confirmation";
  observedAt: string;
  summary: string;
  /** A non-sensitive reference or digest; never embed credentials or private file contents. */
  reference?: string;
}
export type DeviceReceiptStatus =
  | "completed_verified" | "completed_unverified" | "failed"
  | "needs_approval" | "blocked" | "unsupported" | "expired";
export interface DeviceCommandReceipt {
  type: "device_command_receipt";
  deviceId: string;
  commandId: string;
  taskId: string;
  idempotencyKey: string;
  capabilityId: string;
  status: DeviceReceiptStatus;
  startedAt: string;
  finishedAt: string;
  summary: string;
  verified: boolean;
  evidence: DeviceEvidence[];
}

const PLATFORMS = new Set<DevicePlatform>(["macos", "windows", "linux", "android", "ios", "ipados"]);
const DEVICE_CLASSES = new Set<DeviceClass>(["desktop", "laptop", "phone", "tablet"]);
const RISKS = new Set<CapabilityRisk>(["read", "low", "medium", "high", "critical"]);
const STATUSES = new Set<CapabilityStatus>(["ready", "limited", "unavailable"]);
const PERMISSIONS = new Set<PermissionState>(["granted", "denied", "prompt", "restricted", "not_required"]);
const EVIDENCE_KINDS = new Set<DeviceEvidence["kind"]>([
  "state_observation", "system_receipt", "browser_observation", "file_metadata", "user_confirmation",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function boundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.trim().length >= min && value.length <= max;
}
function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
function isDeviceId(value: unknown): value is string {
  return boundedString(value, 6, 128) && /^[a-zA-Z0-9][a-zA-Z0-9._:-]+$/.test(value);
}
function isCapability(value: unknown): value is DeviceCapability {
  if (!isRecord(value) || !isRecord(value.permission)) return false;
  return boundedString(value.id, 2, 100) &&
    /^[a-z0-9][a-z0-9._:-]+$/.test(value.id) &&
    boundedString(value.label, 1, 120) &&
    boundedString(value.version, 1, 40) &&
    STATUSES.has(value.status as CapabilityStatus) &&
    RISKS.has(value.risk as CapabilityRisk) &&
    PERMISSIONS.has(value.permission.state as PermissionState) &&
    (value.permission.explanation === undefined || boundedString(value.permission.explanation, 0, 240)) &&
    typeof value.requiresApproval === "boolean" &&
    Array.isArray(value.dataScopes) &&
    value.dataScopes.length <= 30 &&
    value.dataScopes.every((scope) => boundedString(scope, 1, 80));
}

export function parseDeviceHello(value: unknown): DeviceHello | null {
  if (!isRecord(value) || value.type !== "device_hello") return null;
  if (!boundedString(value.protocolVersion, 1, 20) ||
      !isDeviceId(value.deviceId) ||
      !boundedString(value.deviceName, 1, 100) ||
      !PLATFORMS.has(value.platform as DevicePlatform) ||
      !DEVICE_CLASSES.has(value.deviceClass as DeviceClass) ||
      !boundedString(value.appVersion, 1, 40) ||
      !Array.isArray(value.capabilities) ||
      value.capabilities.length > MAX_CAPABILITIES_PER_DEVICE ||
      !value.capabilities.every(isCapability)) return null;
  const ids = value.capabilities.map((item) => item.id);
  if (new Set(ids).size !== ids.length) return null;
  return value as unknown as DeviceHello;
}

export function parseDeviceCommand(value: unknown): DeviceCommand | null {
  if (!isRecord(value) || value.type !== "device_command") return null;
  if (!boundedString(value.commandId, 8, 128) ||
      !boundedString(value.taskId, 3, 128) ||
      !boundedString(value.idempotencyKey, 8, 160) ||
      !isDeviceId(value.deviceId) ||
      !boundedString(value.capabilityId, 2, 100) ||
      !isIsoDate(value.issuedAt) ||
      !isIsoDate(value.expiresAt) ||
      !isRecord(value.args)) return null;
  const issuedAt = Date.parse(value.issuedAt);
  const expiresAt = Date.parse(value.expiresAt);
  if (expiresAt <= issuedAt || expiresAt - issuedAt > MAX_COMMAND_TTL_MS) return null;
  let argsBytes = 0;
  try {
    argsBytes = new TextEncoder().encode(JSON.stringify(value.args)).byteLength;
  } catch {
    return null;
  }
  if (argsBytes > MAX_COMMAND_ARGS_BYTES) return null;
  if (value.approval !== undefined &&
      (!isRecord(value.approval) || !boundedString(value.approval.token, 16, 4096))) return null;
  return value as unknown as DeviceCommand;
}

export function parseDeviceEvidence(value: unknown): DeviceEvidence | null {
  if (!isRecord(value) ||
      !EVIDENCE_KINDS.has(value.kind as DeviceEvidence["kind"]) ||
      !isIsoDate(value.observedAt) ||
      !boundedString(value.summary, 1, 400) ||
      (value.reference !== undefined && !boundedString(value.reference, 1, 180))) return null;
  return value as unknown as DeviceEvidence;
}

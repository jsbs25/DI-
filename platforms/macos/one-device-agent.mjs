#!/usr/bin/env node
/**
 * ONE Device Agent — macOS adapter.
 *
 * This is a companion/transport adapter, not a replacement computer-use engine.
 * It forwards a deliberately small set of safe capabilities to the existing
 * ~/.one-jarvis daemon over loopback and keeps device credentials in Keychain.
 *
 * Requires macOS + Node.js 24+ (for native WebSocket and TypeScript type stripping).
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline/promises";
import { DeviceAgentDispatcher } from "../../packages/one-device-agent/src/dispatcher.ts";
import { ONE_DEVICE_PROTOCOL_VERSION } from "../../packages/one-device-agent/src/protocol.ts";

const execFileAsync = promisify(execFile);
const HOME = os.homedir();
const DEVICE_DIR = path.join(HOME, ".one-jarvis", "device-agent");
const DEVICE_ID_PATH = path.join(DEVICE_DIR, "device-id");
const RECEIPT_PATH = path.join(DEVICE_DIR, "receipts.enc");
const LOCAL_DAEMON_ORIGIN = "http://127.0.0.1:18791";
const KEYCHAIN_SERVICE = "com.earthone.one-device-agent";
const KEYCHAIN_ACCOUNT = String(os.userInfo().uid);
const APP_VERSION = "0.1.0";
const MAX_RECEIPTS = 500;
const MAX_LOCAL_ACTION_MS = 30_000;
const activeTaskIds = new Set();

const SAFE_ACTIONS = new Set([
  "check_app",
  "open_app",
  "open_url",
  "real_browser_search",
  "system_diagnostics",
  "find_files",
]);

const ACTION_RISK = {
  observe_computer: "read",
  screen_snapshot: "read",
  check_app: "read",
  open_app: "low",
  open_file: "high",
  open_url: "low",
  real_browser_search: "low",
  browser_open: "medium",
  browser_click: "high",
  browser_type: "high",
  browser_press_key: "high",
  browser_scroll: "medium",
  mac_move: "high",
  mac_click: "high",
  mac_scroll: "high",
  mac_type: "high",
  mac_hotkey: "high",
  mac_applescript: "critical",
  mac_shell: "critical",
  batch_actions: "critical",
  ax_tree: "read",
  send_wechat_message: "critical",
  watch_wechat_messages: "read",
  stop_wechat_watch: "low",
  wechat_watch_status: "read",
  create_pdf: "medium",
  cleanup_background_apps: "high",
  system_diagnostics: "read",
  system_control: "high",
  find_files: "read",
  import_local_book: "high",
  real_browser_book_import: "high",
  youtube_workflow: "high",
  screen_capture: "read",
  computer_use: "high",
};

const LIMITED_ACTIONS = new Set(["observe_computer", "screen_snapshot", "screen_capture", "ax_tree"]);
const CRITICAL_ACTIONS = new Set(["mac_applescript", "mac_shell", "batch_actions", "send_wechat_message"]);
const HIGH_RISK_ACTIONS = new Set([
  "open_file", "browser_click", "browser_type", "browser_press_key",
  "mac_move", "mac_click", "mac_scroll", "mac_type", "mac_hotkey",
  "cleanup_background_apps", "system_control", "import_local_book",
  "real_browser_book_import", "youtube_workflow", "computer_use",
]);

function log(message) {
  process.stdout.write(`[ONE Device Agent] ${String(message).replace(/[\r\n]/g, " ").slice(0, 240)}\n`);
}
function siteOrigin() {
  const value = String(process.env.ONE_SITE_ORIGIN || "https://www.xn--dqry4os3s3gb.com").replace(/\/$/, "");
  const parsed = new URL(value);
  if (!["https:", "http:"].includes(parsed.protocol)) throw new Error("ONE_SITE_ORIGIN must use HTTP or HTTPS.");
  return parsed.origin;
}
function websocketUrl() {
  return siteOrigin().replace(/^https:/, "wss:").replace(/^http:/, "ws:") + "/ws/one-device-agent";
}
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function boundedText(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
async function readLocalDaemonToken() {
  const tokenPath = path.join(HOME, ".one-jarvis", "bridge-token.txt");
  const token = (await fs.readFile(tokenPath, "utf8")).trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    throw new Error("The existing local JARVIS daemon token is missing or invalid.");
  }
  return token;
}
async function readLocalDaemonHealth(token) {
  const response = await fetch(`${LOCAL_DAEMON_ORIGIN}/health`, {
    headers: { "X-Jarvis-Bridge-Token": token },
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error("The existing local JARVIS daemon is not ready.");
  const health = await response.json();
  if (health?.ok !== true || !Array.isArray(health.capabilities)) {
    throw new Error("The local JARVIS daemon returned an invalid health response.");
  }
  return health;
}
async function stableDeviceId() {
  await fs.mkdir(DEVICE_DIR, { recursive: true, mode: 0o700 });
  try {
    const value = (await fs.readFile(DEVICE_ID_PATH, "utf8")).trim();
    if (/^[a-zA-Z0-9][a-zA-Z0-9._:-]{5,127}$/.test(value)) return value;
  } catch {}
  const value = `mac_${crypto.randomUUID().replace(/-/g, "")}`;
  await fs.writeFile(DEVICE_ID_PATH, value, { mode: 0o600 });
  await fs.chmod(DEVICE_ID_PATH, 0o600);
  return value;
}

async function keychainGet() {
  try {
    const result = await execFileAsync("/usr/bin/security", [
      "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w",
    ], { timeout: 5_000, maxBuffer: 16 * 1024 });
    const token = String(result.stdout || "").trim();
    return /^[A-Za-z0-9_-]{40,128}$/.test(token) ? token : "";
  } catch {
    return "";
  }
}
async function keychainSet(token) {
  await execFileAsync("/usr/bin/security", [
    "add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w", token,
  ], { timeout: 5_000, maxBuffer: 16 * 1024 });
}

class EncryptedReceiptStore {
  constructor(credential) {
    this.key = crypto.createHash("sha256").update(`one-device-receipts-v1:${credential}`).digest();
    this.entries = new Map();
    this.loaded = false;
  }
  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const envelope = JSON.parse(await fs.readFile(RECEIPT_PATH, "utf8"));
      const iv = Buffer.from(envelope.iv, "base64");
      const tag = Buffer.from(envelope.tag, "base64");
      const ciphertext = Buffer.from(envelope.ciphertext, "base64");
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > 2 * 1024 * 1024) return;
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, iv);
      decipher.setAuthTag(tag);
      const clear = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      const parsed = JSON.parse(clear);
      if (isRecord(parsed)) {
        for (const [key, value] of Object.entries(parsed).slice(-MAX_RECEIPTS)) this.entries.set(key, value);
      }
    } catch {
      // A damaged local cache is not proof that an action failed; never delete it silently.
      log("Encrypted receipt cache could not be read; the original file was retained.");
    }
  }
  async get(key) {
    await this.load();
    return this.entries.get(key);
  }
  async put(key, receipt) {
    await this.load();
    this.entries.set(key, receipt);
    while (this.entries.size > MAX_RECEIPTS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    await fs.mkdir(DEVICE_DIR, { recursive: true, mode: 0o700 });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    const clear = Buffer.from(JSON.stringify(Object.fromEntries(this.entries)), "utf8");
    const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]);
    const envelope = JSON.stringify({
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    });
    const tempPath = `${RECEIPT_PATH}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tempPath, envelope, { mode: 0o600 });
    await fs.chmod(tempPath, 0o600);
    await fs.rename(tempPath, RECEIPT_PATH);
  }
}

function buildCapabilities(daemonCapabilities) {
  const supported = new Set(daemonCapabilities.map(String));
  const result = [];
  for (const action of supported) {
    if (!(action in ACTION_RISK)) continue;
    const risk = ACTION_RISK[action];
    const limited = LIMITED_ACTIONS.has(action);
    result.push({
      id: `mac.${action}`,
      label: `Mac ${action.replace(/_/g, " ")}`,
      version: "1",
      status: limited ? "limited" : "ready",
      risk,
      permission: limited
        ? { state: "prompt", explanation: "需要在 macOS 系统设置中授予屏幕录制/辅助功能权限；当前代理不会代替用户授予。" }
        : { state: "not_required" },
      requiresApproval: HIGH_RISK_ACTIONS.has(action) || CRITICAL_ACTIONS.has(action),
      dataScopes: action === "find_files"
        ? ["user_selected_file_names"]
        : action === "system_diagnostics"
          ? ["system_health_summary"]
          : action === "open_url" || action === "real_browser_search"
            ? ["browser_navigation"]
            : ["local_mac_action"],
    });
  }
  return result;
}

function normalizeSafeArgs(action, rawArgs) {
  const args = isRecord(rawArgs) ? rawArgs : {};
  if (action === "check_app" || action === "open_app") {
    const appName = String(args.appName || args.name || args.query || "").trim();
    if (!boundedText(appName, 100) || /[\r\n]/.test(appName)) throw new Error("A valid app name is required.");
    return { appName };
  }
  if (action === "open_url") {
    const raw = String(args.url || "").trim();
    if (!boundedText(raw, 2_000)) throw new Error("A valid web URL is required.");
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("Only ordinary HTTP/HTTPS URLs can be opened.");
    }
    return { url: parsed.toString() };
  }
  if (action === "real_browser_search") {
    const query = String(args.query || args.url || "").trim();
    if (!boundedText(query, 500) || /[\r\n]/.test(query)) throw new Error("A bounded search query is required.");
    const engine = ["google", "bing", "youtube", "bilibili"].includes(String(args.engine || "").toLowerCase())
      ? String(args.engine).toLowerCase() : "google";
    return { query, engine };
  }
  if (action === "system_diagnostics") {
    const scope = String(args.scope || "cache").toLowerCase();
    if (!["cache", "caches", "all"].includes(scope)) throw new Error("Unsupported diagnostics scope.");
    return { scope };
  }
  if (action === "find_files") {
    const query = String(args.query || "").trim();
    if (!boundedText(query, 100) || /[\r\n]/.test(query)) throw new Error("A bounded file-name search is required.");
    return { query };
  }
  throw new Error("This action is outside the macOS adapter's safe capability set.");
}

async function executeExistingDaemonAction(bridgeToken, action, rawArgs) {
  if (!SAFE_ACTIONS.has(action)) throw new Error("Action is not in the local safe allowlist.");
  const args = normalizeSafeArgs(action, rawArgs);
  const response = await fetch(`${LOCAL_DAEMON_ORIGIN}/api/action`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Jarvis-Bridge-Token": bridgeToken,
    },
    body: JSON.stringify({ action, args }),
    signal: AbortSignal.timeout(MAX_LOCAL_ACTION_MS),
  });
  let body = null;
  try { body = await response.json(); } catch {}
  if (!response.ok || body?.ok !== true) {
    // Don't forward private file paths, browser content or raw daemon errors to ONE logs.
    throw new Error("The existing local JARVIS daemon did not confirm this action.");
  }
  return {
    ok: true,
    summary: `本机 ${action} 请求已由现有 JARVIS 守护进程接受。`,
    evidence: [{
      kind: "system_receipt",
      observedAt: new Date().toISOString(),
      summary: `本机守护进程为 ${action} 返回成功状态；最终外部状态仍由 ONE 另行核验。`,
    }],
  };
}

function makeHello(deviceId, health) {
  const hostName = os.hostname().slice(0, 100) || "Mac";
  return {
    type: "device_hello",
    protocolVersion: ONE_DEVICE_PROTOCOL_VERSION,
    deviceId,
    deviceName: hostName,
    platform: "macos",
    deviceClass: process.env.ONE_DEVICE_CLASS === "desktop" ? "desktop" : "laptop",
    appVersion: APP_VERSION,
    capabilities: buildCapabilities(health.capabilities),
  };
}

function makeDispatcher(deviceId, credential, bridgeToken) {
  const dispatcher = new DeviceAgentDispatcher({
    deviceId,
    receiptStore: new EncryptedReceiptStore(credential),
    // High-risk operations deliberately have no approval verifier in this first Mac adapter.
    // The gateway blocks them too; neither layer can be bypassed by a model plan.
  });
  for (const action of SAFE_ACTIONS) {
    const definition = {
      id: `mac.${action}`,
      label: `Mac ${action.replace(/_/g, " ")}`,
      version: "1",
      status: "ready",
      risk: ACTION_RISK[action],
      permission: { state: "not_required" },
      requiresApproval: false,
      dataScopes: action === "find_files" ? ["user_selected_file_names"] : ["local_mac_action"],
    };
    dispatcher.register({
      capability: definition,
      execute: (args) => executeExistingDaemonAction(bridgeToken, action, args),
      // Intentionally no verify(): a local daemon's return value alone is not independent proof.
    });
  }
  return dispatcher;
}

async function askForPairCode() {
  if (process.env.ONE_DEVICE_PAIRING_CODE) return process.env.ONE_DEVICE_PAIRING_CODE.trim();
  if (!process.stdin.isTTY) throw new Error("No saved device credential. Open the ONE device page and provide a one-time pairing code.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question("粘贴 ONE 设备管理页生成的一次性配对码：")).trim();
  } finally {
    rl.close();
  }
}

function send(ws, value) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value));
}

async function main() {
  if (process.platform !== "darwin") throw new Error("This native adapter runs only on macOS.");
  await fs.mkdir(DEVICE_DIR, { recursive: true, mode: 0o700 });
  const bridgeToken = await readLocalDaemonToken();
  const daemonHealth = await readLocalDaemonHealth(bridgeToken);
  const deviceId = await stableDeviceId();
  const hello = makeHello(deviceId, daemonHealth);
  const pairOnly = process.env.ONE_DEVICE_PAIR_ONLY === "1";
  let credential = await keychainGet();
  const pairCode = await askForPairCodeIfNeeded(pairOnly, credential);
  if (pairOnly && credential) {
    log("This Mac is already paired; no new pairing code was used.");
    return;
  }
  if (!credential && !pairCode) throw new Error("A one-time pairing code is required for the first connection.");

  let dispatcher = credential ? makeDispatcher(deviceId, credential, bridgeToken) : null;
  let socket = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let stopping = false;
  const connect = () => {
    if (stopping) return;
    try {
      socket = new WebSocket(websocketUrl());
      const current = socket;
      current.addEventListener("open", () => {
        if (credential) {
          send(current, { type: "device_auth", deviceId, credential });
        } else {
          send(current, { type: "device_pair", challenge: pairCode, device: hello });
        }
      });
      current.addEventListener("message", async (event) => {
        let message;
        try {
          const raw = typeof event.data === "string" ? event.data : String(event.data);
          message = JSON.parse(raw);
        } catch { return; }
        if (!message || typeof message !== "object") return;

        if (message.type === "device_paired") {
          if (message.deviceId !== deviceId || !boundedText(message.credential, 40)) {
            log("The pairing acknowledgement was invalid.");
            stopping = true;
            current.close();
            return;
          }
          credential = message.credential;
          try {
            await keychainSet(credential);
          } catch {
            log("macOS Keychain could not store the new device credential; the agent will stop.");
            stopping = true;
            process.exitCode = 1;
            current.close(4008, "Secure credential storage failed");
            return;
          }
          dispatcher = makeDispatcher(deviceId, credential, bridgeToken);
          log("This Mac has been paired with ONE. The device key is stored in macOS Keychain.");
          if (pairOnly) {
            stopping = true;
            current.close(1000, "Pairing complete");
            setTimeout(() => process.exit(0), 250);
            return;
          }
          send(current, hello);
          startHeartbeat(current);
          return;
        }

        if (message.type === "device_auth_ack" && message.ok === true) {
          send(current, hello);
          startHeartbeat(current);
          log("Connected to ONE device gateway.");
          return;
        }

        if (message.type === "device_ping") {
          send(current, { type: "device_pong", deviceId, sentAt: new Date().toISOString() });
          return;
        }

        if (message.type === "device_command" && dispatcher) {
          const taskId = String(message.taskId || "");
          if (taskId) activeTaskIds.add(taskId);
          try {
            const receipt = await dispatcher.dispatch(message);
            if (receipt) send(current, receipt);
          } catch {
            log("A device command failed before a receipt could be produced.");
          } finally {
            if (taskId) activeTaskIds.delete(taskId);
          }
        }
      });
      current.addEventListener("close", () => {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        if (pairOnly && !stopping) {
          log("Pairing did not complete; check that the one-time code is current and that ONE is reachable.");
          process.exitCode = 1;
          return;
        }
        if (!stopping && !pairOnly) {
          reconnectTimer = setTimeout(connect, 3_000);
        }
      });
      current.addEventListener("error", () => {
        try { current.close(); } catch {}
      });
    } catch {
      if (!stopping && !pairOnly) reconnectTimer = setTimeout(connect, 3_000);
    }
  };

  function startHeartbeat(ws) {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      send(ws, {
        type: "device_heartbeat",
        deviceId,
        sentAt: new Date().toISOString(),
        health: "healthy",
        activeTaskIds: Array.from(activeTaskIds).slice(0, 20),
      });
    }, 20_000);
    heartbeatTimer.unref?.();
  }

  connect();
  const stop = () => {
    stopping = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    try { socket?.close(1000, "Agent stopping"); } catch {}
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function askForPairCodeIfNeeded(pairOnly, existingCredential) {
  if (existingCredential && !pairOnly) return "";
  if (existingCredential && pairOnly) return "";
  return askForPairCode();
}

main().catch((error) => {
  log(error instanceof Error ? error.message : "Agent startup failed.");
  process.exitCode = 1;
});

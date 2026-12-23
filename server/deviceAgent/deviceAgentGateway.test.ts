import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DeviceAgentRegistry } from "../deviceAgentGateway.ts";
import type { DeviceHello } from "../../../packages/one-device-agent/src/protocol.ts";

function makeHello(deviceId = "device_abc123"): DeviceHello {
  return {
    type: "device_hello",
    protocolVersion: "1.0.0",
    deviceId,
    deviceName: "My Mac",
    platform: "macos",
    deviceClass: "laptop",
    appVersion: "1.0.0",
    capabilities: [{
      id: "screen.observe", label: "Observe screen", version: "1", status: "ready",
      risk: "read", permission: { state: "granted" }, requiresApproval: false,
      dataScopes: ["active_screen"],
    }],
  };
}

test("pairing challenge is single use and account ownership comes from the challenge", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-device-registry-"));
  const dbPath = path.join(dir, "devices.db");
  try {
    const registry = new DeviceAgentRegistry(dbPath);
    const issued = registry.issuePairingChallenge("user-owner-A", 1000);
    const first = registry.pairDevice(issued.code, makeHello(), "credential-token-abc123", 2000);
    assert.deepEqual(first, { ok: true, ownerUserId: "user-owner-A" });
    assert.deepEqual(registry.pairDevice(issued.code, makeHello("device_xyz789"), "credential-token-xyz789", 3000), {
      ok: false, reason: "invalid_or_expired_code",
    });
    assert.equal(registry.authenticateDevice("device_abc123", "credential-token-abc123")?.ownerUserId, "user-owner-A");
    assert.equal(registry.authenticateDevice("device_abc123", "wrong-token"), null);
    assert.equal(registry.listDevices("user-owner-A").length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pairing challenge expires and devices remain scoped to their owner", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-device-registry-"));
  const dbPath = path.join(dir, "devices.db");
  try {
    const registry = new DeviceAgentRegistry(dbPath);
    const expired = registry.issuePairingChallenge("user-owner-A", 1000);
    assert.deepEqual(registry.pairDevice(expired.code, makeHello(), "credential-token-abc123", 1000 + 5 * 60 * 1000 + 1), {
      ok: false, reason: "invalid_or_expired_code",
    });

    const issuedA = registry.issuePairingChallenge("user-owner-A", 10_000);
    const issuedB = registry.issuePairingChallenge("user-owner-B", 10_000);
    assert.equal(registry.pairDevice(issuedA.code, makeHello("device_aaa111"), "credential-A", 11_000).ok, true);
    assert.equal(registry.pairDevice(issuedB.code, makeHello("device_bbb222"), "credential-B", 11_000).ok, true);
    assert.equal(registry.listDevices("user-owner-A").length, 1);
    assert.equal(registry.listDevices("user-owner-B").length, 1);
    assert.equal(registry.getDeviceForOwner("device_aaa111", "user-owner-B"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("revocation invalidates device authentication and is owner-scoped", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-device-registry-"));
  const dbPath = path.join(dir, "devices.db");
  try {
    const registry = new DeviceAgentRegistry(dbPath);
    const issued = registry.issuePairingChallenge("user-owner-A");
    registry.pairDevice(issued.code, makeHello(), "credential-token-abc123");
    assert.equal(registry.revokeDevice("device_abc123", "user-owner-B"), false);
    assert.equal(registry.authenticateDevice("device_abc123", "credential-token-abc123")?.ownerUserId, "user-owner-A");
    assert.equal(registry.revokeDevice("device_abc123", "user-owner-A"), true);
    assert.equal(registry.authenticateDevice("device_abc123", "credential-token-abc123"), null);
    assert.equal(registry.listDevices("user-owner-A")[0]?.status, "revoked");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { DeviceAgentDispatcher, MemoryDeviceReceiptStore } from "../src/dispatcher.ts";
import { parseDeviceCommand, parseDeviceHello, type DeviceCapability, type DeviceCommand } from "../src/protocol.ts";

const now = Date.parse("2026-12-24T00:00:00.000Z");
function makeCapability(overrides: Partial<DeviceCapability> = {}): DeviceCapability {
  return {
    id: "screen.observe", label: "Observe screen", version: "1", status: "ready",
    risk: "read", permission: { state: "granted" }, requiresApproval: false,
    dataScopes: ["active_screen"], ...overrides,
  };
}
function makeCommand(overrides: Partial<DeviceCommand> = {}): DeviceCommand {
  return {
    type: "device_command", commandId: "command_0001", taskId: "task_001",
    idempotencyKey: "task_001:step_1", deviceId: "device_abc123",
    capabilityId: "screen.observe", issuedAt: new Date(now - 1_000).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString(), args: {}, ...overrides,
  };
}

test("device hello rejects duplicate or malformed capability declarations", () => {
  const hello = {
    type: "device_hello", protocolVersion: "1.0.0", deviceId: "device_abc123",
    deviceName: "My Mac", platform: "macos", deviceClass: "laptop", appVersion: "1.0.0",
    capabilities: [makeCapability()],
  };
  assert.ok(parseDeviceHello(hello));
  assert.equal(parseDeviceHello({ ...hello, capabilities: [makeCapability(), makeCapability()] }), null);
  assert.equal(parseDeviceHello({ ...hello, deviceId: "x" }), null);
});

test("command parser enforces expiry window and bounded arguments", () => {
  assert.ok(parseDeviceCommand(makeCommand()));
  assert.equal(parseDeviceCommand(makeCommand({ expiresAt: new Date(now + 20 * 60_000).toISOString() })), null);
  assert.equal(parseDeviceCommand(makeCommand({ args: { payload: "x".repeat(70_000) } })), null);
});

test("action without an independent verifier is never reported verified", async () => {
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({ capability: makeCapability(), execute: async () => ({ ok: true, summary: "Screen read." }) });
  const receipt = await dispatcher.dispatch(makeCommand());
  assert.equal(receipt?.status, "completed_unverified");
  assert.equal(receipt?.verified, false);
});

test("high-risk action requires a valid approval before execution", async () => {
  let executions = 0;
  const command = makeCommand({
    capabilityId: "message.send",
    approval: { token: "opaque-server-signed-approval" },
  });
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
    verifyApproval: async (received, capability) =>
      received.commandId === command.commandId &&
      capability.id === "message.send" &&
      received.approval?.token === command.approval?.token,
  });
  dispatcher.register({
    capability: makeCapability({ id: "message.send", risk: "high", requiresApproval: true }),
    execute: async () => {
      executions += 1;
      return {
        ok: true, summary: "Message sent.",
        evidence: [{
          kind: "system_receipt", observedAt: new Date(now).toISOString(),
          summary: "OS returned a send receipt.", reference: "receipt:local-1",
        }],
      };
    },
    verify: async () => true,
  });
  const withoutApproval = await dispatcher.dispatch(makeCommand({ capabilityId: "message.send" }));
  assert.equal(withoutApproval?.status, "needs_approval");
  assert.equal(executions, 0);
  const approved = await dispatcher.dispatch(command);
  assert.equal(approved?.status, "completed_verified");
  assert.equal(approved?.verified, true);
  assert.equal(executions, 1);
});

test("idempotency replays the original receipt without executing twice", async () => {
  let executions = 0;
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({
    capability: makeCapability(),
    execute: async () => {
      executions += 1;
      return {
        ok: true, summary: "Observed current state.",
        evidence: [{
          kind: "state_observation", observedAt: new Date(now).toISOString(),
          summary: "Window title observed.",
        }],
      };
    },
    verify: async () => true,
  });
  const command = makeCommand();
  const first = await dispatcher.dispatch(command);
  const second = await dispatcher.dispatch(command);
  assert.equal(first?.status, "completed_verified");
  assert.deepEqual(second, first);
  assert.equal(executions, 1);
});

test("denied OS permissions block execution", async () => {
  let executions = 0;
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({
    capability: makeCapability({ permission: { state: "denied", explanation: "Screen recording is disabled." } }),
    execute: async () => { executions += 1; return { ok: true, summary: "Should not run." }; },
  });
  const receipt = await dispatcher.dispatch(makeCommand());
  assert.equal(receipt?.status, "blocked");
  assert.equal(executions, 0);
});

test("expired work is rejected before invoking a capability", async () => {
  let executions = 0;
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({
    capability: makeCapability(),
    execute: async () => { executions += 1; return { ok: true, summary: "Should not run." }; },
  });
  const receipt = await dispatcher.dispatch(makeCommand({
    issuedAt: new Date(now - 20 * 60_000).toISOString(),
    expiresAt: new Date(now - 19 * 60_000).toISOString(),
  }));
  assert.equal(receipt?.status, "expired");
  assert.equal(executions, 0);
});

test("concurrent duplicate commands share one in-flight execution", async () => {
  let executions = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({
    capability: makeCapability(),
    execute: async () => {
      executions += 1;
      await gate;
      return {
        ok: true, summary: "Observed once.",
        evidence: [{
          kind: "state_observation", observedAt: new Date(now).toISOString(),
          summary: "One observation receipt.",
        }],
      };
    },
    verify: async () => true,
  });
  const first = dispatcher.dispatch(makeCommand());
  const second = dispatcher.dispatch(makeCommand());
  await Promise.resolve();
  release?.();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a?.status, "completed_verified");
  assert.deepEqual(b, a);
  assert.equal(executions, 1);
});

test("approval verifier failures fail closed without escaping the dispatcher", async () => {
  let executions = 0;
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123",
    receiptStore: new MemoryDeviceReceiptStore(),
    now: () => now,
    verifyApproval: async () => { throw new Error("approval service unavailable"); },
  });
  dispatcher.register({
    capability: makeCapability({ id: "message.send", risk: "high", requiresApproval: true }),
    execute: async () => { executions += 1; return { ok: true, summary: "Should not execute." }; },
  });
  const receipt = await dispatcher.dispatch(makeCommand({
    capabilityId: "message.send",
    approval: { token: "opaque-server-signed-approval" },
  }));
  assert.equal(receipt?.status, "needs_approval");
  assert.equal(executions, 0);
});

test("a permission block is retryable after the operating-system permission is granted", async () => {
  let executions = 0;
  const capability = makeCapability({ permission: { state: "prompt" } });
  const dispatcher = new DeviceAgentDispatcher({
    deviceId: "device_abc123", receiptStore: new MemoryDeviceReceiptStore(), now: () => now,
  });
  dispatcher.register({
    capability,
    execute: async () => {
      executions += 1;
      return {
        ok: true, summary: "Permission is now available.",
        evidence: [{
          kind: "state_observation", observedAt: new Date(now).toISOString(),
          summary: "The operation completed after permission was granted.",
        }],
      };
    },
    verify: async () => true,
  });
  const command = makeCommand();
  const blocked = await dispatcher.dispatch(command);
  assert.equal(blocked?.status, "blocked");
  capability.permission.state = "granted";
  const retried = await dispatcher.dispatch(command);
  assert.equal(retried?.status, "completed_verified");
  assert.equal(executions, 1);
});

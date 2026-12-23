import {
  parseDeviceCommand, parseDeviceEvidence,
  type DeviceCapability, type DeviceCommand, type DeviceCommandReceipt, type DeviceEvidence,
} from "./protocol.ts";

export interface DeviceExecutionResult {
  ok: boolean;
  summary: string;
  evidence?: unknown[];
}
export interface DeviceCapabilityHandler {
  capability: DeviceCapability;
  execute(args: Record<string, unknown>, command: DeviceCommand): Promise<DeviceExecutionResult>;
  /** Separate post-action check; without it, execution can never be called verified. */
  verify?(result: DeviceExecutionResult, command: DeviceCommand): Promise<boolean>;
}
export interface DeviceReceiptStore {
  get(key: string): Promise<DeviceCommandReceipt | undefined>;
  put(key: string, receipt: DeviceCommandReceipt): Promise<void>;
}

/** Test/development store only. Production agents must inject an encrypted durable store. */
export class MemoryDeviceReceiptStore implements DeviceReceiptStore {
  private readonly receipts = new Map<string, DeviceCommandReceipt>();
  async get(key: string): Promise<DeviceCommandReceipt | undefined> { return this.receipts.get(key); }
  async put(key: string, receipt: DeviceCommandReceipt): Promise<void> {
    this.receipts.set(key, receipt);
    while (this.receipts.size > 500) {
      const oldest = this.receipts.keys().next().value;
      if (oldest === undefined) break;
      this.receipts.delete(oldest);
    }
  }
}
export interface DeviceAgentDispatcherOptions {
  deviceId: string;
  receiptStore: DeviceReceiptStore;
  /** Validate a short-lived, server-signed approval scoped to this exact command. */
  verifyApproval?: (command: DeviceCommand, capability: DeviceCapability) => Promise<boolean>;
  now?: () => number;
}
export class DeviceAgentDispatcher {
  private readonly handlers = new Map<string, DeviceCapabilityHandler>();
  private readonly inFlight = new Map<string, Promise<DeviceCommandReceipt>>();
  private readonly now: () => number;

  constructor(private readonly options: DeviceAgentDispatcherOptions) {
    if (!options.deviceId || options.deviceId.length < 6) throw new Error("A stable deviceId is required.");
    this.now = options.now || Date.now;
  }
  register(handler: DeviceCapabilityHandler): void {
    const id = handler.capability?.id;
    if (!id || !/^[a-z0-9][a-z0-9._:-]{1,99}$/.test(id)) throw new Error("Invalid capability id.");
    if (this.handlers.has(id)) throw new Error(`Capability already registered: ${id}`);
    this.handlers.set(id, handler);
  }
  listCapabilities(): DeviceCapability[] {
    return Array.from(this.handlers.values(), (handler) => handler.capability);
  }

  async dispatch(raw: unknown): Promise<DeviceCommandReceipt | null> {
    const command = parseDeviceCommand(raw);
    if (!command) return null;

    // Check the target before looking up cached receipts or in-flight work.
    // A command for another device must never receive this device's receipt.
    if (command.deviceId !== this.options.deviceId) {
      return this.createReceipt(command, "blocked", "Command was addressed to a different device.");
    }

    const receiptKey = `${this.options.deviceId}:${command.idempotencyKey}`;
    const active = this.inFlight.get(receiptKey);
    if (active) return active;

    const work = this.dispatchValidated(command, receiptKey);
    this.inFlight.set(receiptKey, work);
    try {
      return await work;
    } finally {
      if (this.inFlight.get(receiptKey) === work) this.inFlight.delete(receiptKey);
    }
  }

  private createReceipt(
    command: DeviceCommand,
    status: DeviceCommandReceipt["status"],
    summary: string,
    evidence: DeviceEvidence[] = [],
  ): DeviceCommandReceipt {
    const timestamp = new Date(this.now()).toISOString();
    return {
      type: "device_command_receipt",
      deviceId: this.options.deviceId,
      commandId: command.commandId,
      taskId: command.taskId,
      idempotencyKey: command.idempotencyKey,
      capabilityId: command.capabilityId,
      status,
      startedAt: timestamp,
      finishedAt: timestamp,
      summary: summary.slice(0, 400),
      verified: status === "completed_verified",
      evidence,
    };
  }

  private async dispatchValidated(command: DeviceCommand, receiptKey: string): Promise<DeviceCommandReceipt> {
    const prior = await this.options.receiptStore.get(receiptKey);
    if (prior) return prior;

    const startedAt = new Date(this.now()).toISOString();
    const finish = async (
      status: DeviceCommandReceipt["status"],
      summary: string,
      evidence: DeviceEvidence[] = [],
      persist = true,
    ): Promise<DeviceCommandReceipt> => {
      const receipt: DeviceCommandReceipt = {
        type: "device_command_receipt",
        deviceId: this.options.deviceId,
        commandId: command.commandId,
        taskId: command.taskId,
        idempotencyKey: command.idempotencyKey,
        capabilityId: command.capabilityId,
        status,
        startedAt,
        finishedAt: new Date(this.now()).toISOString(),
        summary: summary.slice(0, 400),
        verified: status === "completed_verified",
        evidence,
      };
      if (persist) await this.options.receiptStore.put(receiptKey, receipt);
      return receipt;
    };

    const now = this.now();
    const issuedAt = Date.parse(command.issuedAt);
    const expiresAt = Date.parse(command.expiresAt);
    if (issuedAt > now + 60_000 || expiresAt <= now) {
      return finish("expired", "Command is outside its permitted execution window.", [], false);
    }

    const handler = this.handlers.get(command.capabilityId);
    if (!handler) return finish("unsupported", "This device does not expose the requested capability.", [], false);
    const capability = handler.capability;
    if (capability.status !== "ready") {
      return finish("blocked", "The requested device capability is not ready.", [], false);
    }
    if (capability.permission.state !== "granted" && capability.permission.state !== "not_required") {
      return finish("blocked", "The operating-system permission required for this capability is not granted.", [], false);
    }
    if (capability.risk === "critical") {
      return finish("blocked", "Critical actions are not executable through the generic device agent.", [], false);
    }
    if (capability.requiresApproval || capability.risk === "high") {
      let approved = false;
      try {
        approved = Boolean(command.approval?.token && this.options.verifyApproval &&
          await this.options.verifyApproval(command, capability));
      } catch {
        approved = false;
      }
      if (!approved) {
        return finish("needs_approval", "This action requires a valid, command-scoped user approval.", [], false);
      }
    }

    try {
      const result = await handler.execute(command.args, command);
      const evidence = (Array.isArray(result.evidence) ? result.evidence : [])
        .map(parseDeviceEvidence)
        .filter((item): item is DeviceEvidence => Boolean(item))
        .slice(0, 20);
      if (!result.ok) return finish("failed", result.summary || "Device action failed.", evidence);

      let verified = false;
      if (handler.verify && evidence.length > 0) {
        try { verified = await handler.verify(result, command); } catch { verified = false; }
      }
      return finish(
        verified ? "completed_verified" : "completed_unverified",
        result.summary || (verified ? "Action completed and independently verified." : "Action ran, but independent verification is unavailable."),
        evidence,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Device action failed.";
      return finish("failed", message || "Device action failed.");
    }
  }
}

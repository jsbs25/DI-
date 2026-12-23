import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RuntimeTask } from '../server/agentRuntime/runtimeDb.ts';
import type { ExecutorContext } from '../server/agentRuntime/worker.ts';
import type { OneSovereignKernel } from '../server/sovereignCore/kernel.ts';
import type { SovereignPrincipal } from '../server/sovereignCore/types.ts';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    process.stdout.write(`  PASS ${name}\n`);
  } catch (error) {
    failed += 1;
    process.stdout.write(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function fakeOutcome(status: string, reportStatus: string) {
  return {
    task: {
      taskId: 'sov_tsk_runtime_test_123456',
      sessionId: 'runtime-test',
      ownerId: 'runtime-user-1',
      isolationNamespace: 'couple_00001_private',
      idempotencyKey: null,
      goal: 'test',
      status,
      priority: 5,
      maxSteps: 10,
      stepsCompleted: status === 'completed' ? 1 : 0,
      deadlineAt: Date.now() + 60_000,
      planJson: null,
      checkpointJson: null,
      reportJson: null,
      lastError: null,
      recoveryCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
    },
    plan: {
      steps: [{ stepId: 'step-1', title: 'Test step', status: status === 'completed' ? 'completed' : 'pending' }],
    },
    report: { status: reportStatus, completedSteps: status === 'completed' ? 1 : 0 },
    paused: status === 'paused',
    eventsCount: 3,
    routingDecision: { primaryModelId: 'test-free-model', verifierModelId: null },
  };
}

async function main(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-sovereign-runtime-'));
  const previousDb = process.env.EARTH_ONE_AI_DB_FILE;
  const previousRuntimeSwitch = process.env.ONE_AGENT_RUNTIME;
  process.env.EARTH_ONE_AI_DB_FILE = path.join(tempDir, 'runtime-test.db');
  process.env.ONE_AGENT_RUNTIME = '1';

  try {
    const runtimeDb = await import('../server/agentRuntime/runtimeDb.ts');
    const queueApi = await import('../server/agentRuntime/taskQueue.ts');
    const { buildPrincipal } = await import('../server/sovereignCore/securityGovernance.ts');
    const background = await import('../server/sovereignCore/backgroundRuntime.ts');

    runtimeDb.getRuntimeDb();
    const principalA = buildPrincipal({ userId: 'runtime-user-1', memberNumber: '00001', isBoss: true });
    const principalB = buildPrincipal({ userId: 'runtime-user-2', memberNumber: '00002', isBoss: true });

    await check('Sovereign background goal is queued durably with the dedicated task kind', () => {
      const queued = background.queueSovereignGoal({
        principal: principalA,
        goal: 'Research and prepare a report on a public topic.',
        sessionId: 'runtime-queue-session',
        requestKey: 'report-request-001',
      });
      assert.equal(queued.task.kind, 'sovereign');
      assert.equal(queued.task.status, 'queued');
      assert.equal(queued.task.user_id, principalA.userId);
      const payload = runtimeDb.parseJsonSafe<Record<string, unknown>>(queued.task.payload_json);
      assert.equal(payload?.schema, 'one.sovereign.runtime.v1');
      assert.equal(payload?.action, 'run');
      assert.equal(payload?.memberNumber, '00001');
      assert.equal(payload?.goal, 'Research and prepare a report on a public topic.');
    });

    await check('Repeated request key returns the same runtime task and does not create a duplicate', () => {
      const first = background.queueSovereignGoal({
        principal: principalA,
        goal: 'Same idempotent goal',
        requestKey: 'repeat-request-002',
      });
      const second = background.queueSovereignGoal({
        principal: principalA,
        goal: 'Same idempotent goal',
        requestKey: 'repeat-request-002',
      });
      assert.equal(first.task.id, second.task.id);
      assert.equal(second.deduplicated, true);
      assert.equal(queueApi.listTasks({ userId: principalA.userId, limit: 50 }).tasks.filter((t) => t.id === first.task.id).length, 1);
    });

    await check('A request key cannot be reused for a different goal', () => {
      background.queueSovereignGoal({
        principal: principalA,
        goal: 'Original idempotent goal',
        requestKey: 'mismatch-request-003',
      });
      assert.throws(
        () => background.queueSovereignGoal({
          principal: principalA,
          goal: 'A different goal using the same key',
          requestKey: 'mismatch-request-003',
        }),
        /different Sovereign request/i,
      );
    });

    await check('The same request key remains isolated between different users', () => {
      const userA = background.queueSovereignGoal({
        principal: principalA,
        goal: 'User A private background task',
        requestKey: 'same-key-different-user',
      });
      const userB = background.queueSovereignGoal({
        principal: principalB,
        goal: 'User B private background task',
        requestKey: 'same-key-different-user',
      });
      assert.notEqual(userA.task.id, userB.task.id);
      assert.equal(background.getSovereignBackgroundTask(userA.task.id, principalB.userId), null);
      assert.equal(background.getSovereignBackgroundTask(userB.task.id, principalA.userId), null);
    });

    await check('Background executor derives least-privilege identity from the queue owner', async () => {
      const queued = background.queueSovereignGoal({
        principal: principalA,
        goal: 'A harmless deterministic sub-goal',
        requestKey: 'executor-identity-check',
      });
      const capturedPrincipal: SovereignPrincipal[] = [];
      let capturedSignal: AbortSignal | undefined;
      const fakeKernel = {
        eventBus: { subscribe: () => () => undefined },
        runGoal: async (input: { principal: SovereignPrincipal; signal?: AbortSignal }) => {
          capturedPrincipal.push(input.principal);
          capturedSignal = input.signal;
          return fakeOutcome('completed', 'completed');
        },
        resumeTask: async () => fakeOutcome('completed', 'completed'),
      } as unknown as OneSovereignKernel;
      const controller = new AbortController();
      let heartbeats = 0;
      const logs: string[] = [];
      const ctx: ExecutorContext = {
        heartbeat: () => { heartbeats += 1; },
        log: (_level, message) => { logs.push(message); },
        signal: controller.signal,
      };
      const task = await background.executeSovereignRuntimeTask(queued.task, ctx, { kernel: fakeKernel });
      assert.equal(capturedPrincipal.length, 1);
      const observedPrincipal = capturedPrincipal[0]!;
      assert.equal(observedPrincipal.userId, principalA.userId);
      assert.equal(observedPrincipal.memberNumber, '00001');
      assert.equal(observedPrincipal.isBoss, false);
      assert.equal(observedPrincipal.isolationNamespace, 'couple_00001_private');
      assert.equal(capturedSignal, controller.signal);
      assert.ok(task.result && (task.result as { sovereignTaskId?: string }).sovereignTaskId);
      assert.equal(heartbeats, 0);
      assert.deepEqual(logs, []);
    });

    await check('A worker shutdown checkpoints the Sovereign task for lease recovery, not cancellation', async () => {
      const queued = background.queueSovereignGoal({
        principal: principalA,
        goal: 'A task interrupted during server shutdown',
        requestKey: 'shutdown-checkpoint',
      });
      const fakeKernel = {
        eventBus: { subscribe: () => () => undefined },
        runGoal: async () => fakeOutcome('paused', 'partial'),
        resumeTask: async () => fakeOutcome('paused', 'partial'),
      } as unknown as OneSovereignKernel;
      const controller = new AbortController();
      controller.abort('worker_shutdown');
      const ctx: ExecutorContext = {
        heartbeat: () => undefined,
        log: () => undefined,
        signal: controller.signal,
      };
      await assert.rejects(
        background.executeSovereignRuntimeTask(queued.task, ctx, { kernel: fakeKernel }),
        /checkpointed this Sovereign task for lease recovery/i,
      );
    });

    await check('A user-cancelled Sovereign task is reported as cancelled', async () => {
      const queued = background.queueSovereignGoal({
        principal: principalA,
        goal: 'A task cancelled by the owner',
        requestKey: 'user-cancel-check',
      });
      const fakeKernel = {
        eventBus: { subscribe: () => () => undefined },
        runGoal: async () => fakeOutcome('cancelled', 'failed'),
        resumeTask: async () => fakeOutcome('cancelled', 'failed'),
      } as unknown as OneSovereignKernel;
      const controller = new AbortController();
      controller.abort('user_cancelled');
      const ctx: ExecutorContext = {
        heartbeat: () => undefined,
        log: () => undefined,
        signal: controller.signal,
      };
      const result = await background.executeSovereignRuntimeTask(queued.task, ctx, { kernel: fakeKernel });
      assert.equal((result.result as { status?: string }).status, 'cancelled');
    });

    await check('A generic runtime task cannot enter the Sovereign executor through a forged payload', async () => {
      const malformed = {
        ...background.queueSovereignGoal({
          principal: principalA,
          goal: 'A valid queue task',
          requestKey: 'valid-schema-task',
        }).task,
        payload_json: JSON.stringify({ action: 'run', goal: 'forged' }),
      } as RuntimeTask;
      await assert.rejects(
        background.executeSovereignRuntimeTask(malformed, {
          heartbeat: () => undefined,
          log: () => undefined,
          signal: new AbortController().signal,
        }),
        /payload schema is missing or invalid/i,
      );
    });
  } finally {
    const runtimeDb = await import('../server/agentRuntime/runtimeDb.ts');
    runtimeDb.closeRuntimeDb();
    if (previousDb === undefined) delete process.env.EARTH_ONE_AI_DB_FILE;
    else process.env.EARTH_ONE_AI_DB_FILE = previousDb;
    if (previousRuntimeSwitch === undefined) delete process.env.ONE_AGENT_RUNTIME;
    else process.env.ONE_AGENT_RUNTIME = previousRuntimeSwitch;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  process.stdout.write(`\nSOVEREIGN BACKGROUND RUNTIME: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

void main();

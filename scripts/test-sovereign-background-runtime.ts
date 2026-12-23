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
    const workerApi = await import('../server/agentRuntime/worker.ts');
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

    await check('Tool discovery is queued as a durable, owner-scoped Sovereign action', () => {
      const queued = background.queueSovereignSkillDiscovery({
        principal: principalA,
        goal: 'Discover a safe read-only workflow for public research and source verification.',
        sessionId: 'tool-scout-queue-session',
        requestKey: 'tool-scout-request-001',
      });
      assert.equal(queued.task.kind, 'sovereign');
      assert.equal(queued.task.status, 'queued');
      assert.equal(queued.task.user_id, principalA.userId);
      const payload = runtimeDb.parseJsonSafe<Record<string, unknown>>(queued.task.payload_json);
      assert.equal(payload?.schema, 'one.sovereign.runtime.v1');
      assert.equal(payload?.action, 'discover_skill');
      assert.equal(payload?.memberNumber, '00001');
      assert.match(String(payload?.goal || ''), /read-only workflow/i);
    });

    await check('Background worker dispatches tool discovery and returns a pending-approval candidate only', async () => {
      const queued = background.queueSovereignSkillDiscovery({
        principal: principalA,
        goal: 'Discover a reusable safe public research workflow.',
        requestKey: 'tool-scout-executor-002',
      });
      const fakeKernel = { eventBus: { subscribe: () => () => undefined } } as unknown as OneSovereignKernel;
      let scoutOwner = '';
      let scoutGoal = '';
      let scoutSignal: AbortSignal | undefined;
      const result = await background.executeSovereignRuntimeTask(queued.task, {
        heartbeat: () => undefined,
        log: () => undefined,
        signal: new AbortController().signal,
      }, {
        kernel: fakeKernel,
        discoverSkill: async (input) => {
          scoutOwner = input.ownerId;
          scoutGoal = input.goal;
          scoutSignal = input.signal;
          return {
            status: 'pending_approval',
            researchId: 'research_stub',
            sourceUrls: ['https://docs.example.org/guide'],
            inspectedSources: 1,
            availableReadTools: ['web_research', 'fetch_page_text'],
            skillId: 'skill_candidate_stub',
            skillSlug: 'public_research_playbook',
            skillName: 'Public Research Playbook',
            validation: {
              passed: true,
              securityPassed: true,
              permissionPassed: true,
              functionalPassed: true,
              passedTests: 1,
              totalTests: 1,
              avgLatencyMs: 2,
              securityFindings: [],
            },
            note: 'Candidate passed sandbox tests and awaits human approval.',
          };
        },
      });
      assert.equal(scoutOwner, principalA.userId);
      assert.match(scoutGoal, /public research workflow/i);
      assert.ok(scoutSignal);
      const value = result.result as {
        action?: string;
        status?: string;
        skillCandidate?: { skillId?: string; status?: string };
      };
      assert.equal(value.action, 'discover_skill');
      assert.equal(value.status, 'pending_approval');
      assert.equal(value.skillCandidate?.skillId, 'skill_candidate_stub');
      assert.equal(value.skillCandidate?.status, 'pending_approval');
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

    await check('The active runtime worker aborts immediately when an owner cancels a task', async () => {
      const queued = queueApi.enqueue({
        userId: principalA.userId,
        title: 'worker cancellation test',
        prompt: 'wait for cancellation',
        kind: 'sovereign',
        priority: 100,
        payload: { test: true },
      });
      const seenSignals: AbortSignal[] = [];
      const seenTaskIds: string[] = [];
      const worker = workerApi.createRuntimeWorker({
        concurrency: 1,
        pollMs: 60_000,
        notify: false,
        executor: async (runtimeTask, ctx) => {
          seenTaskIds.push(runtimeTask.id);
          seenSignals.push(ctx.signal);
          await new Promise<never>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(ctx.signal.reason);
              return;
            }
            ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true });
          });
          throw new Error('unreachable');
        },
      });
      const running = worker.runOnce();
      for (let i = 0; i < 100 && seenSignals.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(seenSignals.length, 1, 'worker must claim the queued task');
      assert.deepEqual(seenTaskIds, [queued.id]);
      assert.equal(worker.cancelTask(queued.id), true);
      await running;
      assert.equal(seenSignals[0]!.reason, 'user_cancelled');
      assert.equal(queueApi.getTask(queued.id)?.status, 'cancelled');
      await worker.stop();
    });

    await check('Graceful worker shutdown leaves the queue lease recoverable', async () => {
      const queued = queueApi.enqueue({
        userId: principalA.userId,
        title: 'worker shutdown test',
        prompt: 'wait for server shutdown',
        kind: 'sovereign',
        priority: 100,
        payload: { test: true },
      });
      const seenSignals: AbortSignal[] = [];
      const seenTaskIds: string[] = [];
      const worker = workerApi.createRuntimeWorker({
        concurrency: 1,
        pollMs: 60_000,
        notify: false,
        executor: async (runtimeTask, ctx) => {
          seenTaskIds.push(runtimeTask.id);
          seenSignals.push(ctx.signal);
          await new Promise<never>((_resolve, reject) => {
            if (ctx.signal.aborted) {
              reject(ctx.signal.reason);
              return;
            }
            ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true });
          });
          throw new Error('unreachable');
        },
      });
      const running = worker.runOnce();
      for (let i = 0; i < 100 && seenSignals.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(seenSignals.length, 1, 'worker must claim the queued task');
      assert.deepEqual(seenTaskIds, [queued.id]);
      await worker.stop();
      await running;
      assert.equal(seenSignals[0]!.reason, 'worker_shutdown');
      assert.equal(queueApi.getTask(queued.id)?.status, 'running', 'shutdown must leave the durable lease for restart recovery');
      const recovered = queueApi.recoverExpiredLeases(Date.now() + 120_000);
      assert.equal(recovered, 1);
      assert.equal(queueApi.getTask(queued.id)?.status, 'queued');
    });

    await check('Sovereign create_file safely reuses identical content but never overwrites different content', async () => {
      const originalCwd = process.cwd();
      process.chdir(tempDir);
      try {
        const toolExecutor = await import('../server/ai/toolExecutor.ts');
        const ctx = {
          uid: principalA.userId,
          lang: 'zh',
          authUserId: principalA.userId,
          urlProfileKey: '',
          sessionId: 'runtime-create-file-test',
          taskId: 'runtime-create-file-task',
          confirmed: true,
          isBoss: false,
          exclusiveFileCreate: true,
          sendToClient: () => undefined,
        } as unknown as import('../server/ai/toolExecutor.ts').VoiceToolContext;

        const first = await toolExecutor.executeVoiceServerTool(
          'create_file',
          { name: 'JARVIS-recovery-note.md', content: 'durable artifact body' },
          ctx,
        );
        assert.equal(first?.ok, true);

        const second = await toolExecutor.executeVoiceServerTool(
          'create_file',
          { name: 'JARVIS-recovery-note.md', content: 'durable artifact body' },
          ctx,
        );
        assert.equal(second?.ok, true);
        assert.equal(second?.reusedExisting, true);

        const third = await toolExecutor.executeVoiceServerTool(
          'create_file',
          { name: 'JARVIS-recovery-note.md', content: 'different body must never overwrite' },
          ctx,
        );
        assert.equal(third?.ok, false);
        const actual = fs.readFileSync(
          path.join(tempDir, 'data', 'ai-files', `user_${principalA.userId}`, 'JARVIS-recovery-note.md'),
          'utf8',
        );
        assert.equal(actual, 'durable artifact body');
      } finally {
        process.chdir(originalCwd);
      }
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

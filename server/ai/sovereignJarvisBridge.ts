/**
 * ONE Agent OS · Jarvis ↔ Sovereign lifecycle bridge
 *
 * The existing Jarvis computer-use engine remains the execution authority for real Mac
 * actions. This adapter mirrors its durable lifecycle into Sovereign Core so planning,
 * task history, recovery and verification can converge on one event spine without
 * replacing or weakening the proven desktop-control path.
 *
 * Important boundaries:
 * - This is an event/lifecycle bridge, not a second executor.
 * - It never invokes a model, desktop tool, browser action, or approval on its own.
 * - It does not write unified memories or change couple 00001/00002 memory boundaries.
 * - Only a Jarvis terminal result explicitly marked completed_verified + verified=true
 *   becomes Sovereign TaskCompleted. Unverified/partial outcomes fail closed.
 */
import { getDurableTask } from './jarvisDurableStore.ts';
import { buildPrincipal } from '../sovereignCore/securityGovernance.ts';
import { getSharedSovereignCoreDb } from '../sovereignCore/db.ts';
import { SovereignEventBus } from '../sovereignCore/eventBus.ts';
import { getSharedAgentHeart, type AgentHeart } from '../sovereignCore/agentHeart.ts';

export interface JarvisLifecycleEvent {
  type: 'task_started' | 'progress' | 'action' | 'vision' | 'book_payload' | 'confirm_required' | 'done';
  taskId?: string;
  seq?: number;
  step?: number;
  ok?: boolean;
  verified?: boolean;
  terminalStatus?: string;
  sent?: boolean;
  blockedByPolicy?: boolean;
  desktopOffline?: boolean;
  text?: string;
  action?: string;
  summary?: string;
  confirmPayload?: {
    step?: number;
    action?: string;
    reason?: string;
    riskTier?: string;
  };
}

export interface JarvisTaskSnapshot {
  id: string;
  userId: string;
  goal: string;
  contract?: {
    id?: string;
    intentCategory?: string;
    riskTier?: string;
    maxSteps?: number;
    postConditions?: unknown[];
  };
}

export interface JarvisSovereignBridgeDependencies {
  getEventBus?: () => SovereignEventBus;
  getHeart?: () => AgentHeart;
  getTask?: (taskId: string) => JarvisTaskSnapshot | null;
}

let sharedBridgeEventBus: SovereignEventBus | null = null;

function getSharedBridgeEventBus(): SovereignEventBus {
  if (!sharedBridgeEventBus) {
    sharedBridgeEventBus = new SovereignEventBus(getSharedSovereignCoreDb());
  }
  return sharedBridgeEventBus;
}

type BusTask = ReturnType<SovereignEventBus['getTask']>;

function isTerminal(status: string): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function safeJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function emitBridgeEvent(
  bus: SovereignEventBus,
  input: {
    taskId: string;
    sessionId: string;
    ownerId: string;
    sourceTaskId: string;
    sourceSeq: number;
    suffix: string;
    type: Parameters<SovereignEventBus['emit']>[0]['type'];
    payload: Record<string, unknown>;
  },
): void {
  bus.emit({
    taskId: input.taskId,
    sessionId: input.sessionId,
    ownerId: input.ownerId,
    type: input.type,
    module: 'kernel',
    idempotencyKey: `jarvis:${input.sourceTaskId}:${input.sourceSeq}:${input.suffix}`,
    payload: {
      source: 'jarvis_computer_use',
      sourceTaskId: input.sourceTaskId,
      sourceSeq: input.sourceSeq,
      ...input.payload,
    },
  });
}

/**
 * Creates an injectable bridge for deterministic tests. Production uses the shared
 * Sovereign event bus and Agent Heart with the existing durable Jarvis task ledger.
 */
export function createJarvisSovereignBridge(
  deps: JarvisSovereignBridgeDependencies = {},
): (event: JarvisLifecycleEvent) => boolean {
  const getEventBus = deps.getEventBus || getSharedBridgeEventBus;
  const getHeart = deps.getHeart || getSharedAgentHeart;
  const getTask = deps.getTask || ((taskId: string) => getDurableTask(taskId));

  return (event: JarvisLifecycleEvent): boolean => {
    if (!event.taskId || !Number.isInteger(event.seq) || Number(event.seq) < 1) return false;
    if (event.type === 'vision' || event.type === 'book_payload') return false;

    const sourceTaskId = event.taskId;
    const sourceSeq = Number(event.seq);
    const snapshot = getTask(sourceTaskId);
    if (!snapshot?.userId || !snapshot.goal) return false;

    const bus = getEventBus();
    const heart = getHeart();
    heart.recordActivity('jarvis_computer_use', event.type, {
      taskId: sourceTaskId,
      eventSeq: sourceSeq,
      terminalStatus: event.terminalStatus || null,
    });
    if (event.type === 'task_started') {
      heart.setOrganStatus('jarvis_computer_use', 'ready', undefined, {
        lastTaskId: sourceTaskId,
        taskState: 'running',
      });
    } else if (event.type === 'done') {
      heart.setOrganStatus(
        'jarvis_computer_use',
        event.desktopOffline ? 'offline' : 'standby',
        event.desktopOffline ? 'The paired Mac relay reported offline.' : undefined,
        {
          lastTaskId: sourceTaskId,
          terminalStatus: event.terminalStatus || 'unknown',
          verified: event.verified === true,
        },
      );
    }
    // The bridge is observational only. It uses the authenticated owner ID and read-tier
    // principal; it never accesses private memories or requests additional permissions.
    const principal = buildPrincipal({ userId: snapshot.userId, isBoss: false, tier: 'read' });
    const sessionId = `jarvis:${sourceTaskId}`;
    const { task: mirror } = bus.createTask({
      principal,
      sessionId,
      goal: snapshot.goal,
      idempotencyKey: `jarvis-computer-use:${sourceTaskId}`,
      maxSteps: snapshot.contract?.maxSteps || 20,
      timeoutMs: 24 * 60 * 60 * 1000,
    });

    let current: BusTask = bus.getTask(mirror.taskId);
    if (!current) return false;

    // Recover safely if a process stopped between creating the mirror and its first transition.
    if (current.status === 'created') {
      current = bus.transitionTask(current.taskId, 'planning');
    }
    if (current.status === 'planning') {
      emitBridgeEvent(bus, {
        taskId: current.taskId,
        sessionId,
        ownerId: current.ownerId,
        sourceTaskId,
        sourceSeq,
        suffix: 'goal-understood',
        type: 'GoalUnderstood',
        payload: {
          objective: snapshot.goal,
          intentCategory: snapshot.contract?.intentCategory || 'general_computer_use',
          riskTier: snapshot.contract?.riskTier || 'unknown',
          taskContractId: snapshot.contract?.id || null,
          postConditions: snapshot.contract?.postConditions || [],
          maxSteps: snapshot.contract?.maxSteps || null,
          executionAuthority: 'jarvis_computer_use_engine',
        },
      });
      current = bus.transitionTask(current.taskId, 'running', {
        checkpoint: {
          source: 'jarvis_computer_use',
          sourceTaskId,
          taskContractId: snapshot.contract?.id || null,
        },
      });
    }

    if (isTerminal(current.status)) return true;

    const emit = (
      suffix: string,
      type: Parameters<SovereignEventBus['emit']>[0]['type'],
      payload: Record<string, unknown>,
    ) => emitBridgeEvent(bus, {
      taskId: current!.taskId,
      sessionId,
      ownerId: current!.ownerId,
      sourceTaskId,
      sourceSeq,
      suffix,
      type,
      payload,
    });

    if (event.type === 'task_started') {
      // GoalUnderstood and TaskCreated are durable in Sovereign Core. The actual Jarvis
      // plan remains authoritative and is intentionally not mislabeled as a Sovereign DAG.
      return true;
    }

    if (event.type === 'confirm_required') {
      if (current.status === 'running' || current.status === 'planning') {
        current = bus.transitionTask(current.taskId, 'waiting_approval', {
          checkpoint: {
            ...safeJsonObject(current.checkpointJson),
            source: 'jarvis_computer_use',
            sourceTaskId,
            pendingStep: event.confirmPayload?.step ?? event.step ?? null,
          },
        });
      }
      emit('approval-requested', 'ToolRequested', {
        step: event.confirmPayload?.step ?? event.step ?? null,
        action: event.confirmPayload?.action || 'desktop_action',
        reason: event.confirmPayload?.reason || event.summary || '',
        riskTier: event.confirmPayload?.riskTier || 'unknown',
        requiresHumanApproval: true,
        executed: false,
      });
      return true;
    }

    if (event.type === 'progress') {
      const message = String(event.text || '');
      if (current.status === 'waiting_approval') {
        current = bus.transitionTask(current.taskId, 'running', {
          checkpoint: {
            ...safeJsonObject(current.checkpointJson),
            source: 'jarvis_computer_use',
            sourceTaskId,
            lastProgress: message.slice(0, 240),
          },
        });
      } else if (
        current.status === 'paused' &&
        /断点续跑|恢复执行|resum(?:e|ing)|reconnect/i.test(message)
      ) {
        current = bus.startRecovery(current.taskId, current.ownerId, message.slice(0, 240));
        current = bus.transitionTask(current.taskId, 'running', {
          checkpoint: {
            ...safeJsonObject(current.checkpointJson),
            source: 'jarvis_computer_use',
            sourceTaskId,
          },
        });
      }
      return true;
    }

    if (event.type === 'action') {
      emit('tool-executed', 'ToolExecuted', {
        step: event.step ?? null,
        action: event.action || 'desktop_action',
        ok: event.ok === true,
        verified: event.verified === true,
        sent: event.sent === true,
        blockedByPolicy: event.blockedByPolicy === true,
        summary: String(event.summary || '').slice(0, 400),
      });
      if (event.ok === true && event.verified === true) {
        emit('evidence-collected', 'EvidenceCollected', {
          step: event.step ?? null,
          evidenceType: 'jarvis_step_receipt',
          verified: true,
          summary: String(event.summary || '').slice(0, 300),
        });
      }
      return true;
    }

    if (event.type === 'done') {
      const terminalStatus = String(event.terminalStatus || 'failed');
      const isVerifiedCompletion = event.ok === true &&
        event.verified === true &&
        terminalStatus === 'completed_verified';

      if (terminalStatus === 'needs_user_action' || terminalStatus === 'awaiting_confirm') {
        if (current.status !== 'paused') {
          if (current.status === 'waiting_approval') {
            current = bus.transitionTask(current.taskId, 'paused', {
              lastError: String(event.summary || 'Waiting for user action').slice(0, 300),
            });
          } else if (current.status === 'running' || current.status === 'planning') {
            current = bus.transitionTask(current.taskId, 'paused', {
              lastError: String(event.summary || 'Waiting for user action').slice(0, 300),
            });
          }
        }
        return true;
      }

      if (terminalStatus === 'cancelled') {
        if (current.status !== 'cancelled' && current.status !== 'completed') {
          bus.cancelTask(current.taskId, current.ownerId, String(event.summary || 'Cancelled from Jarvis'));
        }
        return true;
      }

      if (isVerifiedCompletion) {
        if (current.status !== 'running' && current.status !== 'recovering') {
          if (current.status === 'paused' || current.status === 'waiting_approval') {
            current = bus.transitionTask(current.taskId, 'running');
          }
        }
        if (current.status === 'running' || current.status === 'recovering') {
          emit('result-verified', 'ResultVerified', {
            verified: true,
            terminalStatus,
            summary: String(event.summary || '').slice(0, 500),
            verificationAuthority: 'jarvis_task_contract_and_observed_receipts',
          });
          current = bus.transitionTask(current.taskId, 'completed', {
            report: {
              source: 'jarvis_computer_use',
              sourceTaskId,
              verified: true,
              terminalStatus,
              summary: String(event.summary || '').slice(0, 800),
            },
          });
          emit('task-completed', 'TaskCompleted', {
            verified: true,
            terminalStatus,
            summary: String(event.summary || '').slice(0, 500),
          });
        }
        return true;
      }

      // A self-reported, partial, or unverified result must never become TaskCompleted.
      if (!isTerminal(current.status)) {
        current = bus.transitionTask(current.taskId, 'failed', {
          lastError: `Jarvis outcome not verified (${terminalStatus}): ${String(event.summary || '').slice(0, 240)}`,
          report: {
            source: 'jarvis_computer_use',
            sourceTaskId,
            verified: false,
            terminalStatus,
            summary: String(event.summary || '').slice(0, 800),
          },
        });
        emit('task-failed', 'TaskFailed', {
          verified: false,
          terminalStatus,
          reason: 'The Jarvis task did not produce a verified completion receipt.',
          summary: String(event.summary || '').slice(0, 500),
        });
      }
      return true;
    }

    return false;
  };
}

export const mirrorJarvisEventToSovereignCore = createJarvisSovereignBridge();

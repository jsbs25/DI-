import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiLearningStates } from '../../../src/db/schema.ts';
import { retrieveHybridRag } from '../rag/retrieve.ts';
import { aiToolRegistry, evaluateSafeArithmetic, type ToolExecutionContext } from './registry.ts';

export interface ToolAuditEntry {
  id: string;
  userId: string;
  toolName: string;
  status: 'ok' | 'validation_error' | 'timeout' | 'error';
  durationMs: number;
  timestamp: number;
  error?: string;
}

const MAX_AUDIT_ENTRIES = 200;
const auditTrail: ToolAuditEntry[] = [];

function pushAudit(entry: ToolAuditEntry): void {
  auditTrail.push(entry);
  if (auditTrail.length > MAX_AUDIT_ENTRIES) {
    auditTrail.splice(0, auditTrail.length - MAX_AUDIT_ENTRIES);
  }
}

export function getRecentToolAudits(userId: string, limit = 30): ToolAuditEntry[] {
  return auditTrail.filter((e) => e.userId === userId).slice(-limit).reverse();
}

/**
 * Deterministic spaced-repetition mastery calculation (SM-2 inspired).
 * Deterministic code owns intervals, mastery scores, and mistake profiles — LLM never guesses them.
 */
export function computeDeterministicReviewUpdate(params: {
  prevMastery: number;
  prevIntervalHours: number;
  prevMistakes: number;
  correct: boolean;
  confidence: number;
}): {
  masteryScore: number;
  reviewIntervalHours: number;
  mistakeCount: number;
  nextReviewAt: Date;
} {
  const clampedConf = Math.max(0.2, Math.min(1, params.confidence));
  let masteryScore = params.prevMastery;
  let reviewIntervalHours = params.prevIntervalHours || 12;
  let mistakeCount = params.prevMistakes || 0;

  if (params.correct) {
    masteryScore = Math.min(100, Number((masteryScore + (100 - masteryScore) * 0.28 * clampedConf + 6).toFixed(2)));
    reviewIntervalHours = Math.min(24 * 60, Math.round(reviewIntervalHours * (1.7 + clampedConf * 0.6)));
  } else {
    mistakeCount += 1;
    masteryScore = Math.max(0, Number((masteryScore * 0.78 - 5).toFixed(2)));
    reviewIntervalHours = Math.max(4, Math.round(reviewIntervalHours * 0.35));
  }

  const nextReviewAt = new Date(Date.now() + reviewIntervalHours * 3600_000);
  return { masteryScore, reviewIntervalHours, mistakeCount, nextReviewAt };
}

let builtInsRegistered = false;

export function registerDefaultAiTools(): void {
  if (builtInsRegistered) return;
  builtInsRegistered = true;

  aiToolRegistry.register({
    name: 'calculate_math',
    description: 'Safely evaluate deterministic mathematical calculations without approximation.',
    timeoutMs: 1500,
    schema: z.object({
      expression: z.string().min(1).max(200),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'Arithmetic expression e.g. (12.5 * 8) + 4' },
      },
      required: ['expression'],
    },
    handler: async ({ expression }) => {
      const value = evaluateSafeArithmetic(expression);
      return { expression, result: value };
    },
  });

  aiToolRegistry.register({
    name: 'search_knowledge_base',
    description: 'Search the user private and shared RAG knowledge base with permission filtering.',
    timeoutMs: 4000,
    schema: z.object({
      query: z.string().min(1).max(400),
      topK: z.number().int().min(1).max(10).optional().default(4),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query text' },
        topK: { type: 'integer', description: 'Number of results (1-10)' },
      },
      required: ['query'],
    },
    handler: async ({ query, topK }, ctx) => {
      const hits = await retrieveHybridRag({
        userId: ctx.userId,
        allowedScopes: ctx.allowedScopes,
        query,
        topK,
      });
      return {
        query,
        hits: hits.map((h) => ({
          docId: h.docId,
          title: h.title,
          snippet: h.snippet,
          score: h.score,
          sourceUrl: h.sourceUrl,
        })),
      };
    },
  });

  aiToolRegistry.register({
    name: 'record_learning_attempt',
    description: 'Update deterministic mastery score, spaced-repetition review interval, and mistake log for a study topic.',
    timeoutMs: 3500,
    schema: z.object({
      topicKey: z.string().min(1).max(120),
      correct: z.boolean(),
      confidence: z.number().min(0).max(1).optional().default(0.8),
      mistakeNote: z.string().max(240).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        topicKey: { type: 'string', description: 'Topic identifier, e.g. arabic_root_ktb' },
        correct: { type: 'boolean', description: 'Whether the learner answered correctly' },
        confidence: { type: 'number', description: 'Confidence 0.0-1.0' },
        mistakeNote: { type: 'string', description: 'Optional concise mistake summary' },
      },
      required: ['topicKey', 'correct'],
    },
    handler: async ({ topicKey, correct, confidence, mistakeNote }, ctx) => {
      if (ctx.isTemporary || !isCloudSqlConfigured()) {
        const calc = computeDeterministicReviewUpdate({
          prevMastery: 50,
          prevIntervalHours: 12,
          prevMistakes: 0,
          correct,
          confidence,
        });
        return {
          topicKey,
          persisted: false,
          masteryScore: calc.masteryScore,
          reviewIntervalHours: calc.reviewIntervalHours,
          nextReviewAt: calc.nextReviewAt.toISOString(),
        };
      }

      const existing = await db
        .select()
        .from(aiLearningStates)
        .where(and(eq(aiLearningStates.userId, ctx.userId), eq(aiLearningStates.topicKey, topicKey)))
        .limit(1);

      const prev = existing[0];
      const calc = computeDeterministicReviewUpdate({
        prevMastery: prev ? Number(prev.masteryScore) : 20,
        prevIntervalHours: prev?.reviewIntervalHours ?? 12,
        prevMistakes: prev?.mistakeCount ?? 0,
        correct,
        confidence,
      });

      const prevMistakesList = Array.isArray(prev?.mistakesJson) ? prev.mistakesJson : [];
      const updatedMistakes =
        !correct && mistakeNote
          ? [...prevMistakesList.slice(-19), { note: mistakeNote, at: new Date().toISOString() }]
          : prevMistakesList;

      await db
        .insert(aiLearningStates)
        .values({
          id: prev?.id || randomUUID(),
          userId: ctx.userId,
          topicKey,
          masteryScore: String(calc.masteryScore),
          reviewIntervalHours: calc.reviewIntervalHours,
          mistakeCount: calc.mistakeCount,
          mistakesJson: updatedMistakes,
          nextReviewAt: calc.nextReviewAt,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [aiLearningStates.userId, aiLearningStates.topicKey],
          set: {
            masteryScore: String(calc.masteryScore),
            reviewIntervalHours: calc.reviewIntervalHours,
            mistakeCount: calc.mistakeCount,
            mistakesJson: updatedMistakes,
            nextReviewAt: calc.nextReviewAt,
            updatedAt: new Date(),
          },
        });

      return {
        topicKey,
        persisted: true,
        masteryScore: calc.masteryScore,
        reviewIntervalHours: calc.reviewIntervalHours,
        mistakeCount: calc.mistakeCount,
        nextReviewAt: calc.nextReviewAt.toISOString(),
      };
    },
  });
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: string;
  output?: Record<string, unknown>;
  error?: string;
  degraded?: boolean;
  durationMs: number;
  auditId: string;
}

export async function executeControlledTool(
  toolName: string,
  rawArgs: unknown,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  registerDefaultAiTools();
  const startedAt = Date.now();
  const auditId = randomUUID();

  const validation = aiToolRegistry.validateArguments(toolName, rawArgs);
  if (!validation.ok) {
    const durationMs = Date.now() - startedAt;
    pushAudit({
      id: auditId,
      userId: ctx.userId,
      toolName,
      status: 'validation_error',
      durationMs,
      timestamp: Date.now(),
      error: validation.error,
    });
    return { ok: false, toolName, error: validation.error, durationMs, auditId };
  }

  const tool = aiToolRegistry.get(toolName)!;
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`TOOL_TIMEOUT:${tool.timeoutMs}ms`)), tool.timeoutMs);
    });

    const output = await Promise.race([tool.handler(validation.data, ctx), timeoutPromise]);
    const durationMs = Date.now() - startedAt;
    pushAudit({
      id: auditId,
      userId: ctx.userId,
      toolName,
      status: 'ok',
      durationMs,
      timestamp: Date.now(),
    });
    return { ok: true, toolName, output, durationMs, auditId };
  } catch (err: any) {
    const durationMs = Date.now() - startedAt;
    const msg = String(err?.message || 'Tool execution failed');
    const isTimeout = msg.startsWith('TOOL_TIMEOUT:');
    pushAudit({
      id: auditId,
      userId: ctx.userId,
      toolName,
      status: isTimeout ? 'timeout' : 'error',
      durationMs,
      timestamp: Date.now(),
      error: msg,
    });
    return {
      ok: false,
      toolName,
      error: isTimeout ? 'Tool timed out and degraded safely.' : msg,
      degraded: isTimeout,
      durationMs,
      auditId,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

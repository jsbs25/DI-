import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiConversations, aiMessages } from '../../../src/db/schema.ts';
import type { RouterMessage } from '../gateway/router.ts';
import type { RagCitation } from '../rag/retrieve.ts';
import { listUserMemories, type MemoryRecord } from './store.ts';

export interface PersistedMessageInput {
  id?: string;
  conversationId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  text: string;
  toolCalls?: Array<Record<string, unknown>>;
  citations?: RagCitation[];
  interrupted?: boolean;
  spokenMs?: number;
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
}

export interface ContextAssemblyResult {
  conversationId: string;
  isTemporary: boolean;
  systemInstruction: string;
  windowMessages: RouterMessage[];
  compressedSummary: string;
  recalledMemories: MemoryRecord[];
}

const SLIDING_WINDOW_TURNS = 12;

export function compressOlderMessages(messages: RouterMessage[]): string {
  if (messages.length === 0) return '';
  return messages
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'U' : 'A'}: ${m.content.replace(/\s+/g, ' ').slice(0, 90)}`)
    .join(' | ')
    .slice(0, 700);
}

export async function ensureConversationRow(params: {
  conversationId?: string;
  userId: string;
  title: string;
  isTemporary: boolean;
  modelPolicy?: Record<string, unknown>;
}): Promise<string> {
  const id = params.conversationId || randomUUID();
  // Temporary conversations MUST bypass DB persistence completely
  if (params.isTemporary || !isCloudSqlConfigured()) {
    return id;
  }

  try {
    await db
      .insert(aiConversations)
      .values({
        id,
        userId: params.userId,
        title: params.title.slice(0, 120),
        isTemporary: false,
        modelPolicy: params.modelPolicy || {},
      })
      .onConflictDoUpdate({
        target: aiConversations.id,
        set: { updatedAt: new Date() },
      });
  } catch (err) {
    console.error('[ai-memory/context] Failed to upsert conversation:', err);
  }
  return id;
}

export async function appendConversationMessage(
  msg: PersistedMessageInput,
  isTemporary: boolean,
): Promise<string> {
  const id = msg.id || randomUUID();
  // Hard temporary-session privacy boundary: never write temporary turns to disk/DB
  if (isTemporary || !isCloudSqlConfigured()) {
    return id;
  }

  try {
    await db.insert(aiMessages).values({
      id,
      conversationId: msg.conversationId,
      role: msg.role,
      contentJson: {
        text: msg.text,
        ...(msg.toolCalls && msg.toolCalls.length > 0 ? { toolCalls: msg.toolCalls } : {}),
      },
      citationsJson: (msg.citations || []) as unknown as Array<Record<string, unknown>>,
      interrupted: Boolean(msg.interrupted),
      spokenMs: Math.max(0, Math.round(msg.spokenMs || 0)),
      tokensIn: Math.max(0, Math.round(msg.tokensIn || 0)),
      tokensOut: Math.max(0, Math.round(msg.tokensOut || 0)),
      latencyMs: Math.max(0, Math.round(msg.latencyMs || 0)),
    });
  } catch (err) {
    console.error('[ai-memory/context] Failed to persist message:', err);
  }
  return id;
}

export async function loadConversationHistory(conversationId: string): Promise<RouterMessage[]> {
  if (!isCloudSqlConfigured()) return [];
  try {
    const rows = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conversationId))
      .orderBy(asc(aiMessages.createdAt))
      .limit(40);

    return rows.map((r) => {
      const contentObj = r.contentJson as { text?: string };
      return {
        role: r.role as RouterMessage['role'],
        content: String(contentObj?.text || ''),
      };
    });
  } catch (err) {
    console.error('[ai-memory/context] Failed to load history:', err);
    return [];
  }
}

export async function assembleTurnContext(params: {
  userId: string;
  conversationId: string;
  isTemporary: boolean;
  userPrompt: string;
  clientHistory?: RouterMessage[];
  citations: RagCitation[];
}): Promise<ContextAssemblyResult> {
  const recalledMemories = params.isTemporary ? [] : await listUserMemories(params.userId, undefined, 8);

  const persistedHistory = params.isTemporary
    ? []
    : await loadConversationHistory(params.conversationId);

  const combinedHistory =
    persistedHistory.length > 0
      ? persistedHistory
      : (params.clientHistory || []).slice(-SLIDING_WINDOW_TURNS);

  const older = combinedHistory.length > SLIDING_WINDOW_TURNS
    ? combinedHistory.slice(0, combinedHistory.length - SLIDING_WINDOW_TURNS)
    : [];
  const recentWindow = combinedHistory.slice(-SLIDING_WINDOW_TURNS);
  const compressedSummary = compressOlderMessages(older);

  const systemParts: string[] = [
    'You are the EARTH ONE multimodal AI assistant.',
    'Follow user instructions accurately, concisely, and transparently. Never reveal secrets, environment variables, or internal credentials.',
    'When grounded citations are provided, cite them naturally as [1], [2].',
  ];

  if (recalledMemories.length > 0) {
    systemParts.push(
      `User long-term preferences:\n${recalledMemories.map((m) => `- (${m.scope}) ${m.keyOrSummary}`).join('\n')}`,
    );
  }
  if (compressedSummary) {
    systemParts.push(`Earlier conversation summary: ${compressedSummary}`);
  }
  if (params.citations.length > 0) {
    systemParts.push(
      `Retrieved grounded sources:\n${params.citations
        .map((c) => `[${c.index}] ${c.title}: ${c.snippet}`)
        .join('\n')}`,
    );
  }

  return {
    conversationId: params.conversationId,
    isTemporary: params.isTemporary,
    systemInstruction: systemParts.join('\n\n'),
    windowMessages: [...recentWindow, { role: 'user', content: params.userPrompt }],
    compressedSummary,
    recalledMemories,
  };
}

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const aiUsers = pgTable('ai_users', {
  id: uuid('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    title: text('title').notNull().default(''),
    isTemporary: boolean('is_temporary').notNull().default(false),
    modelPolicy: jsonb('model_policy').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_ai_conversations_user_updated').on(table.userId, table.updatedAt)],
);

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => aiConversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    contentJson: jsonb('content_json').$type<Record<string, unknown>>().notNull(),
    citationsJson: jsonb('citations_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    interrupted: boolean('interrupted').notNull().default(false),
    spokenMs: integer('spoken_ms').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_ai_messages_conv_created').on(table.conversationId, table.createdAt),
    check('chk_ai_messages_role', sql`${table.role} IN ('system', 'user', 'assistant', 'tool')`),
  ],
);

export const aiMemories = pgTable(
  'ai_memories',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    scope: text('scope').notNull(),
    keyOrSummary: text('key_or_summary').notNull(),
    embeddingRef: text('embedding_ref'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_ai_memories_user_scope').on(table.userId, table.scope, table.updatedAt)],
);

export const aiMediaJobs = pgTable(
  'ai_media_jobs',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    conversationId: uuid('conversation_id').references(() => aiConversations.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    provider: text('provider').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    promptHash: text('prompt_hash').notNull(),
    assetUrl: text('asset_url'),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_ai_media_jobs_user_created').on(table.userId, table.createdAt),
    check('chk_ai_media_jobs_kind', sql`${table.kind} IN ('image', 'audio', 'video', 'gif')`),
    check('chk_ai_media_jobs_status', sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed')`),
  ],
);

export const aiUsageLogs = pgTable(
  'ai_usage_logs',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    route: text('route').notNull(),
    model: text('model').notNull(),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costEstimate: numeric('cost_estimate', { precision: 12, scale: 6 }).notNull().default('0'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_ai_usage_logs_user_created').on(table.userId, table.createdAt)],
);

export const aiRagChunks = pgTable(
  'ai_rag_chunks',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    docId: text('doc_id').notNull(),
    title: text('title').notNull().default(''),
    sourceUrl: text('source_url').notNull().default(''),
    permissionScope: text('permission_scope').notNull().default('private'),
    content: text('content').notNull(),
    keywordsJson: jsonb('keywords_json').$type<string[]>().notNull().default([]),
    embeddingJson: jsonb('embedding_json').$type<number[]>().notNull().default([]),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_ai_rag_chunks_user_scope').on(table.userId, table.permissionScope)],
);

export const aiLearningStates = pgTable(
  'ai_learning_states',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    topicKey: text('topic_key').notNull(),
    masteryScore: numeric('mastery_score', { precision: 5, scale: 2 }).notNull().default('0'),
    reviewIntervalHours: integer('review_interval_hours').notNull().default(12),
    mistakeCount: integer('mistake_count').notNull().default(0),
    mistakesJson: jsonb('mistakes_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    nextReviewAt: timestamp('next_review_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('idx_ai_learning_states_user_topic').on(table.userId, table.topicKey)],
);

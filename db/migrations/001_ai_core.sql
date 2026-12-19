-- 001_ai_core.sql
-- Core PostgreSQL schema for EARTH ONE Multimodal AI Assistant Core

CREATE TABLE IF NOT EXISTS ai_users (
  id UUID PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  is_temporary BOOLEAN NOT NULL DEFAULT FALSE,
  model_policy JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_updated
  ON ai_conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id UUID PRIMARY KEY,
  conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  content_json JSONB NOT NULL,
  citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  interrupted BOOLEAN NOT NULL DEFAULT FALSE,
  spoken_ms INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created
  ON ai_messages (conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS ai_memories (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  scope TEXT NOT NULL,
  key_or_summary TEXT NOT NULL,
  embedding_ref TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_memories_user_scope
  ON ai_memories (user_id, scope, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_media_jobs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  conversation_id UUID REFERENCES ai_conversations(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'audio', 'video', 'gif')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  provider TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  prompt_hash TEXT NOT NULL,
  asset_url TEXT,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_media_jobs_user_created
  ON ai_media_jobs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  route TEXT NOT NULL,
  model TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_estimate NUMERIC(12, 6) NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_created
  ON ai_usage_logs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_rag_chunks (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  doc_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  permission_scope TEXT NOT NULL DEFAULT 'private',
  content TEXT NOT NULL,
  keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_rag_chunks_user_scope
  ON ai_rag_chunks (user_id, permission_scope);

CREATE TABLE IF NOT EXISTS ai_learning_states (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  topic_key TEXT NOT NULL,
  mastery_score NUMERIC(5, 2) NOT NULL DEFAULT 0,
  review_interval_hours INTEGER NOT NULL DEFAULT 12,
  mistake_count INTEGER NOT NULL DEFAULT 0,
  mistakes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  next_review_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_learning_states_user_topic
  ON ai_learning_states (user_id, topic_key);

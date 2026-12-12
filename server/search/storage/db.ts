// 独立索引存储（M3）：node:sqlite + FTS5(BM25)。
// 选型如实说明：VPS 1核1G，OpenSearch(JVM堆≥512MB)+Redis+PostgreSQL+pgvector
// 与主应用共存不可行，故用 SQLite WAL 单文件：frontier/文档/FTS/版本/指标同库分表。
// 仓库已有 DatabaseSync 先例。索引与现有服务数据隔离（独立文件）。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type SearchDb = DatabaseSync;

export function openSearchDb(dbPath: string): SearchDb {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA foreign_keys=ON;
    PRAGMA cache_size=-8000;

    CREATE TABLE IF NOT EXISTS documents (
      document_id TEXT PRIMARY KEY,
      canonical_url TEXT NOT NULL UNIQUE,
      original_url TEXT NOT NULL,
      domain TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      main_content TEXT NOT NULL DEFAULT '',
      headings TEXT NOT NULL DEFAULT '[]',
      language TEXT NOT NULL DEFAULT 'und',
      publication_date TEXT,
      modified_date TEXT,
      first_discovered_at TEXT NOT NULL,
      last_fetched_at TEXT NOT NULL,
      last_verified_at TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      simhash TEXT NOT NULL DEFAULT '',
      canonical_document_id TEXT,
      source_type TEXT NOT NULL DEFAULT 'web',
      discovery_source TEXT NOT NULL DEFAULT 'one-crawler',
      crawl_status TEXT NOT NULL DEFAULT 'fetched',
      index_status TEXT NOT NULL DEFAULT 'indexed',
      quality_signals TEXT NOT NULL DEFAULT '{}',
      freshness_signals TEXT NOT NULL DEFAULT '{}',
      link_information TEXT NOT NULL DEFAULT '{}',
      permissions_and_usage_metadata TEXT NOT NULL DEFAULT '{}',
      author TEXT,
      etag TEXT,
      last_modified_header TEXT,
      next_recrawl_at TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      vector TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_documents_domain ON documents(domain);
    CREATE INDEX IF NOT EXISTS idx_documents_hash ON documents(content_hash);
    CREATE INDEX IF NOT EXISTS idx_documents_recrawl ON documents(next_recrawl_at);
    CREATE INDEX IF NOT EXISTS idx_documents_language ON documents(language);

    CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
      document_id UNINDEXED, title, description, content,
      tokenize='unicode61 remove_diacritics 1'
    );

    CREATE TABLE IF NOT EXISTS document_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      changed_at TEXT NOT NULL,
      change_kind TEXT NOT NULL DEFAULT 'update'
    );
    CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id);

    -- 持久 Frontier（M2-B）：P0-P4、重试退避、死信、按域名调度、预算背压
    CREATE TABLE IF NOT EXISTS frontier (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      domain TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 3,
      depth INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'queued',  -- queued|fetching|done|failed|dead|blocked_robots
      discovery_source TEXT NOT NULL DEFAULT 'seed',
      discovered_from TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      etag TEXT,
      last_modified_header TEXT,
      sitemap_lastmod TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_frontier_claim ON frontier(status, priority, next_attempt_at);
    CREATE INDEX IF NOT EXISTS idx_frontier_domain ON frontier(domain, status);

    CREATE TABLE IF NOT EXISTS domain_state (
      domain TEXT PRIMARY KEY,
      robots_status TEXT NOT NULL DEFAULT 'unknown',
      robots_body TEXT,
      robots_fetched_at INTEGER NOT NULL DEFAULT 0,
      crawl_delay_ms INTEGER,
      last_fetch_at INTEGER NOT NULL DEFAULT 0,
      fetched_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      robots_blocked_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS crawl_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      domain TEXT NOT NULL,
      outcome TEXT NOT NULL,  -- fetched|not_modified|robots_blocked|failed|dead|skipped_duplicate
      http_status INTEGER,
      bytes INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_crawl_log_at ON crawl_log(at);

    CREATE TABLE IF NOT EXISTS search_metrics (
      key TEXT PRIMARY KEY,
      value REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0
    );

    -- ONE ADAPTIVE WEB ENGINE 兼容数据库：每次适配尝试的成败/失败分类/诊断。
    -- 只记录仓库内静态注册适配器的运行结果，不存任何可执行代码。
    CREATE TABLE IF NOT EXISTS adapter_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      adapter_id TEXT NOT NULL,
      adapter_version TEXT NOT NULL,
      url TEXT NOT NULL,
      domain TEXT NOT NULL,
      content_type TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL,  -- success|failure|skipped
      failure_class TEXT,     -- empty_content|parse_error|unsupported_mime|not_implemented|too_large|internal_error
      diagnostic TEXT,
      content_length INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_adapter_attempts_adapter ON adapter_attempts(adapter_id, outcome);
    CREATE INDEX IF NOT EXISTS idx_adapter_attempts_at ON adapter_attempts(at);

    -- 知识图谱（关系型先行）：实体 + 带证据的关系。无证据不入表（应用层校验）。
    CREATE TABLE IF NOT EXISTS kg_entities (
      entity_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,  -- domain|author|document|topic|url
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      UNIQUE(type, normalized_name)
    );
    CREATE INDEX IF NOT EXISTS idx_kg_entities_name ON kg_entities(normalized_name);
    CREATE TABLE IF NOT EXISTS kg_relations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id TEXT NOT NULL REFERENCES kg_entities(entity_id),
      predicate TEXT NOT NULL,  -- published_on|authored|links_to|about
      object_id TEXT NOT NULL REFERENCES kg_entities(entity_id),
      evidence_url TEXT NOT NULL,
      evidence_snippet TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      confidence REAL NOT NULL,
      verification_status TEXT NOT NULL,  -- verified（结构性事实）|extracted（规则抽取，未人工核验）
      UNIQUE(subject_id, predicate, object_id, evidence_url)
    );
    CREATE INDEX IF NOT EXISTS idx_kg_relations_subject ON kg_relations(subject_id);
    CREATE INDEX IF NOT EXISTS idx_kg_relations_object ON kg_relations(object_id);
    CREATE INDEX IF NOT EXISTS idx_kg_relations_evidence ON kg_relations(evidence_url);

    -- 来源智能：每域名档案（由 crawl_log/domain_state/documents 派生刷新，
    -- 流行度不入评分；reliability 证据不足时为 NULL，不编造）。
    CREATE TABLE IF NOT EXISTS source_profiles (
      domain TEXT PRIMARY KEY,
      first_seen_at TEXT,
      last_fetch_at TEXT,
      last_verified_at TEXT,
      fetch_attempts INTEGER NOT NULL DEFAULT 0,
      fetch_successes INTEGER NOT NULL DEFAULT 0,
      success_rate REAL,
      robots_blocked INTEGER NOT NULL DEFAULT 0,
      robots_status TEXT NOT NULL DEFAULT 'unknown',
      indexed_documents INTEGER NOT NULL DEFAULT 0,
      quality_signals TEXT NOT NULL DEFAULT '{}',
      reliability REAL,
      reliability_basis TEXT,
      updated_at TEXT NOT NULL
    );

    -- 内容移除记录（takedown 审计）：谁、何时、为何、删了多少。
    CREATE TABLE IF NOT EXISTS takedown_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target TEXT NOT NULL,
      target_kind TEXT NOT NULL,  -- url|domain|retention
      reason TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL DEFAULT '',
      documents_removed INTEGER NOT NULL DEFAULT 0,
      frontier_removed INTEGER NOT NULL DEFAULT 0,
      relations_removed INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL
    );
  `);
  return db;
}

export function bumpMetric(db: SearchDb, key: string, delta = 1): void {
  try {
    db.prepare(
      `INSERT INTO search_metrics(key,value,updated_at) VALUES(?,?,?)
       ON CONFLICT(key) DO UPDATE SET value=value+excluded.value, updated_at=excluded.updated_at`,
    ).run(key, delta, Date.now());
  } catch { /* 指标失败不影响主流程 */ }
}

export function readMetrics(db: SearchDb): Record<string, number> {
  const rows = db.prepare('SELECT key,value FROM search_metrics').all() as Array<{ key: string; value: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

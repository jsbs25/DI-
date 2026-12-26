import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiTaskType,
  ApprovalStatus,
  BillingMode,
  CanonicalModelRecord,
  DataRetentionPolicy,
  DiscoveryRunRecord,
  ErrorCategory,
  EvaluationRunRecord,
  HealthStatus,
  ModelEndpointRecord,
  PrivacyMode,
  ProviderAdapterType,
  ProviderRecord,
  RoutingPolicyRecord,
  UsageLedgerRecord,
  UserTier,
} from './types.ts';
import { decryptSecret, encryptSecret, maskApiKey } from './crypto.ts';
import { TASK_METADATA } from './types.ts';
import type { EvalSuiteResult } from './evalSuite.ts';
import { EVAL_SYSTEM_ENDPOINT_ID, evalSuiteResultToReportJson } from './evalSuite.ts';
import { isSemanticMemoryEnabled, semanticLexicalScore } from '../ai/semanticMemory.ts';

const DB_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DB_PATH = process.env.EARTH_ONE_AI_DB_FILE || path.join(DB_DIR, 'one_ai.db');

/** 里程碑⑤：知识沉淀条目（ai_knowledge_entries 一行） */
export type KnowledgeEntrySource = 'eval' | 'task' | 'correction';
export type KnowledgeEntryStatus = 'active' | 'retired';

export interface KnowledgeEntryRecord {
  id: string;
  topic: string;
  question: string;
  bestAnswer: string;
  source: KnowledgeEntrySource;
  score: number;
  modelEndpoint: string;
  createdAt: string;
  status: KnowledgeEntryStatus;
}

/** 知识检索分词：拉丁词 + 中文二元组（与 memoryStore 同口径，本文件独立实现避免循环依赖） */
function knowledgeTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  const words = String(text || '').toLowerCase().match(/[a-z0-9_+-]{2,}/g) || [];
  for (const w of words) tokens.add(w);
  const clean = String(text || '').toLowerCase().replace(/[\s，。！？、,.!?;；:"'“”‘’()（）\[\]【】]/g, '');
  for (let i = 0; i < clean.length - 1; i += 1) tokens.add(clean.slice(i, i + 2));
  return tokens;
}

export class OneAiDatabase {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = customPath || DB_PATH;
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(finalPath);
    this.initPragmas();
    this.initTables();
    this.migrateEvalColumns();
    this.migrateAgentTaskColumns();
    this.seedDefaults();
    this.hydrateCredentialsFromEnv();
  }

  private initPragmas() {
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  /**
   * 评测基线前置步（只加列）：ai_model_evaluations.system_version。
   * suite_version 建表时已有；旧库只补 system_version，不改旧列、不删数据。
   */
  private migrateEvalColumns() {
    try {
      const cols = this.db.prepare('PRAGMA table_info(ai_model_evaluations)').all() as any[];
      const names = new Set(cols.map((c) => String(c.name)));
      if (!names.has('system_version')) {
        this.db.exec("ALTER TABLE ai_model_evaluations ADD COLUMN system_version TEXT NOT NULL DEFAULT ''");
      }
    } catch {
      // 表尚不存在时由 initTables 建表语句兜底
    }
  }

  /**
   * 里程碑② 规划器（只加列）：agent_task_sessions.plan_json / replan_count。
   * 里程碑③ 任务持久化（只加列）：step_cursor / budget_used / last_error / idempotency_keys_json。
   * 旧库只补列，不改旧列、不删数据；关引擎后残留列无害。
   */
  private migrateAgentTaskColumns() {
    try {
      const cols = this.db.prepare('PRAGMA table_info(agent_task_sessions)').all() as any[];
      const names = new Set(cols.map((c) => String(c.name)));
      if (!names.has('plan_json')) {
        this.db.exec('ALTER TABLE agent_task_sessions ADD COLUMN plan_json TEXT');
      }
      if (!names.has('replan_count')) {
        this.db.exec('ALTER TABLE agent_task_sessions ADD COLUMN replan_count INTEGER NOT NULL DEFAULT 0');
      }
      if (!names.has('step_cursor')) {
        this.db.exec('ALTER TABLE agent_task_sessions ADD COLUMN step_cursor INTEGER NOT NULL DEFAULT 0');
      }
      if (!names.has('budget_used')) {
        this.db.exec('ALTER TABLE agent_task_sessions ADD COLUMN budget_used INTEGER NOT NULL DEFAULT 0');
      }
      if (!names.has('last_error')) {
        this.db.exec('ALTER TABLE agent_task_sessions ADD COLUMN last_error TEXT');
      }
      if (!names.has('idempotency_keys_json')) {
        this.db.exec("ALTER TABLE agent_task_sessions ADD COLUMN idempotency_keys_json TEXT NOT NULL DEFAULT '[]'");
      }
    } catch {
      // 表尚不存在时由 initTables 建表语句兜底
    }
  }

  private initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        adapter_type TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key_encrypted TEXT NOT NULL DEFAULT '',
        api_key_mask TEXT NOT NULL DEFAULT '未配置',
        extra_config_json TEXT NOT NULL DEFAULT '{}',
        billing_mode TEXT NOT NULL DEFAULT 'free_only',
        allow_paid_overflow INTEGER NOT NULL DEFAULT 0,
        daily_usd_cap REAL NOT NULL DEFAULT 0,
        monthly_usd_cap REAL NOT NULL DEFAULT 0,
        current_day_spend_usd REAL NOT NULL DEFAULT 0,
        current_month_spend_usd REAL NOT NULL DEFAULT 0,
        spend_day_key TEXT NOT NULL DEFAULT '',
        spend_month_key TEXT NOT NULL DEFAULT '',
        zdr_enabled_account INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS canonical_models (
        canonical_id TEXT PRIMARY KEY,
        family TEXT NOT NULL,
        display_name TEXT NOT NULL,
        model_version TEXT NOT NULL DEFAULT 'latest',
        category TEXT NOT NULL DEFAULT 'chat',
        context_length INTEGER NOT NULL DEFAULT 32768,
        max_output_tokens INTEGER NOT NULL DEFAULT 4096,
        supports_streaming INTEGER NOT NULL DEFAULT 1,
        supports_images INTEGER NOT NULL DEFAULT 0,
        supports_audio INTEGER NOT NULL DEFAULT 0,
        supports_video INTEGER NOT NULL DEFAULT 0,
        supports_tools INTEGER NOT NULL DEFAULT 0,
        supports_structured_output INTEGER NOT NULL DEFAULT 0,
        supports_code INTEGER NOT NULL DEFAULT 1,
        supported_languages_json TEXT NOT NULL DEFAULT '["zh","en"]',
        license_type TEXT NOT NULL DEFAULT 'proprietary',
        commercial_allowed INTEGER NOT NULL DEFAULT 1,
        official_doc_url TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS model_endpoints (
        endpoint_id TEXT PRIMARY KEY,
        canonical_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        upstream_model_id TEXT NOT NULL,
        api_type TEXT NOT NULL DEFAULT 'openai_chat',
        is_free_tier INTEGER NOT NULL DEFAULT 0,
        free_quota_note TEXT NOT NULL DEFAULT '',
        free_quota_updated_at TEXT NOT NULL DEFAULT '',
        input_price_per_1m REAL NOT NULL DEFAULT 0,
        output_price_per_1m REAL NOT NULL DEFAULT 0,
        may_train_on_prompts INTEGER NOT NULL DEFAULT 0,
        data_retention_policy TEXT NOT NULL DEFAULT 'unknown',
        region_routing TEXT NOT NULL DEFAULT 'global',
        approval_status TEXT NOT NULL DEFAULT 'discovered',
        approved_by TEXT,
        approved_at TEXT,
        health_status TEXT NOT NULL DEFAULT 'healthy',
        cooldown_until INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        avg_ttft_ms INTEGER NOT NULL DEFAULT 900,
        avg_tps REAL NOT NULL DEFAULT 40,
        quality_score REAL NOT NULL DEFAULT 72,
        tool_reliability_score REAL NOT NULL DEFAULT 75,
        last_tested_at TEXT,
        last_error_category TEXT,
        last_error_message TEXT,
        discovery_source TEXT NOT NULL DEFAULT 'seed',
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        UNIQUE(provider_id, upstream_model_id),
        FOREIGN KEY(canonical_id) REFERENCES canonical_models(canonical_id) ON DELETE CASCADE,
        FOREIGN KEY(provider_id) REFERENCES ai_providers(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_endpoints_lookup
        ON model_endpoints(approval_status, enabled, health_status, canonical_id);

      CREATE TABLE IF NOT EXISTS ai_routing_policies (
        task_type TEXT PRIMARY KEY,
        label_zh TEXT NOT NULL,
        label_en TEXT NOT NULL,
        weight_quality REAL NOT NULL,
        weight_cost REAL NOT NULL,
        weight_latency REAL NOT NULL,
        weight_health REAL NOT NULL,
        default_privacy_mode TEXT NOT NULL DEFAULT 'no_training',
        max_first_byte_timeout_ms INTEGER NOT NULL DEFAULT 4500,
        allow_paid_endpoints INTEGER NOT NULL DEFAULT 0,
        min_context_length INTEGER NOT NULL DEFAULT 8192,
        requires_vision INTEGER NOT NULL DEFAULT 0,
        requires_tools INTEGER NOT NULL DEFAULT 0,
        requires_structured_output INTEGER NOT NULL DEFAULT 0,
        preferred_families_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_model_evaluations (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT NOT NULL,
        suite_version TEXT NOT NULL,
        system_version TEXT NOT NULL DEFAULT '',
        overall_score REAL NOT NULL,
        coding_score REAL NOT NULL,
        reasoning_score REAL NOT NULL,
        json_schema_score REAL NOT NULL,
        multilingual_score REAL NOT NULL,
        avg_ttft_ms INTEGER NOT NULL,
        passed_cases INTEGER NOT NULL,
        total_cases INTEGER NOT NULL,
        run_at TEXT NOT NULL,
        report_json TEXT NOT NULL,
        FOREIGN KEY(endpoint_id) REFERENCES model_endpoints(endpoint_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS ai_usage_ledger (
        request_id TEXT PRIMARY KEY,
        idempotency_key TEXT,
        user_id TEXT,
        user_tier TEXT NOT NULL,
        task_type TEXT NOT NULL,
        privacy_mode TEXT NOT NULL,
        selected_endpoint_id TEXT,
        fallback_chain_json TEXT NOT NULL DEFAULT '[]',
        failover_count INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        ttft_ms INTEGER NOT NULL DEFAULT 0,
        total_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        error_category TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ledger_user_time ON ai_usage_ledger(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_ledger_idem ON ai_usage_ledger(idempotency_key);

      -- 2026-12-11 AI 聊天每日轮次计数（按用户消息轮次计，UTC 日；与模型调用次数分开记）。
      -- 001/002 不限，其余每天 200 来回；SQLite 持久化，重启不丢。
      CREATE TABLE IF NOT EXISTS ai_chat_rounds (
        subject_key TEXT NOT NULL,
        day TEXT NOT NULL,
        rounds INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (subject_key, day)
      );

      -- 2026-12-11 AI 查词每日计数（仅词典查不到、走 AI 兜底的那次才记；词典命中不限）。
      -- 001/002 不限，其余每天 40 次；SQLite 持久化，重启不丢；与 ai_chat_rounds 同口径。
      CREATE TABLE IF NOT EXISTS ai_lookup_rounds (
        subject_key TEXT NOT NULL,
        day TEXT NOT NULL,
        rounds INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (subject_key, day)
      );

      CREATE TABLE IF NOT EXISTS ai_discovery_runs (
        run_id TEXT PRIMARY KEY,
        source_name TEXT NOT NULL,
        models_fetched INTEGER NOT NULL DEFAULT 0,
        new_endpoints_found INTEGER NOT NULL DEFAULT 0,
        deprecated_marked INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        error_log TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_admin_audit_logs (
        id TEXT PRIMARY KEY,
        admin_user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_task_sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL,
        intent_summary TEXT NOT NULL,
        module TEXT NOT NULL,
        steps_json TEXT NOT NULL DEFAULT '[]',
        payload_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        error_message TEXT,
        plan_json TEXT,
        replan_count INTEGER NOT NULL DEFAULT 0,
        step_cursor INTEGER NOT NULL DEFAULT 0,
        budget_used INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        idempotency_keys_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_sessions_user ON agent_task_sessions(user_id, updated_at);

      CREATE TABLE IF NOT EXISTS agent_pending_confirmations (
        confirm_token TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        preview_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- 里程碑① 工具中心审计（只加表，只写不读业务；评测/排查读）
      CREATE TABLE IF NOT EXISTS ai_tool_audit (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        session_id TEXT,
        user_id TEXT,
        tool_name TEXT NOT NULL,
        args_summary TEXT,
        ok INTEGER NOT NULL,
        error_code TEXT,
        duration_ms INTEGER,
        step_index INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tool_audit_tool_time ON ai_tool_audit(tool_name, created_at);
      CREATE INDEX IF NOT EXISTS idx_tool_audit_user_time ON ai_tool_audit(user_id, created_at);

      -- 里程碑⑤ 多模型协作 · 知识沉淀条目（只加表；开关 ONE_AI_TEACHER_DISTILL 关时只读不写新条目）
      CREATE TABLE IF NOT EXISTS ai_knowledge_entries (
        id TEXT PRIMARY KEY,
        topic TEXT NOT NULL DEFAULT '',
        question TEXT NOT NULL,
        best_answer TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'task',
        score REAL NOT NULL DEFAULT 0,
        model_endpoint TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_status_time ON ai_knowledge_entries(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_knowledge_topic ON ai_knowledge_entries(topic);

      -- 伙伴 Agent 后台任务主动汇报（2026-12-01 只加表）：任务在后台跑完后，
      -- 完成/失败汇报先落盘（重启不丢、按用户隔离），前端打开 AI 中心时拉取
      -- 未投递消息呈现并 ack 标记 delivered_at；WS 实时推送只是加速通道。
      CREATE TABLE IF NOT EXISTS ai_proactive_messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        task_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'completed',
        text TEXT NOT NULL,
        delivered_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_proactive_user_undelivered ON ai_proactive_messages(user_id, delivered_at, created_at);
    `);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const providers: Array<{
      id: string;
      name: string;
      adapterType: ProviderAdapterType;
      baseUrl: string;
      billingMode: BillingMode;
      dailyUsdCap: number;
      monthlyUsdCap: number;
      zdr: boolean;
      notes: string;
    }> = [
      {
        id: 'gemini',
        name: 'Google Gemini API',
        adapterType: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: '原生多模态/长上下文/实时语音引擎；Free Tier 受 Google 数据改进条款约束，Paid Tier 不用于训练。',
      },
      {
        id: 'groq',
        name: 'GroqCloud LPU',
        adapterType: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: true,
        notes: '超低延迟免费 Developer Tier；不训练模型，可在 Console 开启 ZDR。',
      },
      {
        id: 'cerebras',
        name: 'Cerebras Inference',
        adapterType: 'cerebras',
        baseUrl: 'https://api.cerebras.ai/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: true,
        notes: '默认 ZDR（零数据保留）+ 极速吞吐免费 Tier。',
      },
      {
        id: 'deepseek',
        name: 'DeepSeek Official API',
        adapterType: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        billingMode: 'capped_prepaid',
        dailyUsdCap: 1.5,
        monthlyUsdCap: 20,
        zdr: false,
        notes: 'DeepSeek-V3 / R1 深度推理与高性价比编码主力，受预算硬上限保护。',
      },
      {
        id: 'openrouter',
        name: 'OpenRouter Gateway',
        adapterType: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        billingMode: 'capped_prepaid',
        dailyUsdCap: 1.0,
        monthlyUsdCap: 15,
        zdr: true,
        notes: '全球 480+ 模型聚合与 ZDR 兜底网关；支持 :free 渠道与 ZDR 过滤。',
      },
      {
        id: 'kilo',
        name: 'Kilo AI Gateway',
        adapterType: 'kilo',
        baseUrl: 'https://api.kilo.ai/api/gateway',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: '零成本开箱即用共享免费池（kilo-auto/free / baidu/ernie-5.5-flash-preview:free，不传极高隐私数据；支持后台发现与 BYOK）。',
      },
      {
        id: 'qwen',
        name: '阿里云百炼 Qwen (DashScope)',
        adapterType: 'qwen',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        billingMode: 'capped_prepaid',
        dailyUsdCap: 1.0,
        monthlyUsdCap: 15,
        zdr: false,
        notes: '中文/多语种与视觉理解主力；企业商业版不用于训练。',
      },
      {
        id: 'zhipu',
        name: '智谱 AI GLM (BigModel)',
        adapterType: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: 'glm-4-flash 长期官方免费（带并发限制），中文结构化输出稳定。',
      },
      {
        id: 'workers_ai',
        name: 'Cloudflare Workers AI',
        adapterType: 'workers_ai',
        baseUrl: 'https://api.cloudflare.com/client/v4/accounts',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: true,
        notes: '每日 10,000 Neurons 免费额度；不用输入输出训练模型。',
      },
      {
        id: 'nvidia',
        name: 'NVIDIA NIM',
        adapterType: 'nvidia',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: 'build.nvidia.com 免费档（约 40 RPM）；OpenAI 兼容接口，仅用免费模型，配钥匙后才启用。',
      },
      {
        id: 'mistral',
        name: 'Mistral AI',
        adapterType: 'mistral',
        baseUrl: 'https://api.mistral.ai/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: 'La Plateforme 免费档（带速率限制的免费额度）；仅用免费档模型，配钥匙后才启用。',
      },
      {
        id: 'huggingface',
        name: 'Hugging Face Inference Providers',
        adapterType: 'huggingface',
        baseUrl: 'https://router.huggingface.co/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: '开源生态发现与长尾推理验证路由。',
      },
      {
        id: 'sambanova',
        name: 'SambaNova Cloud',
        adapterType: 'sambanova',
        baseUrl: 'https://api.sambanova.ai/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: '2026-12 永久免费档（免信用卡，20 RPM / 200K TPD）：gpt-oss-120b、gemma-4-31B-it。',
      },
      {
        id: 'github_models',
        name: 'GitHub Models',
        adapterType: 'github_models',
        baseUrl: 'https://models.inference.ai.azure.com',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: false,
        notes: 'GitHub 免费模型池（免信用卡，15 RPM / 150-1000 RPD）：GPT-4.1、DeepSeek-R1、Llama-3.3。',
      },
      {
        id: 'ovhcloud',
        name: 'OVHcloud AI Endpoints',
        adapterType: 'ovhcloud',
        baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
        billingMode: 'free_only',
        dailyUsdCap: 0,
        monthlyUsdCap: 0,
        zdr: true,
        notes: '免账号免Key匿名免费兜底（2 RPM/IP）：gpt-oss-120b、Qwen3.8-27B、Mistral-Small。',
      },
    ];

    const insertProvider = this.db.prepare(`
      INSERT OR IGNORE INTO ai_providers
        (id, name, adapter_type, base_url, billing_mode, allow_paid_overflow, daily_usd_cap, monthly_usd_cap, zdr_enabled_account, status, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'active', ?, ?)
    `);
    for (const p of providers) {
      insertProvider.run(
        p.id,
        p.name,
        p.adapterType,
        p.baseUrl,
        p.billingMode,
        p.dailyUsdCap,
        p.monthlyUsdCap,
        p.zdr ? 1 : 0,
        p.notes,
        now
      );
    }

    const canonicalModels: Array<{
      canonicalId: string;
      family: string;
      displayName: string;
      version: string;
      category: CanonicalModelRecord['category'];
      ctx: number;
      maxOut: number;
      img: boolean;
      audio: boolean;
      tools: boolean;
      json: boolean;
      code: boolean;
      license: string;
      doc: string;
    }> = [
      {
        canonicalId: 'google/gemini-3-flash-preview',
        family: 'gemini',
        displayName: 'Gemini 3 Flash Preview',
        version: '3.0',
        category: 'vision',
        ctx: 1_048_576,
        maxOut: 8192,
        img: true,
        audio: true,
        tools: true,
        json: true,
        code: true,
        license: 'proprietary',
        doc: 'https://ai.google.dev/gemini-api/docs/models',
      },
      {
        canonicalId: 'google/gemini-3.1-flash-lite',
        family: 'gemini',
        displayName: 'Gemini 3.1 Flash Lite',
        version: '3.1',
        category: 'chat',
        ctx: 1_048_576,
        maxOut: 8192,
        img: true,
        audio: true,
        tools: true,
        json: true,
        code: true,
        license: 'proprietary',
        doc: 'https://ai.google.dev/gemini-api/docs/models',
      },
      {
        canonicalId: 'google/gemini-4-hydrogen',
        family: 'gemini',
        displayName: 'Gemini 4 Hydrogen',
        version: '4.0',
        category: 'reasoning',
        ctx: 1_048_576,
        maxOut: 8192,
        img: true,
        audio: true,
        tools: true,
        json: true,
        code: true,
        license: 'proprietary',
        doc: 'https://ai.google.dev/gemini-api/docs/models',
      },
      {
        canonicalId: 'deepseek/deepseek-v3',
        family: 'deepseek',
        displayName: 'DeepSeek-V3',
        version: 'v3',
        category: 'chat',
        ctx: 65536,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'MIT (weights) / API Terms',
        doc: 'https://api-docs.deepseek.com/',
      },
      {
        canonicalId: 'deepseek/deepseek-r1',
        family: 'deepseek',
        displayName: 'DeepSeek-R1',
        version: 'r1',
        category: 'reasoning',
        ctx: 65536,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: false,
        json: true,
        code: true,
        license: 'MIT',
        doc: 'https://api-docs.deepseek.com/',
      },
      {
        canonicalId: 'meta/llama-3.3-70b-instruct',
        family: 'llama',
        displayName: 'Llama 3.3 70B Instruct',
        version: '3.3',
        category: 'chat',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Llama 3.3 Community License',
        doc: 'https://www.llama.com/',
      },
      {
        canonicalId: 'meta/llama-3.1-8b-instruct',
        family: 'llama',
        displayName: 'Llama 3.1 8B Instruct',
        version: '3.1',
        category: 'chat',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Llama 3.1 Community License',
        doc: 'https://www.llama.com/',
      },
      {
        canonicalId: 'mistral/mistral-small',
        family: 'mistral',
        displayName: 'Mistral Small',
        version: 'latest',
        category: 'chat',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'proprietary',
        doc: 'https://docs.mistral.ai/',
      },
      {
        canonicalId: 'qwen/qwen3-32b',
        family: 'qwen',
        displayName: 'Qwen3 32B',
        version: '3',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Apache-2.0',
        doc: 'https://qwenlm.github.io/',
      },
      {
        canonicalId: 'zhipu/glm-4-flash',
        family: 'glm',
        displayName: 'GLM-4-Flash',
        version: '4',
        category: 'chat',
        ctx: 131072,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'proprietary',
        doc: 'https://open.bigmodel.cn/',
      },
      {
        canonicalId: 'nvidia/nemotron-3.5-super-vl',
        family: 'nvidia',
        displayName: 'NVIDIA Nemotron 3.5 Super VL',
        version: '3.5',
        category: 'vision',
        ctx: 131072,
        maxOut: 8192,
        img: true,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'NVIDIA Open Model License',
        doc: 'https://build.nvidia.com/',
      },
      {
        canonicalId: 'kilo/kilo-auto-free',
        family: 'kilo',
        displayName: 'Kilo Auto Free Pool',
        version: 'free',
        category: 'chat',
        ctx: 65536,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: false,
        json: false,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'baidu/ernie-5.5-flash-preview',
        family: 'ernie',
        displayName: 'ERNIE 5.5 Flash Preview (Free)',
        version: '5.5',
        category: 'chat',
        ctx: 65536,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: false,
        json: false,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'nvidia/nemotron-3.5-lightning',
        family: 'nvidia',
        displayName: 'NVIDIA Nemotron 3.5 Lightning (Free)',
        version: '3.5',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'nvidia/nemotron-3-ultra-550b-a55b',
        family: 'nvidia',
        displayName: 'NVIDIA Nemotron 3 Ultra 550B (Free)',
        version: '3.0',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'cohere/north-mini-code',
        family: 'cohere',
        displayName: 'Cohere North Mini Code (Free)',
        version: '1.0',
        category: 'code',
        ctx: 65536,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: false,
        json: true,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'inclusionai/ling-3.2-flash',
        family: 'inclusionai',
        displayName: 'Ling 3.2 Flash (Free)',
        version: '3.2',
        category: 'chat',
        ctx: 65536,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: false,
        json: false,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'openrouter/free',
        family: 'openrouter',
        displayName: 'OpenRouter Free Pool (via Kilo)',
        version: 'free',
        category: 'chat',
        ctx: 65536,
        maxOut: 4096,
        img: false,
        audio: false,
        tools: false,
        json: false,
        code: true,
        license: 'Gateway Free Tier',
        doc: 'https://kilo.ai/',
      },
      {
        canonicalId: 'google/gemini-3.8-flash',
        family: 'gemini',
        displayName: 'Gemini 3.8 Flash',
        version: '3.8-flash',
        category: 'vision',
        ctx: 1048576,
        maxOut: 65536,
        img: true,
        audio: true,
        tools: true,
        json: true,
        code: true,
        license: 'Google AI Studio Free Tier',
        doc: 'https://ai.google.dev/',
      },
      {
        canonicalId: 'google/gemini-3.5-flash-lite',
        family: 'gemini',
        displayName: 'Gemini 3.5 Flash-Lite',
        version: '3.5-flash-lite',
        category: 'vision',
        ctx: 1048576,
        maxOut: 65536,
        img: true,
        audio: true,
        tools: true,
        json: true,
        code: true,
        license: 'Google AI Studio Free Tier',
        doc: 'https://ai.google.dev/',
      },
      {
        canonicalId: 'google/gemma-4-31b-it',
        family: 'gemma',
        displayName: 'Gemma 4 31B Instruct',
        version: '4-31b',
        category: 'chat',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Gemma Open Weights',
        doc: 'https://ai.google.dev/gemma',
      },
      {
        canonicalId: 'openai/gpt-oss-120b',
        family: 'gpt-oss',
        displayName: 'OpenAI GPT-OSS 120B (Free Pool)',
        version: '120b',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 16384,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Apache-2.0',
        doc: 'https://console.groq.com/',
      },
      {
        canonicalId: 'qwen/qwen3.8-27b',
        family: 'qwen',
        displayName: 'Qwen 3.8 27B (Ultra-Fast Free)',
        version: '3.8-27b',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 16384,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Apache-2.0',
        doc: 'https://cloud.cerebras.ai/',
      },
      {
        canonicalId: 'zhipu/glm-4.7-flash',
        family: 'glm',
        displayName: 'GLM-4.7-Flash (Permanent Free)',
        version: '4.7-flash',
        category: 'chat',
        ctx: 131072,
        maxOut: 8192,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'Z.ai Free Tier',
        doc: 'https://docs.z.ai/',
      },
      {
        canonicalId: 'moonshotai/kimi-k3.1-pro',
        family: 'kimi',
        displayName: 'Kimi K3.1 Pro (NVIDIA NIM Free)',
        version: 'k3.1-pro',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 16384,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'NVIDIA NIM Free',
        doc: 'https://build.nvidia.com/',
      },
      {
        canonicalId: 'mistralai/mistral-large-4-1t-a52b',
        family: 'mistral',
        displayName: 'Mistral Large 4 1T (NVIDIA NIM Free)',
        version: 'large-4-1t',
        category: 'reasoning',
        ctx: 131072,
        maxOut: 16384,
        img: false,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'NVIDIA NIM Free',
        doc: 'https://build.nvidia.com/',
      },
      {
        canonicalId: 'github/gpt-4.1',
        family: 'gpt',
        displayName: 'GPT-4.1 (GitHub Models Free)',
        version: '4.1',
        category: 'chat',
        ctx: 128000,
        maxOut: 16384,
        img: true,
        audio: false,
        tools: true,
        json: true,
        code: true,
        license: 'GitHub Models Free Tier',
        doc: 'https://github.com/marketplace/models',
      },
    ];

    const insertCanonical = this.db.prepare(`
      INSERT OR IGNORE INTO canonical_models
        (canonical_id, family, display_name, model_version, category, context_length, max_output_tokens,
         supports_streaming, supports_images, supports_audio, supports_video, supports_tools,
         supports_structured_output, supports_code, supported_languages_json, license_type,
         commercial_allowed, official_doc_url, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?, ?, ?, '["zh","en","ar","es","fr","ru"]', ?, 1, ?, ?, ?)
    `);
    for (const m of canonicalModels) {
      insertCanonical.run(
        m.canonicalId,
        m.family,
        m.displayName,
        m.version,
        m.category,
        m.ctx,
        m.maxOut,
        m.img ? 1 : 0,
        m.audio ? 1 : 0,
        m.tools ? 1 : 0,
        m.json ? 1 : 0,
        m.code ? 1 : 0,
        m.license,
        m.doc,
        now,
        now
      );
    }

    // Core baseline endpoints: core official endpoints are pre-approved so Day-1 works as soon as API keys are set;
    // Kilo free endpoint starts as 'verified' / low-priority or 'discovered' respecting our A+C architecture decision.
    const endpoints: Array<{
      id: string;
      canonicalId: string;
      providerId: string;
      upstreamId: string;
      apiType: ModelEndpointRecord['apiType'];
      isFree: boolean;
      freeNote: string;
      inPrice: number;
      outPrice: number;
      mayTrain: boolean;
      retention: DataRetentionPolicy;
      approval: ApprovalStatus;
      ttft: number;
      tps: number;
      quality: number;
      toolRel: number;
    }> = [
      {
        id: 'ep_gemini_3_1_flash_lite',
        canonicalId: 'google/gemini-3.1-flash-lite',
        providerId: 'gemini',
        upstreamId: 'gemini-3.1-flash-lite',
        apiType: 'gemini_generate',
        isFree: true,
        freeNote: 'AI Studio Free/Paid Tier (极速高配额多模态)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 450,
        tps: 120,
        quality: 89,
        toolRel: 93,
      },
      {
        id: 'ep_gemini_4_hydrogen',
        canonicalId: 'google/gemini-4-hydrogen',
        providerId: 'gemini',
        upstreamId: 'gemini-4-hydrogen',
        apiType: 'gemini_generate',
        isFree: true,
        freeNote: 'Gemini 4 Hydrogen 深度推理与全能档位',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 950,
        tps: 78,
        quality: 95,
        toolRel: 95,
      },
      {
        id: 'ep_groq_llama33_70b',
        canonicalId: 'meta/llama-3.3-70b-instruct',
        providerId: 'groq',
        upstreamId: 'llama-3.3-70b-versatile',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Groq Developer Free Tier (约 30 RPM / 1K RPD / 12K TPM / 100K TPD)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'zdr',
        approval: 'approved',
        ttft: 240,
        tps: 260,
        quality: 83,
        toolRel: 84,
      },
      {
        // Groq 第二端点（2026-12-03 打字慢根治）：70B 免费档只有 100K TPD，
        // 登录态长提示词几轮就烧完 → 429 冷却（Boss 后台实测连续失败 6、冷却 222s）。
        // 8B Instant 免费档 500K TPD / 14.4K RPD，70B 冷却时自动接棒，Groq 快道不断。
        id: 'ep_groq_llama31_8b',
        canonicalId: 'meta/llama-3.1-8b-instruct',
        providerId: 'groq',
        upstreamId: 'llama-3.1-8b-instant',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Groq Developer Free Tier (约 30 RPM / 14.4K RPD / 500K TPD)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'zdr',
        approval: 'approved',
        ttft: 150,
        tps: 560,
        quality: 72,
        toolRel: 75,
      },
      {
        id: 'ep_cerebras_llama33_70b',
        canonicalId: 'meta/llama-3.3-70b-instruct',
        providerId: 'cerebras',
        upstreamId: 'llama-3.3-70b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Cerebras Free Tier (默认 ZDR 极速推理)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'zdr',
        approval: 'approved',
        ttft: 190,
        tps: 450,
        quality: 83,
        toolRel: 82,
      },
      {
        id: 'ep_cerebras_qwen3_32b',
        canonicalId: 'qwen/qwen3-32b',
        providerId: 'cerebras',
        upstreamId: 'qwen-3-32b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Cerebras Free Tier (默认 ZDR)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'zdr',
        approval: 'approved',
        ttft: 210,
        tps: 400,
        quality: 85,
        toolRel: 85,
      },
      {
        id: 'ep_deepseek_v3_official',
        canonicalId: 'deepseek/deepseek-v3',
        providerId: 'deepseek',
        upstreamId: 'deepseek-chat',
        apiType: 'openai_chat',
        isFree: false,
        freeNote: '官方高性价比按量（缓存命中 90% 折扣）',
        inPrice: 0.27,
        outPrice: 1.1,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 850,
        tps: 55,
        quality: 90,
        toolRel: 88,
      },
      {
        id: 'ep_deepseek_r1_official',
        canonicalId: 'deepseek/deepseek-r1',
        providerId: 'deepseek',
        upstreamId: 'deepseek-reasoner',
        apiType: 'openai_chat',
        isFree: false,
        freeNote: '官方深度推理引擎',
        inPrice: 0.55,
        outPrice: 2.19,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 1800,
        tps: 42,
        quality: 93,
        toolRel: 75,
      },
      {
        id: 'ep_zhipu_glm4_flash',
        canonicalId: 'zhipu/glm-4-flash',
        providerId: 'zhipu',
        upstreamId: 'glm-4-flash',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: '智谱官方永久免费模型（受并发与 QPS 约束）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 520,
        tps: 75,
        quality: 78,
        toolRel: 80,
      },
      {
        id: 'ep_openrouter_llama33_free',
        canonicalId: 'meta/llama-3.3-70b-instruct',
        providerId: 'openrouter',
        upstreamId: 'meta-llama/llama-3.3-70b-instruct:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'OpenRouter Free Tier (20 RPM / 50~1000 RPD)',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 1100,
        tps: 50,
        quality: 83,
        toolRel: 80,
      },
      {
        id: 'ep_kilo_nemotron_free',
        canonicalId: 'nvidia/nemotron-3.5-super-vl',
        providerId: 'kilo',
        upstreamId: 'nvidia/nemotron-3.5-super-vl:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo :free 多模态视觉理解免密钥通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 860,
        tps: 45,
        quality: 83,
        toolRel: 78,
      },
      {
        id: 'ep_kilo_nemotron_lightning_free',
        canonicalId: 'nvidia/nemotron-3.5-lightning',
        providerId: 'kilo',
        upstreamId: 'nvidia/nemotron-3.5-lightning:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免密钥高速闪电通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 750,
        tps: 68,
        quality: 84,
        toolRel: 80,
      },
      {
        id: 'ep_kilo_nemotron_ultra_free',
        canonicalId: 'nvidia/nemotron-3-ultra-550b-a55b',
        providerId: 'kilo',
        upstreamId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免密钥 550B 深度推理通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 680,
        tps: 54,
        quality: 87,
        toolRel: 82,
      },
      {
        id: 'ep_kilo_cohere_code_free',
        canonicalId: 'cohere/north-mini-code',
        providerId: 'kilo',
        upstreamId: 'cohere/north-mini-code:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免密钥编程极速通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 520,
        tps: 72,
        quality: 82,
        toolRel: 78,
      },
      {
        id: 'ep_kilo_ling_flash_free',
        canonicalId: 'inclusionai/ling-3.2-flash',
        providerId: 'kilo',
        upstreamId: 'inclusionai/ling-3.2-flash:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免密钥中文/双语极速通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 1200,
        tps: 55,
        quality: 81,
        toolRel: 76,
      },
      {
        id: 'ep_kilo_openrouter_free',
        canonicalId: 'openrouter/free',
        providerId: 'kilo',
        upstreamId: 'openrouter/free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo-OpenRouter 免密钥免费保底通道（开箱即用）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 550,
        tps: 52,
        quality: 80,
        toolRel: 74,
      },
      {
        id: 'ep_kilo_auto_free',
        canonicalId: 'kilo/kilo-auto-free',
        providerId: 'kilo',
        upstreamId: 'kilo-auto/free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免费免密钥自动通道（开箱即用，非敏感对话默认保底）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 950,
        tps: 46,
        quality: 81,
        toolRel: 74,
      },
      {
        id: 'ep_kilo_ernie_free',
        canonicalId: 'baidu/ernie-5.5-flash-preview',
        providerId: 'kilo',
        upstreamId: 'baidu/ernie-5.5-flash-preview:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Kilo 免费免密钥中文快响备选（开箱即用备用链路）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 1100,
        tps: 44,
        quality: 79,
        toolRel: 72,
      },
      {
        // 2026-12-03 沙箱实测：llama-3.3-70b 等旧模型在 NVIDIA NIM 已 410 下线，
        // 改用现行目录在架的 nemotron-3.5-lightning-30b-a3b（假钥匙探测返回 401 证活）。
        id: 'ep_nvidia_nemotron_lightning',
        canonicalId: 'nvidia/nemotron-3.5-lightning',
        providerId: 'nvidia',
        upstreamId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'NVIDIA NIM 免费档（build.nvidia.com，约 40 RPM）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 600,
        tps: 68,
        quality: 84,
        toolRel: 80,
      },
      {
        id: 'ep_mistral_small',
        canonicalId: 'mistral/mistral-small',
        providerId: 'mistral',
        upstreamId: 'mistral-small-latest',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Mistral La Plateforme 免费档',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 500,
        tps: 70,
        quality: 82,
        toolRel: 82,
      },
      {
        id: 'ep_workers_ai_llama33',
        canonicalId: 'meta/llama-3.3-70b-instruct',
        providerId: 'workers_ai',
        upstreamId: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        apiType: 'workers_ai',
        isFree: true,
        freeNote: 'Cloudflare Workers AI 免费档（每日 10,000 Neurons，需 Account ID + Token）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'zdr',
        approval: 'approved',
        ttft: 700,
        tps: 55,
        quality: 82,
        toolRel: 80,
      },
      {
        // NVIDIA 大模型（2026-12-03 分工：书库/长文重活 + AI 中心复杂轮）。
        // 沙箱实测现行目录在架（假钥匙探测 401 证活）。
        id: 'ep_nvidia_nemotron_ultra',
        canonicalId: 'nvidia/nemotron-3-ultra-550b-a55b',
        providerId: 'nvidia',
        upstreamId: 'nvidia/nemotron-3-ultra-550b-a55b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'NVIDIA NIM 免费档 550B 大模型（约 40 RPM）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: false,
        retention: 'no_training_30d_log',
        approval: 'approved',
        ttft: 900,
        tps: 54,
        quality: 90,
        toolRel: 82,
      },
      {
        // OpenRouter 强免费模型（2026-12-03 分工：AI 中心难题轮）。
        // 2026-12-03 实测 OpenRouter :free 目录在架（550B / 1M 上下文）。
        id: 'ep_openrouter_nemotron_ultra_free',
        canonicalId: 'nvidia/nemotron-3-ultra-550b-a55b',
        providerId: 'openrouter',
        upstreamId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'OpenRouter :free 强模型通道（550B，难题轮优先）',
        inPrice: 0,
        outPrice: 0,
        mayTrain: true,
        retention: 'may_train',
        approval: 'approved',
        ttft: 1100,
        tps: 50,
        quality: 90,
        toolRel: 80,
      },
      {
        id: 'ep_gemini_38_flash',
        canonicalId: 'google/gemini-3.8-flash',
        providerId: 'gemini',
        upstreamId: 'gemini-3.8-flash',
        apiType: 'gemini_generate',
        isFree: true,
        freeNote: 'Google AI Studio 2026-12 免费旗舰极速模型（1M 上下文）',
        inPrice: 0, outPrice: 0, mayTrain: true, retention: 'may_train', approval: 'approved',
        ttft: 380, tps: 120, quality: 92, toolRel: 92,
      },
      {
        id: 'ep_gemini_35_flash_lite',
        canonicalId: 'google/gemini-3.5-flash-lite',
        providerId: 'gemini',
        upstreamId: 'gemini-3.5-flash-lite',
        apiType: 'gemini_generate',
        isFree: true,
        freeNote: 'Google AI Studio 2026-12 免费超低延迟模型',
        inPrice: 0, outPrice: 0, mayTrain: true, retention: 'may_train', approval: 'approved',
        ttft: 260, tps: 145, quality: 88, toolRel: 89,
      },
      {
        id: 'ep_cerebras_qwen38_27b',
        canonicalId: 'qwen/qwen3.8-27b',
        providerId: 'cerebras',
        upstreamId: 'qwen-3.8-27b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Cerebras 免费超高速档（300 RPM，极慷慨免费额度）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'zdr', approval: 'approved',
        ttft: 190, tps: 450, quality: 89, toolRel: 86,
      },
      {
        id: 'ep_cerebras_gpt_oss_120b',
        canonicalId: 'openai/gpt-oss-120b',
        providerId: 'cerebras',
        upstreamId: 'gpt-oss-120b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Cerebras 免费档 1M Tokens/天（GPT-OSS 120B）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'zdr', approval: 'approved',
        ttft: 240, tps: 380, quality: 91, toolRel: 88,
      },
      {
        id: 'ep_groq_gpt_oss_120b',
        canonicalId: 'openai/gpt-oss-120b',
        providerId: 'groq',
        upstreamId: 'openai/gpt-oss-120b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Groq LPU 免费档（30 RPM / 1,000 RPD / 200K TPD）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 220, tps: 320, quality: 91, toolRel: 88,
      },
      {
        id: 'ep_groq_qwen38_27b',
        canonicalId: 'qwen/qwen3.8-27b',
        providerId: 'groq',
        upstreamId: 'qwen/qwen3.8-27b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Groq 免费档（30 RPM / 200K TPD，中文推理极速）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 210, tps: 340, quality: 89, toolRel: 86,
      },
      {
        id: 'ep_sambanova_gpt_oss_120b',
        canonicalId: 'openai/gpt-oss-120b',
        providerId: 'sambanova',
        upstreamId: 'gpt-oss-120b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'SambaNova Cloud 免费档（免信用卡，20 RPM / 200K TPD）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 320, tps: 260, quality: 91, toolRel: 87,
      },
      {
        id: 'ep_sambanova_gemma4_31b',
        canonicalId: 'google/gemma-4-31b-it',
        providerId: 'sambanova',
        upstreamId: 'gemma-4-31B-it',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'SambaNova Cloud 免费档（Gemma 4 31B）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 310, tps: 240, quality: 87, toolRel: 84,
      },
      {
        id: 'ep_openrouter_gemma4_free',
        canonicalId: 'google/gemma-4-31b-it',
        providerId: 'openrouter',
        upstreamId: 'google/gemma-4-31b-it:free',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'OpenRouter :free 永久免费档（Gemma 4 31B）',
        inPrice: 0, outPrice: 0, mayTrain: true, retention: 'may_train', approval: 'approved',
        ttft: 680, tps: 75, quality: 87, toolRel: 84,
      },
      {
        id: 'ep_workers_ai_gpt_oss_120b',
        canonicalId: 'openai/gpt-oss-120b',
        providerId: 'workers_ai',
        upstreamId: '@cf/openai/gpt-oss-120b',
        apiType: 'workers_ai',
        isFree: true,
        freeNote: 'Cloudflare Workers AI 免费档（10,000 Neurons/天）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'zdr', approval: 'approved',
        ttft: 580, tps: 80, quality: 90, toolRel: 86,
      },
      {
        id: 'ep_workers_ai_qwen38_27b',
        canonicalId: 'qwen/qwen3.8-27b',
        providerId: 'workers_ai',
        upstreamId: '@cf/qwen/qwen3.8-27b',
        apiType: 'workers_ai',
        isFree: true,
        freeNote: 'Cloudflare Workers AI 免费档（Qwen 3.8 27B）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'zdr', approval: 'approved',
        ttft: 520, tps: 85, quality: 89, toolRel: 85,
      },
      {
        id: 'ep_zhipu_glm47_flash',
        canonicalId: 'zhipu/glm-4.7-flash',
        providerId: 'zhipu',
        upstreamId: 'glm-4.7-flash',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'Z.ai / 智谱 2026-12 官方输入+输出+缓存全免费模型',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 480, tps: 90, quality: 86, toolRel: 85,
      },
      {
        id: 'ep_nvidia_kimi_k31_pro',
        canonicalId: 'moonshotai/kimi-k3.1-pro',
        providerId: 'nvidia',
        upstreamId: 'moonshotai/kimi-k3.1-pro',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'NVIDIA NIM 免费档 40 RPM（Kimi K3.1 Pro 长文旗舰）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 780, tps: 65, quality: 92, toolRel: 88,
      },
      {
        id: 'ep_nvidia_mistral_large4',
        canonicalId: 'mistralai/mistral-large-4-1t-a52b',
        providerId: 'nvidia',
        upstreamId: 'mistralai/mistral-large-4-1t-a52b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'NVIDIA NIM 免费档 40 RPM（Mistral Large 4 1T 旗舰）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 840, tps: 60, quality: 92, toolRel: 89,
      },
      {
        id: 'ep_github_gpt41',
        canonicalId: 'github/gpt-4.1',
        providerId: 'github_models',
        upstreamId: 'gpt-4.1',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'GitHub Models 免费档（免信用卡，15 RPM / 150 RPD）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'no_training_30d_log', approval: 'approved',
        ttft: 620, tps: 75, quality: 93, toolRel: 92,
      },
      {
        id: 'ep_ovh_gpt_oss_120b',
        canonicalId: 'openai/gpt-oss-120b',
        providerId: 'ovhcloud',
        upstreamId: 'gpt-oss-120b',
        apiType: 'openai_chat',
        isFree: true,
        freeNote: 'OVHcloud AI Endpoints 免账号免Key匿名免费兜底（2 RPM/IP）',
        inPrice: 0, outPrice: 0, mayTrain: false, retention: 'zdr', approval: 'approved',
        ttft: 950, tps: 65, quality: 90, toolRel: 84,
      },
    ];

    const insertEp = this.db.prepare(`
      INSERT OR IGNORE INTO model_endpoints
        (endpoint_id, canonical_id, provider_id, upstream_model_id, api_type, is_free_tier,
         free_quota_note, free_quota_updated_at, input_price_per_1m, output_price_per_1m,
         may_train_on_prompts, data_retention_policy, region_routing, approval_status,
         approved_by, approved_at, health_status, cooldown_until, consecutive_failures,
         avg_ttft_ms, avg_tps, quality_score, tool_reliability_score, discovery_source, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'global', ?, ?, ?, 'healthy', 0, 0, ?, ?, ?, ?, 'seed', 1, ?)
    `);

    for (const ep of endpoints) {
      insertEp.run(
        ep.id,
        ep.canonicalId,
        ep.providerId,
        ep.upstreamId,
        ep.apiType,
        ep.isFree ? 1 : 0,
        ep.freeNote,
        now,
        ep.inPrice,
        ep.outPrice,
        ep.mayTrain ? 1 : 0,
        ep.retention,
        ep.approval,
        ep.approval === 'approved' ? 'system_seed' : null,
        ep.approval === 'approved' ? now : null,
        ep.ttft,
        ep.tps,
        ep.quality,
        ep.toolRel,
        now
      );
    }

    // Idempotently upgrade legacy seed Kilo Nemotron row on existing local DBs
    this.db
      .prepare(
        `UPDATE model_endpoints
         SET upstream_model_id = 'nvidia/nemotron-3.5-super-vl:free',
             canonical_id = 'nvidia/nemotron-3.5-super-vl',
             approval_status = CASE WHEN approval_status = 'discovered' THEN 'approved' ELSE approval_status END,
             free_quota_note = 'Kilo :free 多模态视觉理解免密钥通道（开箱即用）',
             updated_at = ?
         WHERE endpoint_id = 'ep_kilo_nemotron_free' AND discovery_source = 'seed'`
      )
      .run(now);

    // Seed 15 Task Policies (A - O)
    const policies: Array<{
      t: AiTaskType;
      wq: number;
      wc: number;
      wl: number;
      wh: number;
      priv: PrivacyMode;
      ttftMax: number;
      paid: boolean;
      minCtx: number;
      vision: boolean;
      tools: boolean;
      json: boolean;
      fam: string[];
    }> = [
      { t: 'A', wq: 0.30, wc: 0.20, wl: 0.35, wh: 0.15, priv: 'no_training', ttftMax: 3500, paid: true, minCtx: 8192, vision: false, tools: false, json: false, fam: ['gemini', 'llama', 'deepseek'] },
      { t: 'B', wq: 0.20, wc: 0.30, wl: 0.38, wh: 0.12, priv: 'no_training', ttftMax: 2500, paid: false, minCtx: 4096, vision: false, tools: false, json: false, fam: ['llama', 'qwen', 'glm'] },
      { t: 'C', wq: 0.55, wc: 0.15, wl: 0.10, wh: 0.20, priv: 'no_training', ttftMax: 8000, paid: true, minCtx: 32768, vision: false, tools: false, json: false, fam: ['deepseek', 'gemini', 'qwen'] },
      { t: 'D', wq: 0.52, wc: 0.18, wl: 0.15, wh: 0.15, priv: 'strict_zdr', ttftMax: 6000, paid: true, minCtx: 32768, vision: false, tools: false, json: false, fam: ['deepseek', 'qwen', 'gemini'] },
      { t: 'E', wq: 0.40, wc: 0.25, wl: 0.25, wh: 0.10, priv: 'no_training', ttftMax: 3500, paid: true, minCtx: 16384, vision: false, tools: false, json: false, fam: ['qwen', 'gemini', 'llama'] },
      { t: 'F', wq: 0.38, wc: 0.22, wl: 0.28, wh: 0.12, priv: 'no_training', ttftMax: 3000, paid: true, minCtx: 16384, vision: false, tools: false, json: false, fam: ['gemini', 'qwen', 'llama'] },
      { t: 'G', wq: 0.35, wc: 0.25, wl: 0.28, wh: 0.12, priv: 'standard', ttftMax: 3500, paid: true, minCtx: 16384, vision: false, tools: false, json: false, fam: ['gemini', 'llama', 'deepseek'] },
      { t: 'H', wq: 0.38, wc: 0.32, wl: 0.15, wh: 0.15, priv: 'no_training', ttftMax: 6500, paid: true, minCtx: 65536, vision: false, tools: false, json: false, fam: ['gemini', 'qwen', 'deepseek'] },
      { t: 'I', wq: 0.50, wc: 0.15, wl: 0.20, wh: 0.15, priv: 'strict_zdr', ttftMax: 5500, paid: true, minCtx: 16384, vision: true, tools: false, json: false, fam: ['gemini', 'qwen'] },
      { t: 'J', wq: 0.35, wc: 0.20, wl: 0.35, wh: 0.10, priv: 'no_training', ttftMax: 2500, paid: true, minCtx: 8192, vision: false, tools: false, json: false, fam: ['gemini'] },
      { t: 'K', wq: 0.45, wc: 0.25, wl: 0.18, wh: 0.12, priv: 'no_training', ttftMax: 4500, paid: true, minCtx: 16384, vision: false, tools: false, json: true, fam: ['deepseek', 'gemini', 'glm'] },
      { t: 'L', wq: 0.48, wc: 0.20, wl: 0.18, wh: 0.14, priv: 'no_training', ttftMax: 5000, paid: true, minCtx: 16384, vision: false, tools: false, json: false, fam: ['deepseek', 'gemini', 'qwen'] },
      { t: 'M', wq: 0.58, wc: 0.12, wl: 0.12, wh: 0.18, priv: 'no_training', ttftMax: 8000, paid: true, minCtx: 32768, vision: false, tools: false, json: false, fam: ['deepseek', 'gemini', 'qwen'] },
      { t: 'N', wq: 0.42, wc: 0.18, wl: 0.28, wh: 0.12, priv: 'no_training', ttftMax: 3000, paid: true, minCtx: 8192, vision: false, tools: true, json: true, fam: ['gemini', 'llama', 'deepseek'] },
      { t: 'O', wq: 0.22, wc: 0.48, wl: 0.15, wh: 0.15, priv: 'strict_zdr', ttftMax: 7000, paid: false, minCtx: 16384, vision: false, tools: false, json: false, fam: ['llama', 'qwen', 'glm'] },
    ];

    const insertPolicy = this.db.prepare(`
      INSERT OR IGNORE INTO ai_routing_policies
        (task_type, label_zh, label_en, weight_quality, weight_cost, weight_latency, weight_health,
         default_privacy_mode, max_first_byte_timeout_ms, allow_paid_endpoints, min_context_length,
         requires_vision, requires_tools, requires_structured_output, preferred_families_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const pol of policies) {
      const meta = TASK_METADATA[pol.t];
      insertPolicy.run(
        pol.t,
        meta.zh,
        meta.en,
        pol.wq,
        pol.wc,
        pol.wl,
        pol.wh,
        pol.priv,
        pol.ttftMax,
        // 费用防线（里程碑①）：付费端点默认关闭，Boss 显式开启才可用（种子不再默认放行）
        0,
        pol.minCtx,
        pol.vision ? 1 : 0,
        pol.tools ? 1 : 0,
        pol.json ? 1 : 0,
        JSON.stringify(pol.fam),
        now
      );
    }
    // 费用防线（2026-11-28）：旧种子曾默认放行付费端点，INSERT OR IGNORE 不会改写存量行。
    // 除非 Boss 显式设置环境变量 ONE_AI_ALLOW_PAID=1，启动时把存量路由策略的
    // allow_paid_endpoints 归零（与 quotaAndSecurity 的层级硬过滤双重保险，付费调用必须为 0）。
    if (process.env.ONE_AI_ALLOW_PAID !== '1') {
      this.db.exec(`UPDATE ai_routing_policies SET allow_paid_endpoints = 0 WHERE allow_paid_endpoints <> 0`);
    }
    // Retire deprecated Gemini 2.5 / 3-preview / 3.8-flash text endpoints automatically and keep active Gemini 3.1 Flash Lite & 4 Hydrogen endpoints healthy
    this.db.exec(`
      DELETE FROM model_endpoints WHERE endpoint_id IN ('ep_gemini_2_5_flash', 'ep_gemini_2_5_pro', 'ep_gemini_3_flash_preview', 'ep_gemini_3_8_flash');
      DELETE FROM canonical_models
        WHERE canonical_id IN ('google/gemini-2.5-flash', 'google/gemini-2.5-pro', 'google/gemini-3-flash-preview', 'google/gemini-3.8-flash')
          AND NOT EXISTS (SELECT 1 FROM model_endpoints WHERE model_endpoints.canonical_id = canonical_models.canonical_id);
      UPDATE canonical_models
        SET supports_images = 1, supports_audio = 1, supports_tools = 1, supports_structured_output = 1, supports_code = 1, context_length = MAX(context_length, 1048576)
        WHERE canonical_id IN ('google/gemini-3.1-flash-lite', 'google/gemini-4-hydrogen');
    `);
    this.db
      .prepare(
        `UPDATE model_endpoints
         SET approval_status = 'approved',
             api_type = 'gemini_generate',
             is_free_tier = 1,
             data_retention_policy = 'no_training_30d_log',
             may_train_on_prompts = 0,
             health_status = 'healthy',
             cooldown_until = 0,
             consecutive_failures = 0,
             approved_by = 'system_seed',
             approved_at = ?,
             updated_at = ?
         WHERE provider_id = 'gemini'
           AND upstream_model_id IN ('gemini-3.1-flash-lite', 'gemini-4-hydrogen')
           AND approval_status = 'discovered'
           AND approved_by IS NULL`
      )
      .run(now, now);
    // Upgrade Kilo gateway base URL on existing databases and keep approved shared free fallback endpoints ready
    this.db
      .prepare(`UPDATE ai_providers SET base_url = 'https://api.kilo.ai/api/gateway', updated_at = ? WHERE id = 'kilo' AND base_url LIKE '%ai-gateway.kilo.ai%'`)
      .run(now);
    // 2026-12-04: 下线 Kilo 上游已删除的模型（cohere/north-mini-code:free、inclusionai/ling-3.2-flash:free），避免占用故障转移名额
    this.db
      .prepare(
        `UPDATE model_endpoints
         SET enabled = 0, approval_status = 'rejected', health_status = 'offline', updated_at = ?
         WHERE endpoint_id IN ('ep_kilo_cohere_code_free', 'ep_kilo_ling_flash_free')
            OR upstream_model_id IN ('cohere/north-mini-code:free', 'inclusionai/ling-3.2-flash:free')`
      )
      .run(now);
    this.db
      .prepare(
        `UPDATE model_endpoints
         SET approval_status = 'approved', enabled = 1, health_status = 'healthy', cooldown_until = 0, consecutive_failures = 0, updated_at = ?
         WHERE endpoint_id IN ('ep_kilo_nemotron_lightning_free', 'ep_kilo_nemotron_ultra_free', 'ep_kilo_auto_free', 'ep_kilo_openrouter_free', 'ep_kilo_ernie_free')
           AND approval_status != 'rejected'`
      )
      .run(now);
    // Clear expired cooldowns on boot so restarted server starts fresh
    this.db.prepare(`UPDATE model_endpoints SET health_status = 'healthy', cooldown_until = 0 WHERE health_status = 'cooldown' AND cooldown_until < ?`).run(Date.now() + 120_000);
  }

  private hydrateCredentialsFromEnv() {
    const isValidEnvSecret = (val: string) =>
      val.length >= 12 && !/^(MY_|YOUR_|TEST|PLACEHOLDER|NONE|NULL|XXX|CHANGEME)/i.test(val);

    // Purge any previously hydrated short placeholder keys (e.g. "x")
    const storedProviders = this.db
      .prepare(`SELECT id, api_key_encrypted FROM ai_providers WHERE api_key_encrypted != ''`)
      .all() as Array<{ id: string; api_key_encrypted: string }>;
    for (const sp of storedProviders) {
      const dec = decryptSecret(sp.api_key_encrypted || '').trim();
      if (!isValidEnvSecret(dec)) {
        this.db
          .prepare(`UPDATE ai_providers SET api_key_encrypted = '', api_key_mask = '未配置', updated_at = ? WHERE id = ?`)
          .run(new Date().toISOString(), sp.id);
      }
    }

    const envMapping: Array<{ providerId: string; keyEnv: string[] }> = [
      // geminiClient 直连读 GEMINI_API_KEY || GOOGLE_API_KEY；此处必须同口径，
      // 否则生产只配 GOOGLE_API_KEY 时路由层谷歌端点无钥匙被过滤，引擎决策轮
      // 只剩 Groq 一条道，Groq 429/冷却即整轮 model_error（2026-12-03 打字慢根治）。
      { providerId: 'gemini', keyEnv: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
      { providerId: 'groq', keyEnv: ['GROQ_API_KEY'] },
      { providerId: 'cerebras', keyEnv: ['CEREBRAS_API_KEY'] },
      { providerId: 'deepseek', keyEnv: ['DEEPSEEK_API_KEY', 'CUSTOM_API_KEY'] },
      { providerId: 'openrouter', keyEnv: ['OPENROUTER_API_KEY'] },
      { providerId: 'kilo', keyEnv: ['KILO_API_KEY'] },
      { providerId: 'qwen', keyEnv: ['DASHSCOPE_API_KEY', 'QWEN_API_KEY'] },
      { providerId: 'zhipu', keyEnv: ['ZHIPU_API_KEY'] },
      { providerId: 'workers_ai', keyEnv: ['CLOUDFLARE_API_TOKEN'] },
      { providerId: 'nvidia', keyEnv: ['NVIDIA_API_KEY'] },
      { providerId: 'mistral', keyEnv: ['MISTRAL_API_KEY'] },
      { providerId: 'huggingface', keyEnv: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'] },
    ];

    for (const item of envMapping) {
      const raw = item.keyEnv
        .map((k) => (process.env[k] || '').trim())
        .find((val) => isValidEnvSecret(val));
      if (!raw) continue;

      const row = this.db
        .prepare('SELECT api_key_encrypted FROM ai_providers WHERE id = ?')
        .get(item.providerId) as { api_key_encrypted?: string } | undefined;

      // Only hydrate from env if DB doesn't already store an admin-edited key
      if (!row?.api_key_encrypted) {
        const extra =
          item.providerId === 'workers_ai' && process.env.CLOUDFLARE_ACCOUNT_ID
            ? JSON.stringify({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID.trim() })
            : '{}';
        this.db
          .prepare(
            `UPDATE ai_providers SET api_key_encrypted = ?, api_key_mask = ?, extra_config_json = ?, updated_at = ? WHERE id = ?`
          )
          .run(encryptSecret(raw), maskApiKey(raw), extra, new Date().toISOString(), item.providerId);
      }
    }
  }

  public listProviders(): ProviderRecord[] {
    const rows = this.db.prepare('SELECT * FROM ai_providers ORDER BY id ASC').all() as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      adapterType: r.adapter_type,
      baseUrl: r.base_url,
      apiKeyMask: r.api_key_mask || '未配置',
      hasApiKey: Boolean(r.api_key_encrypted),
      billingMode: r.billing_mode,
      allowPaidOverflow: Boolean(r.allow_paid_overflow),
      dailyUsdCap: Number(r.daily_usd_cap || 0),
      monthlyUsdCap: Number(r.monthly_usd_cap || 0),
      currentDaySpendUsd: Number(r.current_day_spend_usd || 0),
      currentMonthSpendUsd: Number(r.current_month_spend_usd || 0),
      zdrEnabledAccount: Boolean(r.zdr_enabled_account),
      status: r.status,
      notes: r.notes || '',
      updatedAt: r.updated_at,
    }));
  }

  public getProviderWithCreds(providerId: string): (ProviderRecord & { apiKey: string; accountId?: string }) | null {
    const r = this.db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(providerId) as any;
    if (!r) return null;
    let extra: any = {};
    try {
      extra = JSON.parse(r.extra_config_json || '{}');
    } catch {}
    const apiKey = decryptSecret(r.api_key_encrypted || '');
    return {
      id: r.id,
      name: r.name,
      adapterType: r.adapter_type,
      baseUrl: r.base_url,
      apiKeyMask: r.api_key_mask || '未配置',
      hasApiKey: Boolean(apiKey),
      billingMode: r.billing_mode,
      allowPaidOverflow: Boolean(r.allow_paid_overflow),
      dailyUsdCap: Number(r.daily_usd_cap || 0),
      monthlyUsdCap: Number(r.monthly_usd_cap || 0),
      currentDaySpendUsd: Number(r.current_day_spend_usd || 0),
      currentMonthSpendUsd: Number(r.current_month_spend_usd || 0),
      zdrEnabledAccount: Boolean(r.zdr_enabled_account),
      status: r.status,
      notes: r.notes || '',
      updatedAt: r.updated_at,
      apiKey,
      accountId: typeof extra.accountId === 'string' ? extra.accountId : undefined,
    };
  }

  public upsertProviderConfig(input: {
    id: string;
    name?: string;
    adapterType?: ProviderAdapterType;
    baseUrl?: string;
    apiKey?: string;
    billingMode?: BillingMode;
    allowPaidOverflow?: boolean;
    dailyUsdCap?: number;
    monthlyUsdCap?: number;
    zdrEnabledAccount?: boolean;
    status?: 'active' | 'paused';
    notes?: string;
    accountId?: string;
  }) {
    const existing = this.db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(input.id) as any;
    const now = new Date().toISOString();
    if (!existing) {
      const enc = input.apiKey ? encryptSecret(input.apiKey) : '';
      const mask = input.apiKey ? maskApiKey(input.apiKey) : '未配置';
      this.db
        .prepare(
          `INSERT INTO ai_providers
            (id, name, adapter_type, base_url, api_key_encrypted, api_key_mask, extra_config_json,
             billing_mode, allow_paid_overflow, daily_usd_cap, monthly_usd_cap, zdr_enabled_account, status, notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          input.name || input.id,
          input.adapterType || 'openai_compatible',
          input.baseUrl || 'https://api.openai.com/v1',
          enc,
          mask,
          JSON.stringify(input.accountId ? { accountId: input.accountId } : {}),
          input.billingMode || 'free_only',
          input.allowPaidOverflow ? 1 : 0,
          Number(input.dailyUsdCap ?? 0),
          Number(input.monthlyUsdCap ?? 0),
          input.zdrEnabledAccount ? 1 : 0,
          input.status || 'active',
          input.notes || '',
          now
        );
      return;
    }

    const nextEnc = input.apiKey !== undefined ? encryptSecret(input.apiKey) : existing.api_key_encrypted;
    const nextMask = input.apiKey !== undefined ? maskApiKey(input.apiKey) : existing.api_key_mask;
    let extra: any = {};
    try {
      extra = JSON.parse(existing.extra_config_json || '{}');
    } catch {}
    if (input.accountId !== undefined) extra.accountId = input.accountId;

    this.db
      .prepare(
        `UPDATE ai_providers SET
           name = ?, adapter_type = ?, base_url = ?, api_key_encrypted = ?, api_key_mask = ?,
           extra_config_json = ?, billing_mode = ?, allow_paid_overflow = ?,
           daily_usd_cap = ?, monthly_usd_cap = ?, zdr_enabled_account = ?, status = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name ?? existing.name,
        input.adapterType ?? existing.adapter_type,
        input.baseUrl ?? existing.base_url,
        nextEnc,
        nextMask,
        JSON.stringify(extra),
        input.billingMode ?? existing.billing_mode,
        input.allowPaidOverflow !== undefined ? (input.allowPaidOverflow ? 1 : 0) : existing.allow_paid_overflow,
        input.dailyUsdCap !== undefined ? Number(input.dailyUsdCap) : existing.daily_usd_cap,
        input.monthlyUsdCap !== undefined ? Number(input.monthlyUsdCap) : existing.monthly_usd_cap,
        input.zdrEnabledAccount !== undefined ? (input.zdrEnabledAccount ? 1 : 0) : existing.zdr_enabled_account,
        input.status ?? existing.status,
        input.notes ?? existing.notes,
        now,
        input.id
      );
  }

  public recordProviderSpend(providerId: string, deltaUsd: number) {
    if (!Number.isFinite(deltaUsd) || deltaUsd <= 0) return;
    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const monthKey = now.toISOString().slice(0, 7);
    const row = this.db.prepare('SELECT spend_day_key, spend_month_key, current_day_spend_usd, current_month_spend_usd FROM ai_providers WHERE id = ?').get(providerId) as any;
    if (!row) return;
    const daySpend = row.spend_day_key === dayKey ? Number(row.current_day_spend_usd || 0) + deltaUsd : deltaUsd;
    const monthSpend = row.spend_month_key === monthKey ? Number(row.current_month_spend_usd || 0) + deltaUsd : deltaUsd;
    this.db
      .prepare(
        `UPDATE ai_providers SET spend_day_key = ?, current_day_spend_usd = ?, spend_month_key = ?, current_month_spend_usd = ?, updated_at = ? WHERE id = ?`
      )
      .run(dayKey, daySpend, monthKey, monthSpend, now.toISOString(), providerId);
  }

  public isProviderWithinBudget(providerId: string): { ok: boolean; reason?: string } {
    const p = this.db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(providerId) as any;
    if (!p) return { ok: false, reason: 'Provider not found' };
    if (p.status !== 'active') return { ok: false, reason: 'Provider paused' };
    if (p.billing_mode === 'free_only' && !p.allow_paid_overflow) return { ok: true };

    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const monthKey = now.toISOString().slice(0, 7);
    const daySpend = p.spend_day_key === dayKey ? Number(p.current_day_spend_usd || 0) : 0;
    const monthSpend = p.spend_month_key === monthKey ? Number(p.current_month_spend_usd || 0) : 0;

    if (p.daily_usd_cap > 0 && daySpend >= p.daily_usd_cap) {
      return { ok: false, reason: `Daily USD cap reached ($${p.daily_usd_cap})` };
    }
    if (p.monthly_usd_cap > 0 && monthSpend >= p.monthly_usd_cap) {
      return { ok: false, reason: `Monthly USD cap reached ($${p.monthly_usd_cap})` };
    }
    return { ok: true };
  }

  public listCanonicalModels(): CanonicalModelRecord[] {
    const rows = this.db.prepare('SELECT * FROM canonical_models ORDER BY family ASC, display_name ASC').all() as any[];
    return rows.map((r) => ({
      canonicalId: r.canonical_id,
      family: r.family,
      displayName: r.display_name,
      modelVersion: r.model_version,
      category: r.category,
      contextLength: Number(r.context_length),
      maxOutputTokens: Number(r.max_output_tokens),
      supportsStreaming: Boolean(r.supports_streaming),
      supportsImages: Boolean(r.supports_images),
      supportsAudio: Boolean(r.supports_audio),
      supportsVideo: Boolean(r.supports_video),
      supportsTools: Boolean(r.supports_tools),
      supportsStructuredOutput: Boolean(r.supports_structured_output),
      supportsCode: Boolean(r.supports_code),
      supportedLanguages: JSON.parse(r.supported_languages_json || '["zh","en"]'),
      licenseType: r.license_type,
      commercialAllowed: Boolean(r.commercial_allowed),
      officialDocUrl: r.official_doc_url,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public upsertCanonicalModel(model: Partial<CanonicalModelRecord> & { canonicalId: string; family: string; displayName: string }) {
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT * FROM canonical_models WHERE canonical_id = ?').get(model.canonicalId) as any;
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO canonical_models
            (canonical_id, family, display_name, model_version, category, context_length, max_output_tokens,
             supports_streaming, supports_images, supports_audio, supports_video, supports_tools,
             supports_structured_output, supports_code, supported_languages_json, license_type,
             commercial_allowed, official_doc_url, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          model.canonicalId,
          model.family,
          model.displayName,
          model.modelVersion || 'latest',
          model.category || 'chat',
          model.contextLength || 32768,
          model.maxOutputTokens || 4096,
          model.supportsStreaming === false ? 0 : 1,
          model.supportsImages ? 1 : 0,
          model.supportsAudio ? 1 : 0,
          model.supportsVideo ? 1 : 0,
          model.supportsTools ? 1 : 0,
          model.supportsStructuredOutput ? 1 : 0,
          model.supportsCode === false ? 0 : 1,
          JSON.stringify(model.supportedLanguages || ['zh', 'en']),
          model.licenseType || 'unknown',
          model.commercialAllowed === false ? 0 : 1,
          model.officialDocUrl || '',
          now,
          now
        );
      return;
    }

    this.db
      .prepare(
        `UPDATE canonical_models SET
           context_length = MAX(context_length, ?),
           supports_images = MAX(supports_images, ?),
           supports_audio = MAX(supports_audio, ?),
           supports_tools = MAX(supports_tools, ?),
           supports_structured_output = MAX(supports_structured_output, ?),
           updated_at = ?
         WHERE canonical_id = ?`
      )
      .run(
        model.contextLength || existing.context_length,
        model.supportsImages ? 1 : 0,
        model.supportsAudio ? 1 : 0,
        model.supportsTools ? 1 : 0,
        model.supportsStructuredOutput ? 1 : 0,
        now,
        model.canonicalId
      );
  }

  private mapEndpointRow(r: any): ModelEndpointRecord {
    return {
      endpointId: r.endpoint_id,
      canonicalId: r.canonical_id,
      providerId: r.provider_id,
      upstreamModelId: r.upstream_model_id,
      apiType: r.api_type,
      isFreeTier: Boolean(r.is_free_tier),
      freeQuotaNote: r.free_quota_note || '',
      freeQuotaUpdatedAt: r.free_quota_updated_at || '',
      inputPricePer1m: Number(r.input_price_per_1m || 0),
      outputPricePer1m: Number(r.output_price_per_1m || 0),
      mayTrainOnPrompts: Boolean(r.may_train_on_prompts),
      dataRetentionPolicy: r.data_retention_policy,
      regionRouting: r.region_routing,
      approvalStatus: r.approval_status,
      approvedBy: r.approved_by,
      approvedAt: r.approved_at,
      healthStatus: r.health_status,
      cooldownUntil: Number(r.cooldown_until || 0),
      consecutiveFailures: Number(r.consecutive_failures || 0),
      avgTtftMs: Number(r.avg_ttft_ms || 900),
      avgTps: Number(r.avg_tps || 40),
      qualityScore: Number(r.quality_score || 72),
      toolReliabilityScore: Number(r.tool_reliability_score || 75),
      lastTestedAt: r.last_tested_at,
      lastErrorCategory: r.last_error_category,
      lastErrorMessage: r.last_error_message,
      discoverySource: r.discovery_source,
      enabled: Boolean(r.enabled),
      updatedAt: r.updated_at,
    };
  }

  public listEndpoints(filter?: { approvalStatus?: ApprovalStatus; providerId?: string }): ModelEndpointRecord[] {
    let sql = 'SELECT * FROM model_endpoints WHERE 1=1';
    const params: any[] = [];
    if (filter?.approvalStatus) {
      sql += ' AND approval_status = ?';
      params.push(filter.approvalStatus);
    }
    if (filter?.providerId) {
      sql += ' AND provider_id = ?';
      params.push(filter.providerId);
    }
    sql += ' ORDER BY quality_score DESC, avg_ttft_ms ASC';
    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapEndpointRow(r));
  }

  public getEndpoint(endpointId: string): ModelEndpointRecord | null {
    const r = this.db.prepare('SELECT * FROM model_endpoints WHERE endpoint_id = ?').get(endpointId) as any;
    return r ? this.mapEndpointRow(r) : null;
  }

  public upsertDiscoveredEndpoint(input: {
    endpointId: string;
    canonicalId: string;
    providerId: string;
    upstreamModelId: string;
    apiType?: ModelEndpointRecord['apiType'];
    isFreeTier: boolean;
    freeQuotaNote?: string;
    inputPricePer1m: number;
    outputPricePer1m: number;
    mayTrainOnPrompts: boolean;
    dataRetentionPolicy: DataRetentionPolicy;
    discoverySource: string;
  }): { inserted: boolean } {
    const existing = this.db
      .prepare('SELECT endpoint_id FROM model_endpoints WHERE provider_id = ? AND upstream_model_id = ?')
      .get(input.providerId, input.upstreamModelId) as { endpoint_id?: string } | undefined;
    const now = new Date().toISOString();

    if (!existing) {
      // Strictly 'discovered' — NEVER auto-approved into production
      this.db
        .prepare(
          `INSERT INTO model_endpoints
            (endpoint_id, canonical_id, provider_id, upstream_model_id, api_type, is_free_tier,
             free_quota_note, free_quota_updated_at, input_price_per_1m, output_price_per_1m,
             may_train_on_prompts, data_retention_policy, approval_status, health_status,
             discovery_source, enabled, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', 'healthy', ?, 1, ?)`
        )
        .run(
          input.endpointId,
          input.canonicalId,
          input.providerId,
          input.upstreamModelId,
          input.apiType || 'openai_chat',
          input.isFreeTier ? 1 : 0,
          input.freeQuotaNote || '',
          now,
          input.inputPricePer1m,
          input.outputPricePer1m,
          input.mayTrainOnPrompts ? 1 : 0,
          input.dataRetentionPolicy,
          input.discoverySource,
          now
        );
      return { inserted: true };
    }

    // Update dynamic pricing/privacy signals without touching approval_status
    this.db
      .prepare(
        `UPDATE model_endpoints SET
           is_free_tier = ?, free_quota_note = CASE WHEN ? != '' THEN ? ELSE free_quota_note END,
           free_quota_updated_at = ?, input_price_per_1m = ?, output_price_per_1m = ?,
           may_train_on_prompts = ?, data_retention_policy = ?, updated_at = ?
         WHERE endpoint_id = ?`
      )
      .run(
        input.isFreeTier ? 1 : 0,
        input.freeQuotaNote || '',
        input.freeQuotaNote || '',
        now,
        input.inputPricePer1m,
        input.outputPricePer1m,
        input.mayTrainOnPrompts ? 1 : 0,
        input.dataRetentionPolicy,
        now,
        existing.endpoint_id!
      );
    return { inserted: false };
  }

  public updateEndpointApproval(
    endpointId: string,
    status: ApprovalStatus,
    adminId: string | null,
    enabled?: boolean
  ) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE model_endpoints SET
           approval_status = ?,
           approved_by = COALESCE(?, approved_by),
           approved_at = CASE WHEN ? = 'approved' THEN ? ELSE approved_at END,
           enabled = COALESCE(?, enabled),
           updated_at = ?
         WHERE endpoint_id = ?`
      )
      .run(status, adminId, status, now, enabled === undefined ? null : enabled ? 1 : 0, now, endpointId);
  }

  public reassignEndpointCanonical(endpointId: string, canonicalId: string) {
    this.db
      .prepare('UPDATE model_endpoints SET canonical_id = ?, updated_at = ? WHERE endpoint_id = ?')
      .run(canonicalId, new Date().toISOString(), endpointId);
  }

  public recordEndpointTelemetry(
    endpointId: string,
    result: {
      ok: boolean;
      ttftMs?: number;
      tps?: number;
      errorCategory?: ErrorCategory;
      errorMessage?: string;
      cooldownMs?: number;
      markOffline?: boolean;
      toolSuccess?: boolean;
    }
  ) {
    const r = this.db.prepare('SELECT * FROM model_endpoints WHERE endpoint_id = ?').get(endpointId) as any;
    if (!r) return;
    const nowIso = new Date().toISOString();

    if (result.ok) {
      const nextTtft = result.ttftMs
        ? Math.round(Number(r.avg_ttft_ms || 800) * 0.7 + result.ttftMs * 0.3)
        : Number(r.avg_ttft_ms || 800);
      const nextTps = result.tps
        ? Math.round((Number(r.avg_tps || 40) * 0.7 + result.tps * 0.3) * 10) / 10
        : Number(r.avg_tps || 40);
      const nextTool =
        result.toolSuccess === undefined
          ? Number(r.tool_reliability_score || 75)
          : result.toolSuccess
            ? Math.min(100, Number(r.tool_reliability_score || 75) + 1)
            : Math.max(20, Number(r.tool_reliability_score || 75) - 6);

      this.db
        .prepare(
          `UPDATE model_endpoints SET
             health_status = 'healthy',
             cooldown_until = 0,
             consecutive_failures = 0,
             avg_ttft_ms = ?,
             avg_tps = ?,
             tool_reliability_score = ?,
             last_tested_at = ?,
             last_error_category = NULL,
             last_error_message = NULL,
             updated_at = ?
           WHERE endpoint_id = ?`
        )
        .run(nextTtft, nextTps, nextTool, nowIso, nowIso, endpointId);
      return;
    }

    const failures = Number(r.consecutive_failures || 0) + 1;
    const cooldownUntil = result.cooldownMs ? Date.now() + result.cooldownMs : Date.now() + Math.min(300_000, 15_000 * Math.pow(2, Math.min(4, failures - 1)));
    const nextHealth: HealthStatus = result.markOffline
      ? 'offline'
      : failures >= 3
        ? 'degraded'
        : 'cooldown';
    const nextTool =
      result.errorCategory === 'schema_invalid'
        ? Math.max(15, Number(r.tool_reliability_score || 75) - 10)
        : Number(r.tool_reliability_score || 75);

    this.db
      .prepare(
        `UPDATE model_endpoints SET
           health_status = ?,
           cooldown_until = ?,
           consecutive_failures = ?,
           tool_reliability_score = ?,
           last_tested_at = ?,
           last_error_category = ?,
           last_error_message = ?,
           updated_at = ?
         WHERE endpoint_id = ?`
      )
      .run(
        nextHealth,
        cooldownUntil,
        failures,
        nextTool,
        nowIso,
        result.errorCategory || 'network_error',
        (result.errorMessage || '').slice(0, 400),
        nowIso,
        endpointId
      );
  }

  public updateEndpointQualityScore(endpointId: string, score: number, statusOverride?: ApprovalStatus) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE model_endpoints SET
           quality_score = ?,
           last_tested_at = ?,
           approval_status = COALESCE(?, approval_status),
           updated_at = ?
         WHERE endpoint_id = ?`
      )
      .run(score, now, statusOverride || null, now, endpointId);
  }

  public listRoutingPolicies(): RoutingPolicyRecord[] {
    const rows = this.db.prepare('SELECT * FROM ai_routing_policies ORDER BY task_type ASC').all() as any[];
    return rows.map((r) => ({
      taskType: r.task_type,
      labelZh: r.label_zh,
      labelEn: r.label_en,
      weightQuality: Number(r.weight_quality),
      weightCost: Number(r.weight_cost),
      weightLatency: Number(r.weight_latency),
      weightHealth: Number(r.weight_health),
      defaultPrivacyMode: r.default_privacy_mode,
      maxFirstByteTimeoutMs: Number(r.max_first_byte_timeout_ms),
      allowPaidEndpoints: Boolean(r.allow_paid_endpoints),
      minContextLength: Number(r.min_context_length),
      requiresVision: Boolean(r.requires_vision),
      requiresTools: Boolean(r.requires_tools),
      requiresStructuredOutput: Boolean(r.requires_structured_output),
      preferredFamilies: JSON.parse(r.preferred_families_json || '[]'),
      updatedAt: r.updated_at,
    }));
  }

  public getRoutingPolicy(taskType: AiTaskType): RoutingPolicyRecord {
    const r = this.db.prepare('SELECT * FROM ai_routing_policies WHERE task_type = ?').get(taskType) as any;
    if (!r) {
      return this.listRoutingPolicies()[0];
    }
    return {
      taskType: r.task_type,
      labelZh: r.label_zh,
      labelEn: r.label_en,
      weightQuality: Number(r.weight_quality),
      weightCost: Number(r.weight_cost),
      weightLatency: Number(r.weight_latency),
      weightHealth: Number(r.weight_health),
      defaultPrivacyMode: r.default_privacy_mode,
      maxFirstByteTimeoutMs: Number(r.max_first_byte_timeout_ms),
      allowPaidEndpoints: Boolean(r.allow_paid_endpoints),
      minContextLength: Number(r.min_context_length),
      requiresVision: Boolean(r.requires_vision),
      requiresTools: Boolean(r.requires_tools),
      requiresStructuredOutput: Boolean(r.requires_structured_output),
      preferredFamilies: JSON.parse(r.preferred_families_json || '[]'),
      updatedAt: r.updated_at,
    };
  }

  public updateRoutingPolicy(
    taskType: AiTaskType,
    patch: Partial<{
      weightQuality: number;
      weightCost: number;
      weightLatency: number;
      weightHealth: number;
      defaultPrivacyMode: PrivacyMode;
      maxFirstByteTimeoutMs: number;
      allowPaidEndpoints: boolean;
    }>
  ) {
    const cur = this.getRoutingPolicy(taskType);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE ai_routing_policies SET
           weight_quality = ?, weight_cost = ?, weight_latency = ?, weight_health = ?,
           default_privacy_mode = ?, max_first_byte_timeout_ms = ?, allow_paid_endpoints = ?, updated_at = ?
         WHERE task_type = ?`
      )
      .run(
        patch.weightQuality ?? cur.weightQuality,
        patch.weightCost ?? cur.weightCost,
        patch.weightLatency ?? cur.weightLatency,
        patch.weightHealth ?? cur.weightHealth,
        patch.defaultPrivacyMode ?? cur.defaultPrivacyMode,
        patch.maxFirstByteTimeoutMs ?? cur.maxFirstByteTimeoutMs,
        patch.allowPaidEndpoints !== undefined ? (patch.allowPaidEndpoints ? 1 : 0) : cur.allowPaidEndpoints ? 1 : 0,
        now,
        taskType
      );
  }

  public recordUsageLedger(entry: UsageLedgerRecord) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ai_usage_ledger
          (request_id, idempotency_key, user_id, user_tier, task_type, privacy_mode,
           selected_endpoint_id, fallback_chain_json, failover_count, input_tokens,
           output_tokens, estimated_cost_usd, ttft_ms, total_ms, status, error_category, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.requestId,
        entry.idempotencyKey,
        entry.userId,
        entry.userTier,
        entry.taskType,
        entry.privacyMode,
        entry.selectedEndpointId,
        entry.fallbackChainJson,
        entry.failoverCount,
        entry.inputTokens,
        entry.outputTokens,
        entry.estimatedCostUsd,
        entry.ttftMs,
        entry.totalMs,
        entry.status,
        entry.errorCategory,
        entry.createdAt
      );
  }

  /** 里程碑① 工具审计写入（只写；失败由调用方吞掉，绝不影响工具执行） */
  public insertToolAudit(entry: {
    id: string;
    taskId?: string | null;
    sessionId?: string | null;
    userId?: string | null;
    toolName: string;
    argsSummary?: string | null;
    ok: boolean;
    errorCode?: string | null;
    durationMs?: number | null;
    stepIndex?: number | null;
    createdAt: string;
  }) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO ai_tool_audit
          (id, task_id, session_id, user_id, tool_name, args_summary, ok, error_code, duration_ms, step_index, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.taskId ?? null,
        entry.sessionId ?? null,
        entry.userId ?? null,
        entry.toolName,
        entry.argsSummary ?? null,
        entry.ok ? 1 : 0,
        entry.errorCode ?? null,
        entry.durationMs ?? null,
        entry.stepIndex ?? null,
        entry.createdAt
      );
  }

  public listToolAudit(limit = 50): Array<Record<string, unknown>> {
    return this.db
      .prepare('SELECT * FROM ai_tool_audit ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
  }

  public getUserDailyUsageCount(subjectKey: string): { requestsToday: number; tokensToday: number } {
    const dayPrefix = new Date().toISOString().slice(0, 10);
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(input_tokens + output_tokens), 0) AS toks
         FROM ai_usage_ledger
         WHERE user_id = ? AND created_at >= ? AND status IN ('success', 'degraded')`
      )
      .get(subjectKey, `${dayPrefix}T00:00:00`) as any;
    return {
      requestsToday: Number(r?.cnt || 0),
      tokensToday: Number(r?.toks || 0),
    };
  }

  // 2026-12-11 AI 聊天每日轮次（按用户消息轮次计，与模型调用次数分开；UTC 日）。
  public getChatRoundsToday(subjectKey: string): number {
    const day = new Date().toISOString().slice(0, 10);
    const r = this.db
      .prepare('SELECT rounds FROM ai_chat_rounds WHERE subject_key = ? AND day = ?')
      .get(subjectKey, day) as any;
    return Number(r?.rounds || 0);
  }

  public incrementChatRounds(subjectKey: string): number {
    const day = new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    const r = this.db
      .prepare(
        `INSERT INTO ai_chat_rounds (subject_key, day, rounds, updated_at) VALUES (?, ?, 1, ?)
         ON CONFLICT(subject_key, day) DO UPDATE SET rounds = rounds + 1, updated_at = excluded.updated_at
         RETURNING rounds`
      )
      .get(subjectKey, day, now) as any;
    return Number(r?.rounds || 1);
  }

  // ---- AI 查词每日计数（2026-12-11；仅 AI 兜底查词记数，词典命中不记） ----
  public getAiLookupRoundsToday(subjectKey: string): number {
    const day = new Date().toISOString().slice(0, 10);
    const r = this.db
      .prepare('SELECT rounds FROM ai_lookup_rounds WHERE subject_key = ? AND day = ?')
      .get(subjectKey, day) as any;
    return Number(r?.rounds || 0);
  }

  public incrementAiLookupRounds(subjectKey: string): number {
    const day = new Date().toISOString().slice(0, 10);
    const now = new Date().toISOString();
    const r = this.db
      .prepare(
        `INSERT INTO ai_lookup_rounds (subject_key, day, rounds, updated_at) VALUES (?, ?, 1, ?)
         ON CONFLICT(subject_key, day) DO UPDATE SET rounds = rounds + 1, updated_at = excluded.updated_at
         RETURNING rounds`
      )
      .get(subjectKey, day, now) as any;
    return Number(r?.rounds || 1);
  }

  public listRecentLedger(limit = 50): UsageLedgerRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_usage_ledger ORDER BY created_at DESC LIMIT ?')
      .all(limit) as any[];
    return rows.map((r) => ({
      requestId: r.request_id,
      idempotencyKey: r.idempotency_key,
      userId: r.user_id,
      userTier: r.user_tier as UserTier,
      taskType: r.task_type,
      privacyMode: r.privacy_mode,
      selectedEndpointId: r.selected_endpoint_id,
      fallbackChainJson: r.fallback_chain_json,
      failoverCount: Number(r.failover_count || 0),
      inputTokens: Number(r.input_tokens || 0),
      outputTokens: Number(r.output_tokens || 0),
      estimatedCostUsd: Number(r.estimated_cost_usd || 0),
      ttftMs: Number(r.ttft_ms || 0),
      totalMs: Number(r.total_ms || 0),
      status: r.status,
      errorCategory: r.error_category,
      createdAt: r.created_at,
    }));
  }

  public recordEvaluation(evalRec: EvaluationRunRecord) {
    this.db
      .prepare(
        `INSERT INTO ai_model_evaluations
          (id, endpoint_id, suite_version, system_version, overall_score, coding_score, reasoning_score,
           json_schema_score, multilingual_score, avg_ttft_ms, passed_cases, total_cases, run_at, report_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        evalRec.id,
        evalRec.endpointId,
        evalRec.suiteVersion,
        evalRec.systemVersion || '',
        evalRec.overallScore,
        evalRec.codingScore,
        evalRec.reasoningScore,
        evalRec.jsonSchemaScore,
        evalRec.multilingualScore,
        evalRec.avgTtftMs,
        evalRec.passedCases,
        evalRec.totalCases,
        evalRec.runAt,
        evalRec.reportJson
      );
  }

  public listEvaluations(limit = 40): EvaluationRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_model_evaluations ORDER BY run_at DESC LIMIT ?')
      .all(limit) as any[];
    return rows.map((r) => ({
      id: r.id,
      endpointId: r.endpoint_id,
      suiteVersion: r.suite_version,
      systemVersion: r.system_version || '',
      overallScore: Number(r.overall_score),
      codingScore: Number(r.coding_score),
      reasoningScore: Number(r.reasoning_score),
      jsonSchemaScore: Number(r.json_schema_score),
      multilingualScore: Number(r.multilingual_score),
      avgTtftMs: Number(r.avg_ttft_ms),
      passedCases: Number(r.passed_cases),
      totalCases: Number(r.total_cases),
      runAt: r.run_at,
      reportJson: r.report_json,
    }));
  }

  /**
   * 系统评测套件记录（前置步）：结果存 ai_model_evaluations（suite_version/system_version）。
   * endpoint_id 用哨兵 'one-system-suite'（retired+disabled，不参与路由），
   * 七类分项与逐题明细存 report_json；旧维度列只映射 logic/multilingual，其余为 0。
   */
  private ensureSystemEvalSentinel() {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO canonical_models
          (canonical_id, family, display_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('one/system-suite', 'one', 'ONE System Eval Suite', now, now);
    const provider = this.db.prepare('SELECT id FROM ai_providers LIMIT 1').get() as any;
    const providerId = provider?.id || 'kilo';
    if (!provider) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO ai_providers (id, name, adapter_type, base_url, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run('kilo', 'Kilo', 'kilo', '', now);
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO model_endpoints
          (endpoint_id, canonical_id, provider_id, upstream_model_id, approval_status, enabled, discovery_source, updated_at)
         VALUES (?, ?, ?, ?, 'retired', 0, 'eval-suite', ?)`
      )
      .run(EVAL_SYSTEM_ENDPOINT_ID, 'one/system-suite', providerId, 'system-eval-suite', now);
  }

  public recordSystemEvaluation(result: EvalSuiteResult): EvaluationRunRecord {
    this.ensureSystemEvalSentinel();
    const record: EvaluationRunRecord = {
      id: `syseval_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      endpointId: EVAL_SYSTEM_ENDPOINT_ID,
      suiteVersion: result.suiteVersion,
      systemVersion: result.systemVersion || '',
      overallScore: result.overallScore,
      codingScore: 0,
      reasoningScore: result.categoryScores.logic,
      jsonSchemaScore: 0,
      multilingualScore: result.categoryScores.multilingual,
      avgTtftMs: result.avgLatencyMs,
      passedCases: result.passedCases,
      totalCases: result.runCases,
      runAt: result.runAt,
      reportJson: evalSuiteResultToReportJson(result),
    };
    this.recordEvaluation(record);
    return record;
  }

  public listSystemEvaluations(limit = 20): EvaluationRunRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM ai_model_evaluations WHERE endpoint_id = ? ORDER BY run_at DESC LIMIT ?'
      )
      .all(EVAL_SYSTEM_ENDPOINT_ID, limit) as any[];
    return rows.map((r) => ({
      id: r.id,
      endpointId: r.endpoint_id,
      suiteVersion: r.suite_version,
      systemVersion: r.system_version || '',
      overallScore: Number(r.overall_score),
      codingScore: Number(r.coding_score),
      reasoningScore: Number(r.reasoning_score),
      jsonSchemaScore: Number(r.json_schema_score),
      multilingualScore: Number(r.multilingual_score),
      avgTtftMs: Number(r.avg_ttft_ms),
      passedCases: Number(r.passed_cases),
      totalCases: Number(r.total_cases),
      runAt: r.run_at,
      reportJson: r.report_json,
    }));
  }

  // ---- 里程碑⑤ 知识沉淀条目 CRUD + 检索 ----

  private mapKnowledgeRow(r: any): KnowledgeEntryRecord {
    return {
      id: String(r.id),
      topic: String(r.topic || ''),
      question: String(r.question || ''),
      bestAnswer: String(r.best_answer || ''),
      source: (['eval', 'task', 'correction'].includes(r.source) ? r.source : 'task') as KnowledgeEntrySource,
      score: Number(r.score || 0),
      modelEndpoint: String(r.model_endpoint || ''),
      createdAt: String(r.created_at || ''),
      status: (r.status === 'retired' ? 'retired' : 'active') as KnowledgeEntryStatus,
    };
  }

  public insertKnowledgeEntry(entry: {
    topic: string;
    question: string;
    bestAnswer: string;
    source: KnowledgeEntrySource;
    score: number;
    modelEndpoint?: string;
  }): KnowledgeEntryRecord {
    const id = `know_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ai_knowledge_entries
          (id, topic, question, best_answer, source, score, model_endpoint, created_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
      )
      .run(
        id,
        String(entry.topic || '').slice(0, 120),
        String(entry.question || '').slice(0, 2000),
        String(entry.bestAnswer || '').slice(0, 12000),
        entry.source,
        Math.max(0, Math.min(100, Number(entry.score) || 0)),
        String(entry.modelEndpoint || '').slice(0, 120),
        now
      );
    return this.getKnowledgeEntry(id) as KnowledgeEntryRecord;
  }

  public getKnowledgeEntry(id: string): KnowledgeEntryRecord | null {
    const r = this.db.prepare('SELECT * FROM ai_knowledge_entries WHERE id = ?').get(id) as any;
    return r ? this.mapKnowledgeRow(r) : null;
  }

  public listKnowledgeEntries(
    opts: { status?: KnowledgeEntryStatus | 'all'; query?: string; limit?: number } = {}
  ): KnowledgeEntryRecord[] {
    const limit = Math.max(1, Math.min(500, Math.floor(opts.limit ?? 100)));
    const status = opts.status || 'active';
    const rows = (
      status === 'all'
        ? this.db.prepare('SELECT * FROM ai_knowledge_entries ORDER BY created_at DESC LIMIT ?').all(limit)
        : this.db
            .prepare('SELECT * FROM ai_knowledge_entries WHERE status = ? ORDER BY created_at DESC LIMIT ?')
            .all(status, limit)
    ) as any[];
    const mapped = rows.map((r) => this.mapKnowledgeRow(r));
    const q = String(opts.query || '').trim();
    if (!q) return mapped;
    const lower = q.toLowerCase();
    return mapped.filter(
      (e) =>
        e.topic.toLowerCase().includes(lower) ||
        e.question.toLowerCase().includes(lower) ||
        e.bestAnswer.toLowerCase().includes(lower)
    );
  }

  public deleteKnowledgeEntry(id: string): boolean {
    const info = this.db.prepare('DELETE FROM ai_knowledge_entries WHERE id = ?').run(id);
    return Number(info.changes || 0) > 0;
  }

  public retireKnowledgeEntry(id: string): boolean {
    const info = this.db
      .prepare("UPDATE ai_knowledge_entries SET status = 'retired' WHERE id = ?")
      .run(id);
    return Number(info.changes || 0) > 0;
  }

  /** 同题已有 active 条目（沉淀去重用） */
  public findKnowledgeByQuestion(question: string): KnowledgeEntryRecord | null {
    const r = this.db
      .prepare("SELECT * FROM ai_knowledge_entries WHERE question = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1")
      .get(String(question || '').slice(0, 2000)) as any;
    return r ? this.mapKnowledgeRow(r) : null;
  }

  /**
   * 关键词检索（注入位用）：对 active 条目按分词重叠打分，分数与条目 score 混合排序。
   * 条目量小（人工可查可删），全量扫上限 500 条足够；无命中返回空数组。
   */
  public searchKnowledgeEntries(query: string, limit = 3): KnowledgeEntryRecord[] {
    const q = String(query || '').trim();
    if (!q) return [];
    const safeLimit = Math.max(1, Math.min(10, Math.floor(limit)));
    const rows = this.db
      .prepare("SELECT * FROM ai_knowledge_entries WHERE status = 'active' ORDER BY created_at DESC LIMIT 500")
      .all() as any[];
    if (rows.length === 0) return [];
    const qTokens = knowledgeTokens(q);
    if (qTokens.size === 0) return [];
    const scored: Array<{ entry: KnowledgeEntryRecord; rank: number }> = [];
    for (const r of rows) {
      const entry = this.mapKnowledgeRow(r);
      const eTokens = knowledgeTokens(`${entry.topic} ${entry.question} ${entry.bestAnswer.slice(0, 800)}`);
      let overlap = 0;
      for (const t of qTokens) if (eTokens.has(t)) overlap += 1;
      if (overlap === 0) continue;
      const lexical = overlap / Math.max(2, Math.min(qTokens.size, 10));
      scored.push({ entry, rank: lexical * 0.8 + (entry.score / 100) * 0.2 });
    }
    scored.sort((a, b) => b.rank - a.rank);
    return scored.slice(0, safeLimit).map((s) => s.entry);
  }

  /**
   * 语义记忆（第二阶段）：知识条目语义混合检索（与长期记忆同一打分口径）。
   * 开关 ONE_AI_SEMANTIC_MEMORY 关时直接回退 searchKnowledgeEntries（行为不变）；
   * 开时用 semanticLexicalScore（含同义词扩展）与条目 score 混合排序。
   */
  public searchKnowledgeEntriesSemantic(query: string, limit = 3): KnowledgeEntryRecord[] {
    if (!isSemanticMemoryEnabled()) return this.searchKnowledgeEntries(query, limit);
    const q = String(query || '').trim();
    if (!q) return [];
    const safeLimit = Math.max(1, Math.min(10, Math.floor(limit)));
    const rows = this.db
      .prepare("SELECT * FROM ai_knowledge_entries WHERE status = 'active' ORDER BY created_at DESC LIMIT 500")
      .all() as any[];
    if (rows.length === 0) return [];
    const scored: Array<{ entry: KnowledgeEntryRecord; rank: number }> = [];
    for (const r of rows) {
      const entry = this.mapKnowledgeRow(r);
      const sem = semanticLexicalScore(q, `${entry.topic} ${entry.question} ${entry.bestAnswer.slice(0, 800)}`);
      if (sem <= 0.05) continue;
      scored.push({ entry, rank: sem * 0.8 + (entry.score / 100) * 0.2 });
    }
    scored.sort((a, b) => b.rank - a.rank);
    return scored.slice(0, safeLimit).map((s) => s.entry);
  }

  /**
   * 里程碑⑤ 质量分微调（双答裁判胜负回写）：在现有 quality_score 上加减并钳制 35..98，
   * 复用 updateEndpointQualityScore 的写入列口径，不改既有签名。
   */
  public adjustEndpointQualityScore(endpointId: string, delta: number): number | null {
    const ep = this.getEndpoint(endpointId);
    if (!ep) return null;
    const next = Math.max(35, Math.min(98, Math.round((ep.qualityScore + delta) * 10) / 10));
    this.updateEndpointQualityScore(endpointId, next);
    return next;
  }

  /**
   * 里程碑⑤ 系统评测质量分回写：把本轮系统总分按 30% 权重混入窗口内实际用过的端点
   * quality_score（70% 保留原分，避免单轮方差把路由打翻）。哨兵端点跳过。
   * 模型级基准的回写路径（evaluator.ts → updateEndpointQualityScore）保持不变。
   */
  public writebackSystemEvalQuality(sinceIso: string, overallScore: number): number {
    const score = Math.max(0, Math.min(100, Number(overallScore) || 0));
    const rows = this.db
      .prepare(
        `SELECT DISTINCT selected_endpoint_id AS ep FROM ai_usage_ledger
         WHERE created_at >= ? AND status IN ('success', 'degraded')
           AND selected_endpoint_id IS NOT NULL AND selected_endpoint_id != ''`
      )
      .all(sinceIso) as Array<{ ep: string }>;
    let updated = 0;
    for (const row of rows) {
      if (!row.ep || row.ep === EVAL_SYSTEM_ENDPOINT_ID) continue;
      const ep = this.getEndpoint(row.ep);
      if (!ep) continue;
      const blended = Math.round((ep.qualityScore * 0.7 + score * 0.3) * 10) / 10;
      this.updateEndpointQualityScore(row.ep, Math.max(35, Math.min(98, blended)));
      updated += 1;
    }
    return updated;
  }

  public recordDiscoveryRun(run: DiscoveryRunRecord) {
    this.db
      .prepare(
        `INSERT INTO ai_discovery_runs
          (run_id, source_name, models_fetched, new_endpoints_found, deprecated_marked, status, error_log, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.runId,
        run.sourceName,
        run.modelsFetched,
        run.newEndpointsFound,
        run.deprecatedMarked,
        run.status,
        run.errorLog,
        run.startedAt,
        run.finishedAt
      );
  }

  public listDiscoveryRuns(limit = 20): DiscoveryRunRecord[] {
    const rows = this.db.prepare('SELECT * FROM ai_discovery_runs ORDER BY started_at DESC LIMIT ?').all(limit) as any[];
    return rows.map((r) => ({
      runId: r.run_id,
      sourceName: r.source_name,
      modelsFetched: Number(r.models_fetched),
      newEndpointsFound: Number(r.new_endpoints_found),
      deprecatedMarked: Number(r.deprecated_marked),
      status: r.status,
      errorLog: r.error_log,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    }));
  }

  public recordAdminAudit(adminUserId: string, action: string, target: string, detail: Record<string, unknown> = {}) {
    const id = `audit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this.db
      .prepare('INSERT INTO ai_admin_audit_logs (id, admin_user_id, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, adminUserId, action, target, JSON.stringify(detail), new Date().toISOString());
  }

  public listAdminAuditLogs(limit = 50) {
    return this.db
      .prepare('SELECT * FROM ai_admin_audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as any[];
  }

  public getOverviewMetrics() {
    const dayPrefix = new Date().toISOString().slice(0, 10);
    const todayStats = this.db
      .prepare(
        `SELECT
           COUNT(*) AS totalRequests,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successCount,
           SUM(CASE WHEN failover_count > 0 THEN 1 ELSE 0 END) AS failoverCount,
           COALESCE(AVG(NULLIF(ttft_ms, 0)), 0) AS avgTtftMs,
           COALESCE(SUM(estimated_cost_usd), 0) AS todayCostUsd,
           COALESCE(SUM(input_tokens + output_tokens), 0) AS todayTokens
         FROM ai_usage_ledger WHERE created_at >= ?`
      )
      .get(`${dayPrefix}T00:00:00`) as any;

    const endpointCounts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN approval_status = 'approved' AND enabled = 1 THEN 1 ELSE 0 END) AS approved,
           SUM(CASE WHEN approval_status = 'discovered' THEN 1 ELSE 0 END) AS discovered,
           SUM(CASE WHEN approval_status = 'verified' THEN 1 ELSE 0 END) AS verified,
           SUM(CASE WHEN health_status IN ('cooldown', 'degraded', 'offline') THEN 1 ELSE 0 END) AS unhealthy
         FROM model_endpoints`
      )
      .get() as any;

    return {
      todayRequests: Number(todayStats?.totalRequests || 0),
      todaySuccess: Number(todayStats?.successCount || 0),
      todayFailovers: Number(todayStats?.failoverCount || 0),
      avgTtftMs: Math.round(Number(todayStats?.avgTtftMs || 0)),
      todayCostUsd: Number(Number(todayStats?.todayCostUsd || 0).toFixed(6)),
      todayTokens: Number(todayStats?.todayTokens || 0),
      endpoints: {
        total: Number(endpointCounts?.total || 0),
        approved: Number(endpointCounts?.approved || 0),
        discovered: Number(endpointCounts?.discovered || 0),
        verified: Number(endpointCounts?.verified || 0),
        unhealthy: Number(endpointCounts?.unhealthy || 0),
      },
    };
  }

  // ---- Unified Agent Task Session & Confirmation Gate Persistence ----
  public upsertAgentSession(session: {
    sessionId: string;
    userId: string;
    status: string;
    intentSummary: string;
    module: string;
    steps: unknown[];
    payload?: Record<string, unknown>;
    result?: Record<string, unknown> | null;
    errorMessage?: string | null;
    /** 里程碑② 显式计划（可选；不传时保留库里已有 plan_json，不清空） */
    plan?: Record<string, unknown> | null;
    replanCount?: number;
    /** 里程碑③ 任务持久化（可选；不传时 UPDATE 保留库里已有值，不清零） */
    stepCursor?: number;
    budgetUsed?: number;
    lastError?: string | null;
    idempotencyKeys?: string[];
  }) {
    const now = new Date().toISOString();
    // 里程碑③ 新列：INSERT 用默认值兜底；UPDATE 仅在调用方显式传入时才覆盖，
    // 旧调用方（agentOrchestrator 等不传新字段）行为与改动前一致，不会把游标清零。
    const extraSets: string[] = [];
    if (typeof session.stepCursor === 'number') extraSets.push('step_cursor = excluded.step_cursor');
    if (typeof session.budgetUsed === 'number') extraSets.push('budget_used = excluded.budget_used');
    if (session.lastError !== undefined) extraSets.push('last_error = excluded.last_error');
    if (Array.isArray(session.idempotencyKeys)) extraSets.push('idempotency_keys_json = excluded.idempotency_keys_json');
    const extraSql = extraSets.length > 0 ? `, ${extraSets.join(', ')}` : '';
    this.db
      .prepare(
        `INSERT INTO agent_task_sessions
          (session_id, user_id, status, intent_summary, module, steps_json, payload_json, result_json, error_message, plan_json, replan_count, step_cursor, budget_used, last_error, idempotency_keys_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
          status = excluded.status,
          intent_summary = excluded.intent_summary,
          module = excluded.module,
          steps_json = excluded.steps_json,
          payload_json = excluded.payload_json,
          result_json = excluded.result_json,
          error_message = excluded.error_message,
          plan_json = COALESCE(excluded.plan_json, agent_task_sessions.plan_json),
          replan_count = excluded.replan_count${extraSql},
          updated_at = excluded.updated_at`
      )
      .run(
        session.sessionId,
        session.userId,
        session.status,
        session.intentSummary,
        session.module,
        JSON.stringify(session.steps || []),
        JSON.stringify(session.payload || {}),
        session.result ? JSON.stringify(session.result) : null,
        session.errorMessage || null,
        session.plan ? JSON.stringify(session.plan) : null,
        typeof session.replanCount === 'number' ? session.replanCount : 0,
        typeof session.stepCursor === 'number' ? session.stepCursor : 0,
        typeof session.budgetUsed === 'number' ? session.budgetUsed : 0,
        session.lastError ?? null,
        JSON.stringify(Array.isArray(session.idempotencyKeys) ? session.idempotencyKeys : []),
        now,
        now
      );
  }

  /**
   * 里程碑③：任务状态局部更新（taskState.ts 用）。只更新显式传入的字段，
   * 未传字段保持原值；行不存在时返回 false（不隐式建行，建行走 upsertAgentSession）。
   */
  public updateAgentTaskState(
    sessionId: string,
    patch: {
      status?: string;
      steps?: unknown[];
      payload?: Record<string, unknown>;
      result?: Record<string, unknown> | null;
      errorMessage?: string | null;
      plan?: Record<string, unknown> | null;
      replanCount?: number;
      stepCursor?: number;
      budgetUsed?: number;
      lastError?: string | null;
      idempotencyKeys?: string[];
    }
  ): boolean {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status); }
    if (patch.steps !== undefined) { sets.push('steps_json = ?'); params.push(JSON.stringify(patch.steps || [])); }
    if (patch.payload !== undefined) { sets.push('payload_json = ?'); params.push(JSON.stringify(patch.payload || {})); }
    if (patch.result !== undefined) { sets.push('result_json = ?'); params.push(patch.result ? JSON.stringify(patch.result) : null); }
    if (patch.errorMessage !== undefined) { sets.push('error_message = ?'); params.push(patch.errorMessage || null); }
    if (patch.plan !== undefined) { sets.push('plan_json = ?'); params.push(patch.plan ? JSON.stringify(patch.plan) : null); }
    if (typeof patch.replanCount === 'number') { sets.push('replan_count = ?'); params.push(patch.replanCount); }
    if (typeof patch.stepCursor === 'number') { sets.push('step_cursor = ?'); params.push(patch.stepCursor); }
    if (typeof patch.budgetUsed === 'number') { sets.push('budget_used = ?'); params.push(patch.budgetUsed); }
    if (patch.lastError !== undefined) { sets.push('last_error = ?'); params.push(patch.lastError || null); }
    if (Array.isArray(patch.idempotencyKeys)) { sets.push('idempotency_keys_json = ?'); params.push(JSON.stringify(patch.idempotencyKeys)); }
    if (sets.length === 0) return false;
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), sessionId);
    const info = this.db
      .prepare(`UPDATE agent_task_sessions SET ${sets.join(', ')} WHERE session_id = ?`)
      .run(...(params as any[])) as any;
    return Number(info?.changes || 0) > 0;
  }

  /** 里程碑②：单独更新任务计划（规划器写入 plan_json，replan 时累加计数） */
  public updateAgentPlan(sessionId: string, plan: Record<string, unknown> | null, replanCount?: number) {
    const now = new Date().toISOString();
    if (typeof replanCount === 'number') {
      this.db
        .prepare('UPDATE agent_task_sessions SET plan_json = ?, replan_count = ?, updated_at = ? WHERE session_id = ?')
        .run(plan ? JSON.stringify(plan) : null, replanCount, now, sessionId);
    } else {
      this.db
        .prepare('UPDATE agent_task_sessions SET plan_json = ?, updated_at = ? WHERE session_id = ?')
        .run(plan ? JSON.stringify(plan) : null, now, sessionId);
    }
  }

  private mapAgentSessionRow(r: any) {
    let idempotencyKeys: string[] = [];
    try {
      const parsed = JSON.parse(r.idempotency_keys_json || '[]');
      if (Array.isArray(parsed)) idempotencyKeys = parsed.map((k: unknown) => String(k));
    } catch {}
    return {
      sessionId: String(r.session_id),
      userId: String(r.user_id),
      status: String(r.status),
      intentSummary: String(r.intent_summary),
      module: String(r.module),
      steps: JSON.parse(r.steps_json || '[]'),
      payload: JSON.parse(r.payload_json || '{}'),
      result: r.result_json ? JSON.parse(r.result_json) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
      plan: r.plan_json ? JSON.parse(r.plan_json) : null,
      replanCount: Number(r.replan_count || 0),
      // 里程碑③（旧库/旧数据缺列时给默认值，兼容读取）
      stepCursor: Number(r.step_cursor || 0),
      budgetUsed: Number(r.budget_used || 0),
      lastError: r.last_error ? String(r.last_error) : null,
      idempotencyKeys,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public getAgentSession(sessionId: string) {
    const r = this.db.prepare('SELECT * FROM agent_task_sessions WHERE session_id = ?').get(sessionId) as any;
    if (!r) return null;
    return this.mapAgentSessionRow(r);
  }

  public getLatestPausedOrActiveAgentSession(userId: string) {
    const r = this.db
      .prepare(
        `SELECT * FROM agent_task_sessions
         WHERE user_id = ? AND status IN ('paused', 'awaiting_confirmation', 'waiting_confirm', 'pending', 'running')
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(userId) as any;
    if (!r) return null;
    return this.getAgentSession(String(r.session_id));
  }

  public listRecentAgentSessions(userId: string, limit = 12) {
    const rows = this.db
      .prepare('SELECT * FROM agent_task_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(userId, limit) as any[];
    return rows.map((r) => this.mapAgentSessionRow(r));
  }

  // ---- 伙伴 Agent 主动汇报消息（ai_proactive_messages）----
  // 只加方法，不改既有表结构；开关 ONE_AI_PARTNER_BACKGROUND 关时无人写入，残留行无害。

  public insertProactiveMessage(item: {
    id: string;
    userId: string;
    taskId: string;
    kind: 'completed' | 'failed';
    text: string;
  }): boolean {
    try {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO ai_proactive_messages (id, user_id, task_id, kind, text, delivered_at, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(item.id, item.userId, item.taskId || '', item.kind, item.text.slice(0, 4000), now);
      return true;
    } catch {
      return false;
    }
  }

  public listUndeliveredProactiveMessages(
    userId: string,
    limit = 20
  ): Array<{ id: string; taskId: string; kind: string; text: string; createdAt: string }> {
    try {
      const rows = this.db
        .prepare(
          `SELECT id, task_id, kind, text, created_at FROM ai_proactive_messages
           WHERE user_id = ? AND delivered_at IS NULL ORDER BY created_at ASC LIMIT ?`
        )
        .all(userId, Math.max(1, Math.min(50, limit))) as any[];
      return rows.map((r) => ({
        id: String(r.id),
        taskId: String(r.task_id || ''),
        kind: String(r.kind || 'completed'),
        text: String(r.text || ''),
        createdAt: String(r.created_at),
      }));
    } catch {
      return [];
    }
  }

  public markProactiveMessagesDelivered(userId: string, ids: string[]): number {
    const clean = (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 50);
    if (clean.length === 0) return 0;
    try {
      const now = new Date().toISOString();
      const placeholders = clean.map(() => '?').join(', ');
      const info = this.db
        .prepare(
          `UPDATE ai_proactive_messages SET delivered_at = ? WHERE user_id = ? AND delivered_at IS NULL AND id IN (${placeholders})`
        )
        .run(now, userId, ...clean) as any;
      return Number(info?.changes || 0);
    } catch {
      return 0;
    }
  }

  public createPendingConfirmation(item: {
    confirmToken: string;
    sessionId: string;
    userId: string;
    actionType: string;
    targetId: string;
    summary: string;
    preview: Record<string, unknown>;
    ttlMs?: number;
  }) {
    const now = new Date();
    const exp = new Date(now.getTime() + (item.ttlMs || 15 * 60_000));
    this.db
      .prepare(
        `INSERT INTO agent_pending_confirmations
          (confirm_token, session_id, user_id, action_type, target_id, summary, preview_json, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
      .run(
        item.confirmToken,
        item.sessionId,
        item.userId,
        item.actionType,
        item.targetId,
        item.summary,
        JSON.stringify(item.preview || {}),
        exp.toISOString(),
        now.toISOString()
      );
  }

  public getPendingConfirmation(confirmToken: string) {
    const r = this.db
      .prepare('SELECT * FROM agent_pending_confirmations WHERE confirm_token = ?')
      .get(confirmToken) as any;
    if (!r) return null;
    return {
      confirmToken: String(r.confirm_token),
      sessionId: String(r.session_id),
      userId: String(r.user_id),
      actionType: String(r.action_type),
      targetId: String(r.target_id),
      summary: String(r.summary),
      preview: JSON.parse(r.preview_json || '{}'),
      status: String(r.status),
      expiresAt: String(r.expires_at),
      createdAt: String(r.created_at),
    };
  }

  public resolvePendingConfirmation(confirmToken: string, status: 'confirmed' | 'cancelled' | 'expired') {
    this.db
      .prepare('UPDATE agent_pending_confirmations SET status = ? WHERE confirm_token = ?')
      .run(status, confirmToken);
  }

  /** 里程碑③：按任务查最新一条确认请求（续跑时判断已确认/已拒绝/仍待确认） */
  public getPendingConfirmationForSession(sessionId: string) {
    const r = this.db
      .prepare('SELECT * FROM agent_pending_confirmations WHERE session_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(sessionId) as any;
    if (!r) return null;
    return {
      confirmToken: String(r.confirm_token),
      sessionId: String(r.session_id),
      userId: String(r.user_id),
      actionType: String(r.action_type),
      targetId: String(r.target_id),
      summary: String(r.summary),
      preview: JSON.parse(r.preview_json || '{}'),
      status: String(r.status),
      expiresAt: String(r.expires_at),
      createdAt: String(r.created_at),
    };
  }

  /** 里程碑③：按任务查工具审计（续跑幂等核对/排查用，只读） */
  public listToolAuditByTask(taskId: string, limit = 200): Array<Record<string, unknown>> {
    return this.db
      .prepare('SELECT * FROM ai_tool_audit WHERE task_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(taskId, Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
  }
}

export const oneAiDb = new OneAiDatabase();

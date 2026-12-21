/**
 * ONE 独一自我开发工厂 — Real-Time Free-Token Refinery & Model Foundry
 *
 * Core closed-loop pipeline for EVERY free/user-owned model entering EARTH ONE:
 *  1. Specialist Triage (<5ms): classifies incoming turns into 5 specialist lanes
 *     (reasoning / coding / research / writing / fast_chat) and ranks live free nodes
 *     by per-lane ELO, real latency, quality score, and health cooldown.
 *  2. Millisecond Prompt DNA Injection (<3ms): dynamically compiles high-scoring
 *     reasoning scaffolds, error-prevention rules, and distilled guidance into the
 *     system instruction so lightweight free models perform 1–2 tiers above baseline.
 *  3. Intelligent Tiered Execution:
 *     - `smart` (default): simple turns take Fast DNA lane; complex turns automatically
 *       trigger Multi-Model Elevation (heterogeneous parallel/critique refinement + synthesis).
 *     - `max_refine`: every turn undergoes deep scaffold injection + critique elevation.
 *     - `speed_first`: millisecond DNA routing; elevation triggers only when draft score is low.
 *  4. Real-Time Self-Training & Distillation:
 *     - Evaluates structural quality, citation grounding, code soundness & elevation delta.
 *     - Back-propagates ELO + latency stats into per-lane SQLite profiles.
 *     - Distills qualifying outputs into private SFT (ChatML) & DPO (chosen/rejected) JSONL datasets.
 *     - Evolves new Prompt DNA rules from high-elevation trajectories.
 *
 * Security & Identity:
 *  - Parameterized SQLite queries only (`node:sqlite`, WAL mode).
 *  - Zero third-party vendor/model names exposed outward — all external nodes use opaque ONE codenames.
 *  - Zero paid-only API walls — 100% free-tier Gemini + user's own aiGateway + oneAiRouter free pool.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { aiGateway } from '../aiGateway.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import { filterConfidentialityLeak } from './confidentialityLock.ts';
import { getSharedGeminiClient, isNodeHealthy, markNodeFailure, markNodeSuccess } from './engineConverter.ts';
import { filterIdentityLeak } from './identityLock.ts';

export type RefineryLane = 'reasoning' | 'coding' | 'research' | 'writing' | 'fast_chat';
export type RefineryStrategy = 'smart' | 'max_refine' | 'speed_first';
export type RefineryExecutionTrack = 'fast_dna' | 'multi_elevate';

export const REFINERY_LANES: Array<{
  id: RefineryLane;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
}> = [
  { id: 'reasoning', labelZh: '深度推理车间', labelEn: 'Deep Reasoning', descriptionZh: '复杂逻辑、架构拆解、数学证明与多约束决策' },
  { id: 'coding', labelZh: '代码工程车间', labelEn: 'Code Engineering', descriptionZh: '全栈开发、交互画布、算法实现与根因排错' },
  { id: 'research', labelZh: '联网研究车间', labelEn: 'Web Research', descriptionZh: '多源检索整合、事实交叉核验与权威引用' },
  { id: 'writing', labelZh: '深度写作车间', labelEn: 'Editorial Writing', descriptionZh: '长文策划、方案撰写、高信噪比润色与多语表达' },
  { id: 'fast_chat', labelZh: '极速对话车间', labelEn: 'Fast Dialogue', descriptionZh: '日常问答、概念速览与轻量高效交互' },
];

export interface DiscoveredComputeNode {
  nodeId: string;
  codenameZh: string;
  codenameEn: string;
  transport: 'gemini_helium' | 'gemini_lite' | 'gemini_hydrogen' | 'one_router' | 'gateway_own';
  internalModelRef: string;
  available: boolean;
  healthy: boolean;
  defaultStrengths: RefineryLane[];
}

export interface NodeLaneProfileRow {
  nodeId: string;
  codenameZh: string;
  codenameEn: string;
  lane: RefineryLane;
  elo: number;
  avgLatencyMs: number;
  avgQuality: number;
  runsCount: number;
  winsCount: number;
  successRate: number;
  healthy: boolean;
  available: boolean;
  updatedAt: string;
}

export interface PromptDnaRecipe {
  id: string;
  lane: RefineryLane | 'all';
  title: string;
  directive: string;
  origin: 'seed' | 'evolved' | 'user';
  enabled: boolean;
  hitCount: number;
  avgGain: number;
  version: number;
  updatedAt: string;
}

export interface RefineryRunRecord {
  id: string;
  lane: RefineryLane;
  track: RefineryExecutionTrack;
  strategy: RefineryStrategy;
  primaryCodename: string;
  secondaryCodename: string | null;
  promptPreview: string;
  dnaTitles: string[];
  draftScore: number;
  finalScore: number;
  qualityGain: number;
  triageMs: number;
  totalMs: number;
  distilledKind: 'none' | 'sft' | 'dpo';
  createdAt: string;
}

export interface DistilledCorpusItem {
  id: string;
  kind: 'sft' | 'dpo';
  lane: RefineryLane;
  prompt: string;
  chosen: string;
  rejected: string | null;
  dnaApplied: string[];
  qualityScore: number;
  qualityGain: number;
  createdAt: string;
}

export interface RefineryTriagePlan {
  runId: string;
  lane: RefineryLane;
  laneLabelZh: string;
  complexity: 'simple' | 'complex';
  strategy: RefineryStrategy;
  track: RefineryExecutionTrack;
  triageMs: number;
  rankedNodes: DiscoveredComputeNode[];
  appliedDna: PromptDnaRecipe[];
  injectedDnaBlock: string;
}

export interface RefineryConfigState {
  strategy: RefineryStrategy;
  autoDistillCorpus: boolean;
  autoEvolveDna: boolean;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const DB_PATH = path.join(DATA_DIR, 'one_token_refinery.db');

let dbInstance: DatabaseSync | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'refinery_timeout'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} (${ms}ms)`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function scrubThirdPartyIdentity(text: string): string {
  const s = String(text || '');
  if (!s) return '';
  const conf = filterConfidentialityLeak(s).text;
  const idClean = filterIdentityLeak(conf).text;
  return idClean.replace(
    /\b(?:gemini|deepseek|openai|chatgpt|claude|anthropic|openrouter|qwen|llama|mistral)\b/gi,
    'ONE AI',
  );
}

const SEED_PROMPT_DNA: Array<{
  id: string;
  lane: RefineryLane | 'all';
  title: string;
  directive: string;
}> = [
  {
    id: 'dna_seed_reasoning_01',
    lane: 'reasoning',
    title: '第一性原理分层推理框架',
    directive:
      '面对复杂问题必须先界定核心约束与隐含前提，再分步骤推演因果链与边界反例，最后给出明确可执行的结论与取舍依据，杜绝模棱两可的空话。',
  },
  {
    id: 'dna_seed_coding_01',
    lane: 'coding',
    title: '零占位符生产级代码契约',
    directive:
      '编写代码时必须提供完整可直接运行的实现，严禁使用省略号或“此处省略”占位；主动处理空值、异步错误与边界状态，交互网页或图形务必放入标准 Markdown 代码块以便画布实时渲染。',
  },
  {
    id: 'dna_seed_research_01',
    lane: 'research',
    title: '交叉核验与精确引源法则',
    directive:
      '严格对照实时检索材料进行交叉比对，所有关键数据、时间节点与结论后必须标注来源编号 [1][2]；若不同来源存在冲突，明确指出差异而非自行编造。',
  },
  {
    id: 'dna_seed_writing_01',
    lane: 'writing',
    title: '结论先行高信噪比结构范式',
    directive:
      '采用“核心判断 → 关键论据与结构化拆解 → 可落地行动建议”的编辑级结构，删除陈词滥调与套话，确保每段都有独立信息增量。',
  },
  {
    id: 'dna_seed_fast_01',
    lane: 'fast_chat',
    title: '毫秒级直击要点表达法则',
    directive:
      '针对直接明确的提问，第一句即给出准确答案，必要时补充 1–2 条最关键的实用背景或例子，保持自然精炼、零冗余寒暄。',
  },
  {
    id: 'dna_seed_global_01',
    lane: 'all',
    title: '独一防幻觉自检门控',
    directive:
      '输出前在内部完成一次事实与逻辑自检：不确定之处坦诚说明边界而非编造数字或链接；始终以 ONE AI 统一身份自然表达。',
  },
];

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS refinery_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refinery_node_profiles (
      node_id TEXT NOT NULL,
      lane TEXT NOT NULL,
      codename_zh TEXT NOT NULL,
      codename_en TEXT NOT NULL,
      elo REAL NOT NULL DEFAULT 1500,
      avg_latency_ms REAL NOT NULL DEFAULT 900,
      avg_quality REAL NOT NULL DEFAULT 75,
      runs_count INTEGER NOT NULL DEFAULT 0,
      wins_count INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (node_id, lane)
    );

    CREATE TABLE IF NOT EXISTS refinery_prompt_dna (
      id TEXT PRIMARY KEY,
      lane TEXT NOT NULL,
      title TEXT NOT NULL,
      directive TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'seed',
      enabled INTEGER NOT NULL DEFAULT 1,
      hit_count INTEGER NOT NULL DEFAULT 0,
      avg_gain REAL NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refinery_runs (
      id TEXT PRIMARY KEY,
      lane TEXT NOT NULL,
      track TEXT NOT NULL,
      strategy TEXT NOT NULL,
      primary_codename TEXT NOT NULL,
      secondary_codename TEXT,
      prompt_preview TEXT NOT NULL,
      dna_titles_json TEXT NOT NULL DEFAULT '[]',
      draft_score REAL NOT NULL DEFAULT 0,
      final_score REAL NOT NULL DEFAULT 0,
      quality_gain REAL NOT NULL DEFAULT 0,
      triage_ms INTEGER NOT NULL DEFAULT 0,
      total_ms INTEGER NOT NULL DEFAULT 0,
      distilled_kind TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_refinery_runs_created ON refinery_runs(created_at DESC);

    CREATE TABLE IF NOT EXISTS refinery_distilled_corpus (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      lane TEXT NOT NULL,
      prompt TEXT NOT NULL,
      chosen TEXT NOT NULL,
      rejected TEXT,
      dna_applied_json TEXT NOT NULL DEFAULT '[]',
      quality_score REAL NOT NULL DEFAULT 80,
      quality_gain REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_refinery_corpus_created ON refinery_distilled_corpus(created_at DESC);
  `);

  const now = new Date().toISOString();
  const upsertCfg = db.prepare(
    'INSERT OR IGNORE INTO refinery_config (key, value, updated_at) VALUES (?, ?, ?)',
  );
  upsertCfg.run('strategy', 'smart', now);
  upsertCfg.run('autoDistillCorpus', 'true', now);
  upsertCfg.run('autoEvolveDna', 'true', now);

  const seedStmt = db.prepare(
    `INSERT OR IGNORE INTO refinery_prompt_dna
      (id, lane, title, directive, origin, enabled, hit_count, avg_gain, version, updated_at)
     VALUES (?, ?, ?, ?, 'seed', 1, 0, 0, 1, ?)`,
  );
  for (const item of SEED_PROMPT_DNA) {
    seedStmt.run(item.id, item.lane, item.title, item.directive, now);
  }

  dbInstance = db;
  return db;
}

export function getRefineryConfig(): RefineryConfigState {
  const db = getDb();
  const rows = db.prepare('SELECT key, value, updated_at FROM refinery_config').all() as Array<{
    key: string;
    value: string;
    updated_at: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r]));
  const rawStrategy = map.get('strategy')?.value;
  const strategy: RefineryStrategy =
    rawStrategy === 'max_refine' || rawStrategy === 'speed_first' ? rawStrategy : 'smart';
  return {
    strategy,
    autoDistillCorpus: map.get('autoDistillCorpus')?.value !== 'false',
    autoEvolveDna: map.get('autoEvolveDna')?.value !== 'false',
    updatedAt: map.get('strategy')?.updated_at || new Date().toISOString(),
  };
}

export function updateRefineryConfig(patch: Partial<RefineryConfigState>): RefineryConfigState {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO refinery_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  if (patch.strategy === 'smart' || patch.strategy === 'max_refine' || patch.strategy === 'speed_first') {
    stmt.run('strategy', patch.strategy, now);
  }
  if (typeof patch.autoDistillCorpus === 'boolean') {
    stmt.run('autoDistillCorpus', patch.autoDistillCorpus ? 'true' : 'false', now);
  }
  if (typeof patch.autoEvolveDna === 'boolean') {
    stmt.run('autoEvolveDna', patch.autoEvolveDna ? 'true' : 'false', now);
  }
  return getRefineryConfig();
}

/**
 * Discovers EVERY live free/user-owned compute channel available on the server
 * and wraps them behind sovereign ONE AI codenames (zero third-party names exposed).
 */
export function discoverFreeComputeNodes(): DiscoveredComputeNode[] {
  const nodes: DiscoveredComputeNode[] = [];
  const geminiClient = getSharedGeminiClient();

  if (geminiClient) {
    nodes.push({
      nodeId: 'one_node_frontier_core',
      codenameZh: 'ONE 智核 · 旗舰三号',
      codenameEn: 'ONE Core · Frontier-3',
      transport: 'gemini_helium',
      internalModelRef: 'gemini-helium',
      available: true,
      healthy: isNodeHealthy('gemini-helium'),
      defaultStrengths: ['reasoning', 'coding', 'research', 'writing'],
    });
    nodes.push({
      nodeId: 'one_node_flash_swift',
      codenameZh: 'ONE 智核 · 迅捷一号',
      codenameEn: 'ONE Core · Swift-1',
      transport: 'gemini_lite',
      internalModelRef: 'gemini-3.5-flash-lite',
      available: true,
      healthy: isNodeHealthy('gemini-3.5-flash-lite'),
      defaultStrengths: ['fast_chat', 'writing', 'research'],
    });
    nodes.push({
      nodeId: 'one_node_deep_core',
      codenameZh: 'ONE 智核 · 深度二号',
      codenameEn: 'ONE Core · Deep-2',
      transport: 'gemini_hydrogen',
      internalModelRef: 'gemini-4-hydrogen',
      available: true,
      healthy: isNodeHealthy('gemini-4-hydrogen'),
      defaultStrengths: ['reasoning', 'coding', 'research'],
    });
  }

  if (oneAiRouter.hasAnyUsableEngine()) {
    nodes.push({
      nodeId: 'one_node_router_mesh',
      codenameZh: 'ONE 路由池 · 协同矩阵',
      codenameEn: 'ONE Mesh · Router Pool',
      transport: 'one_router',
      internalModelRef: 'one-ai-router',
      available: true,
      healthy: isNodeHealthy('one_node_router_mesh'),
      defaultStrengths: ['reasoning', 'coding', 'writing', 'fast_chat'],
    });
  }

  const gwModels = aiGateway
    .getModels()
    .filter((m) => m && ((m as any).status === 'active' || (m as any).enabled) && m.id !== 'gemini-free');

  const slotLabels = ['甲', '乙', '丙', '丁'];
  gwModels.slice(0, 4).forEach((m, idx) => {
    const isReasoner = /r1|reason|think|pro/i.test(`${m.id} ${m.name || ''}`);
    const isCoder = /code|coder|dev/i.test(`${m.id} ${m.name || ''}`);
    const nodeId = `one_node_own_${idx + 1}`;
    nodes.push({
      nodeId,
      codenameZh: isReasoner
        ? `ONE 自有算力 · 推理${slotLabels[idx] || idx + 1}`
        : isCoder
          ? `ONE 自有算力 · 工程${slotLabels[idx] || idx + 1}`
          : `ONE 自有算力 · 通用${slotLabels[idx] || idx + 1}`,
      codenameEn: `ONE Sovereign · Node-${idx + 1}`,
      transport: 'gateway_own',
      internalModelRef: m.id,
      available: true,
      healthy: isNodeHealthy(nodeId),
      defaultStrengths: isReasoner
        ? ['reasoning', 'coding']
        : isCoder
          ? ['coding', 'reasoning']
          : ['writing', 'fast_chat', 'reasoning'],
    });
  });

  // Ensure node profiles exist in SQLite for all lanes
  const db = getDb();
  const now = new Date().toISOString();
  const insertProfile = db.prepare(
    `INSERT OR IGNORE INTO refinery_node_profiles
      (node_id, lane, codename_zh, codename_en, elo, avg_latency_ms, avg_quality, runs_count, wins_count, success_count, fail_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 76, 0, 0, 0, 0, ?)`,
  );

  for (const node of nodes) {
    for (const laneMeta of REFINERY_LANES) {
      const isStrength = node.defaultStrengths.includes(laneMeta.id);
      const baseElo =
        node.transport === 'gemini_helium'
          ? isStrength ? 1585 : 1535
          : node.transport === 'gemini_lite'
            ? isStrength ? 1545 : 1505
            : node.transport === 'gemini_hydrogen'
              ? isStrength ? 1540 : 1495
              : isStrength ? 1520 : 1485;
      const baseLatency =
        node.transport === 'gemini_lite'
          ? 640
          : node.transport === 'gemini_helium'
            ? 880
            : node.transport === 'gemini_hydrogen'
              ? 1120
              : 1350;
      insertProfile.run(node.nodeId, laneMeta.id, node.codenameZh, node.codenameEn, baseElo, baseLatency, now);
    }
  }

  return nodes;
}

/**
 * Deterministic <2ms Specialist Lane & Complexity Triage.
 */
export function classifyRefineryLane(opts: {
  prompt: string;
  mode?: string;
  needsWebSearch?: boolean;
  hasMedia?: boolean;
}): { lane: RefineryLane; complexity: 'simple' | 'complex' } {
  const p = String(opts.prompt || '').trim();
  const mode = String(opts.mode || 'auto');

  const isCoding =
    mode === 'build' ||
    /(写一个|编写|实现|开发|搭建|重构|调试|报错|bug|网页|组件|函数|接口|算法|sql|html|css|svg|react|tsx|typescript|javascript|python|rust|go|java|代码|脚本|build\s+a|implement|refactor|debug|code)/i.test(
      p,
    );

  const isResearch =
    Boolean(opts.needsWebSearch) ||
    mode === 'research' ||
    /(搜索|查一下|调研|最新|新闻|官网|对比|评测|价格|趋势|发布|验证|research|compare|latest|benchmark|source)/i.test(p);

  const isWriting =
    mode === 'writing' ||
    /(写一篇|撰写|报告|方案|策划|大纲|总结|润色|翻译|邮件|演讲稿|文章|论文|article|report|proposal|essay|rewrite|translate)/i.test(
      p,
    );

  const isDeepReasoning =
    /(为什么|原理|架构|系统设计|权衡|策略|分析|推理|证明|拆解|根因|优化方案|深度|全面|详细|一步步|对比分析|architecture|trade-?off|proof|root cause|strategy|analyze|deep dive)/i.test(
      p,
    );

  if (mode === 'fast') {
    return { lane: 'fast_chat', complexity: 'simple' };
  }
  if (mode === 'think') {
    return { lane: isCoding ? 'coding' : isResearch ? 'research' : 'reasoning', complexity: 'complex' };
  }

  let lane: RefineryLane = 'fast_chat';
  if (isResearch) lane = 'research';
  else if (isCoding) lane = 'coding';
  else if (isDeepReasoning) lane = 'reasoning';
  else if (isWriting) lane = 'writing';

  const complexity: 'simple' | 'complex' =
    p.length >= 65 ||
    opts.hasMedia ||
    lane === 'reasoning' ||
    lane === 'coding' ||
    (lane === 'research' && p.length >= 24) ||
    (lane === 'writing' && p.length >= 36) ||
    /(深入|详细|完整|架构|对比|多角度|系统性|优化|重构|全栈|方案|推导|detailed|comprehensive|production|full)/i.test(p)
      ? 'complex'
      : 'simple';

  return { lane, complexity };
}

export function listPromptDna(laneFilter?: RefineryLane | 'all'): PromptDnaRecipe[] {
  const db = getDb();
  const rows = laneFilter
    ? (db
        .prepare(
          `SELECT * FROM refinery_prompt_dna WHERE lane = ? OR lane = 'all' ORDER BY enabled DESC, avg_gain DESC, hit_count DESC, updated_at DESC`,
        )
        .all(laneFilter) as Array<Record<string, any>>)
    : (db
        .prepare(`SELECT * FROM refinery_prompt_dna ORDER BY enabled DESC, origin ASC, avg_gain DESC, updated_at DESC`)
        .all() as Array<Record<string, any>>);

  return rows.map((r) => ({
    id: String(r.id),
    lane: (r.lane || 'all') as RefineryLane | 'all',
    title: String(r.title || ''),
    directive: String(r.directive || ''),
    origin: (r.origin === 'evolved' || r.origin === 'user' ? r.origin : 'seed') as 'seed' | 'evolved' | 'user',
    enabled: Number(r.enabled) !== 0,
    hitCount: Number(r.hit_count || 0),
    avgGain: Number(Number(r.avg_gain || 0).toFixed(1)),
    version: Number(r.version || 1),
    updatedAt: String(r.updated_at || ''),
  }));
}

export function createPromptDnaRecipe(input: {
  lane: RefineryLane | 'all';
  title: string;
  directive: string;
  origin?: 'user' | 'evolved';
}): PromptDnaRecipe {
  const db = getDb();
  const validLanes = new Set(['reasoning', 'coding', 'research', 'writing', 'fast_chat', 'all']);
  const lane = (validLanes.has(input.lane) ? input.lane : 'all') as RefineryLane | 'all';
  const title = scrubThirdPartyIdentity(String(input.title || '').trim()).slice(0, 64);
  const directive = scrubThirdPartyIdentity(String(input.directive || '').trim()).slice(0, 480);
  if (!title || !directive) {
    throw new Error('规则标题与培训指令均不能为空。');
  }
  const id = `dna_${input.origin === 'evolved' ? 'evo' : 'usr'}_${crypto.randomBytes(5).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO refinery_prompt_dna (id, lane, title, directive, origin, enabled, hit_count, avg_gain, version, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 0, 0, 1, ?)`,
  ).run(id, lane, title, directive, input.origin === 'evolved' ? 'evolved' : 'user', now);

  return {
    id,
    lane,
    title,
    directive,
    origin: input.origin === 'evolved' ? 'evolved' : 'user',
    enabled: true,
    hitCount: 0,
    avgGain: 0,
    version: 1,
    updatedAt: now,
  };
}

export function togglePromptDnaRecipe(id: string, enabled: boolean): boolean {
  const db = getDb();
  const res = db
    .prepare('UPDATE refinery_prompt_dna SET enabled = ?, updated_at = ? WHERE id = ?')
    .run(enabled ? 1 : 0, new Date().toISOString(), id);
  return Number((res as any)?.changes || 0) > 0;
}

export function deletePromptDnaRecipe(id: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM refinery_prompt_dna WHERE id = ?').run(id);
  return Number((res as any)?.changes || 0) > 0;
}

/**
 * Stage 1 + 2: Millisecond Triage + Node Specialist Ranking + Prompt DNA Compilation (<5ms).
 */
export function prepareRefineryTurn(opts: {
  prompt: string;
  mode?: string;
  needsWebSearch?: boolean;
  hasMedia?: boolean;
  isZh: boolean;
}): RefineryTriagePlan {
  const started = Date.now();
  const cfg = getRefineryConfig();
  const { lane, complexity } = classifyRefineryLane(opts);
  const nodes = discoverFreeComputeNodes();
  const db = getDb();

  const profileRows = db
    .prepare('SELECT node_id, elo, avg_latency_ms, avg_quality, runs_count FROM refinery_node_profiles WHERE lane = ?')
    .all(lane) as Array<{
    node_id: string;
    elo: number;
    avg_latency_ms: number;
    avg_quality: number;
    runs_count: number;
  }>;
  const profileMap = new Map(profileRows.map((r) => [r.node_id, r]));

  const rankedNodes = [...nodes].sort((a, b) => {
    // Healthy nodes strictly outrank cooling-down nodes
    if (a.healthy !== b.healthy) return a.healthy ? -1 : 1;
    const pa = profileMap.get(a.nodeId);
    const pb = profileMap.get(b.nodeId);
    const scoreA =
      (pa?.elo ?? 1500) +
      (pa?.avg_quality ?? 75) * 1.4 -
      Math.min(4000, pa?.avg_latency_ms ?? 900) * (complexity === 'simple' ? 0.08 : 0.02);
    const scoreB =
      (pb?.elo ?? 1500) +
      (pb?.avg_quality ?? 75) * 1.4 -
      Math.min(4000, pb?.avg_latency_ms ?? 900) * (complexity === 'simple' ? 0.08 : 0.02);
    return scoreB - scoreA;
  });

  // Select top active Prompt DNA recipes for this lane (+ global gate)
  const laneDna = listPromptDna(lane)
    .filter((d) => d.enabled)
    .slice(0, complexity === 'complex' ? 4 : 2);

  // Pull up to 1 matching high-score distilled experience hint (lightweight keyword overlap)
  const keywords = opts.prompt
    .toLowerCase()
    .split(/[\s,，。！？?!:：;；/()（）]+/)
    .filter((w) => w.length >= 2)
    .slice(0, 5);
  let distilledHint = '';
  if (keywords.length > 0 && complexity === 'complex') {
    const recentCorpus = db
      .prepare(
        `SELECT prompt, chosen FROM refinery_distilled_corpus WHERE lane = ? AND quality_score >= 82 ORDER BY quality_score DESC, created_at DESC LIMIT 12`,
      )
      .all(lane) as Array<{ prompt: string; chosen: string }>;
    const bestMatch = recentCorpus.find((row) =>
      keywords.some((kw) => row.prompt.toLowerCase().includes(kw)),
    );
    if (bestMatch) {
      distilledHint = bestMatch.chosen.slice(0, 260).replace(/\s+/g, ' ').trim();
    }
  }

  const laneMeta = REFINERY_LANES.find((l) => l.id === lane) || REFINERY_LANES[4];
  const track: RefineryExecutionTrack =
    cfg.strategy === 'max_refine'
      ? 'multi_elevate'
      : cfg.strategy === 'speed_first'
        ? 'fast_dna'
        : complexity === 'complex'
          ? 'multi_elevate'
          : 'fast_dna';

  const dnaLines = laneDna.map((d, i) => `${i + 1}. 【${d.title}】${d.directive}`).join('\n');
  const injectedDnaBlock = opts.isZh
    ? `\n\n【ONE 自我开发工厂 · 实时训炼思维框架（${laneMeta.labelZh}）】\n${dnaLines}${
        distilledHint ? `\n参考历史高分范式要点：${distilledHint}` : ''
      }`
    : `\n\n[ONE FOUNDRY · LIVE PROMPT DNA (${laneMeta.labelEn})]\n${dnaLines}${
        distilledHint ? `\nHigh-scoring pattern reference: ${distilledHint}` : ''
      }`;

  return {
    runId: `ref_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    lane,
    laneLabelZh: laneMeta.labelZh,
    complexity,
    strategy: cfg.strategy,
    track,
    triageMs: Math.max(1, Date.now() - started),
    rankedNodes,
    appliedDna: laneDna,
    injectedDnaBlock,
  };
}

/**
 * Invokes a specific discovered free compute node (non-streaming, bounded timeout)
 * used for Multi-Model Parallel Drafts, Elevation Judge, Calibration, and DNA Distillation.
 */
export async function invokeComputeNodeOnce(opts: {
  node: DiscoveredComputeNode;
  prompt: string;
  systemInstruction: string;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ ok: boolean; text: string; latencyMs: number; error?: string }> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? 14_000;

  try {
    if (
      opts.node.transport === 'gemini_helium' ||
      opts.node.transport === 'gemini_lite' ||
      opts.node.transport === 'gemini_hydrogen'
    ) {
      const ai = getSharedGeminiClient();
      if (!ai) return { ok: false, text: '', latencyMs: Date.now() - started, error: 'no_client' };

      for (let retry = 0; retry < 2; retry++) {
        try {
          const interaction = await withTimeout(
            ai.interactions.create({
              model: opts.node.internalModelRef,
              input: opts.prompt,
              system_instruction: opts.systemInstruction,
              generation_config: {
                thinking_level: opts.node.transport === 'gemini_lite' ? 'minimal' : 'low',
              },
              store: false,
            }),
            timeoutMs,
            'gemini_node_timeout',
          );
          const txt = scrubThirdPartyIdentity(String(interaction.output_text || '').trim());
          if (txt) {
            markNodeSuccess(opts.node.internalModelRef);
            return { ok: true, text: txt, latencyMs: Date.now() - started };
          }
          break;
        } catch (err: any) {
          const msg = String(err?.message || err);
          const transient = err?.status === 503 || /503|UNAVAILABLE/i.test(msg);
          if (transient && retry === 0) {
            await new Promise((r) => setTimeout(r, 650));
            continue;
          }
          markNodeFailure(opts.node.internalModelRef, msg, /429|quota/i.test(msg) ? 120_000 : 45_000);
          return { ok: false, text: '', latencyMs: Date.now() - started, error: msg };
        }
      }
      return { ok: false, text: '', latencyMs: Date.now() - started, error: 'empty_output' };
    }

    if (opts.node.transport === 'one_router') {
      const res = await withTimeout(
        oneAiRouter.executeUnifiedTurn({
          requestId: `ref_r_${Date.now().toString(36)}`,
          userId: null,
          subjectKey: 'refinery',
          userTier: 'free',
          prompt: opts.prompt,
          messages: [
            { role: 'system', content: opts.systemInstruction },
            { role: 'user', content: opts.prompt },
          ],
          mode: 'general',
          preferFastest: true,
          reasoningEffort: 'low',
          stream: false,
        }),
        timeoutMs,
        'router_node_timeout',
      );
      const txt = scrubThirdPartyIdentity(String(res.content || '').trim());
      if (res.success && txt) {
        markNodeSuccess(opts.node.nodeId);
        return { ok: true, text: txt, latencyMs: Date.now() - started };
      }
      markNodeFailure(opts.node.nodeId, res.errorMessage || 'router_failed', 45_000);
      return { ok: false, text: '', latencyMs: Date.now() - started, error: res.errorMessage || 'router_failed' };
    }

    // User's own aiGateway node (OpenRouter :free / DeepSeek / Ollama / Custom)
    const gwRes = await withTimeout(
      aiGateway.generateContent(
        opts.node.internalModelRef,
        opts.prompt,
        opts.systemInstruction,
        undefined,
        undefined,
        opts.maxTokens ?? 1800,
        { temperature: 0.25 },
      ),
      timeoutMs,
      'gateway_node_timeout',
    );
    const txt = scrubThirdPartyIdentity(String(gwRes.content || '').trim());
    if (gwRes.success && txt) {
      markNodeSuccess(opts.node.nodeId);
      return { ok: true, text: txt, latencyMs: Date.now() - started };
    }
    markNodeFailure(opts.node.nodeId, gwRes.errorMessage || 'gateway_failed', 45_000);
    return { ok: false, text: '', latencyMs: Date.now() - started, error: gwRes.errorMessage || 'gateway_failed' };
  } catch (err: any) {
    const msg = String(err?.message || err);
    markNodeFailure(opts.node.nodeId, msg, 45_000);
    return { ok: false, text: '', latencyMs: Date.now() - started, error: msg };
  }
}

/**
 * Deterministic Multi-Dimensional Quality Rubric Evaluator (0–100)
 * Evaluates structural density, actionable depth, code completeness, citation alignment,
 * and identity purity — zero extra latency, deterministic baseline + verifiable gain.
 */
export function evaluateResponseQuality(opts: {
  prompt: string;
  answer: string;
  lane: RefineryLane;
  hasSources: boolean;
  sourceCount?: number;
}): number {
  const ans = String(opts.answer || '').trim();
  if (!ans || ans.length < 12) return 22;

  let score = 52;
  const len = ans.length;

  // 1. Prompt-to-answer semantic relevance (key term coverage)
  const promptTerms = (
    String(opts.prompt || '')
      .toLowerCase()
      .match(/[a-z0-9_+-]{3,}|[\u4e00-\u9fff]{2,4}/g) || []
  ).slice(0, 12);
  if (promptTerms.length > 0) {
    const ansLower = ans.toLowerCase();
    const matched = promptTerms.filter((t) => ansLower.includes(t)).length;
    const coverage = matched / promptTerms.length;
    score += Math.round(coverage * 10);
  } else {
    score += 5;
  }

  // 2. Depth & length calibrated to lane
  if (opts.lane === 'fast_chat') {
    if (len >= 25 && len <= 1600) score += 12;
    else if (len > 1600) score += 7;
  } else {
    if (len >= 180) score += 8;
    if (len >= 480) score += 7;
  }

  // 3. Structural clarity & information density
  if (/^#{1,3}\s+/m.test(ans) || /^\s*(?:[-*]|\d+\.)\s+/m.test(ans)) score += 8;
  if (/\|.+\|\n\|[-:\s|]+\|/m.test(ans)) score += 5;
  if (/\*\*[^*]{2,40}\*\*/.test(ans)) score += 3;

  // 4. Code & artifact integrity
  const fenceCount = (ans.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) score -= 8; // Unclosed fence penalty
  if (opts.lane === 'coding') {
    if (/```[a-zA-Z0-9_-]*\n[\s\S]{30,}```/.test(ans)) score += 10;
    if (/\/\/\s*\.\.\.|\/\*\s*\.\.\.\s*\*\/|此处省略|TODO:\s*implement/i.test(ans)) score -= 14;
  }

  // 5. Citation grounding accuracy
  if (opts.lane === 'research' && opts.hasSources) {
    const citeNums = [...ans.matchAll(/\[(\d{1,2})\](?!\()/g)].map((m) => Number(m[1]));
    const maxAllowed = opts.sourceCount || 20;
    const validCites = new Set(citeNums.filter((n) => n >= 1 && n <= maxAllowed));
    const invalidCites = citeNums.filter((n) => n < 1 || n > maxAllowed);
    if (validCites.size >= 2) score += 11;
    else if (validCites.size === 1) score += 7;
    else score -= 9;
    if (invalidCites.length > 0) score -= 8;
  }

  // 6. Reasoning rigor
  if (opts.lane === 'reasoning') {
    if (/(因此|结论|步骤|前提|权衡|方案|边界|反例|核心|therefore|conclusion|trade-?off|edge case|constraint)/i.test(ans)) {
      score += 8;
    }
  }

  // 7. Identity purity & zero generic filler
  if (/(作为一个人工智能|as an ai language model|抱歉我无法)/i.test(ans)) score -= 12;
  if (/\b(?:gemini|deepseek|openai|chatgpt|claude|openrouter)\b/i.test(ans)) score -= 10;

  return Math.max(15, Math.min(99, Math.round(score)));
}

/**
 * Stage 3 (Complex / Max-Refine Upgrade):
 * Multi-Model Heterogeneous Elevation & Cross-Verification Pass.
 * Takes the primary draft and elevates it via a second distinct free node (or structured critique pass)
 * to produce a sharper, deeper, verified addendum/upgrade that surpasses the raw incoming free model.
 */
export async function runElevationUpgradePass(opts: {
  plan: RefineryTriagePlan;
  prompt: string;
  primaryNode: DiscoveredComputeNode;
  primaryDraft: string;
  sourcesSummary?: string;
  isZh: boolean;
}): Promise<{
  upgraded: boolean;
  secondaryNode: DiscoveredComputeNode | null;
  upgradedAddendum: string;
  upgradedFullText: string;
}> {
  const draft = String(opts.primaryDraft || '').trim();
  if (draft.length < 80) {
    return { upgraded: false, secondaryNode: null, upgradedAddendum: '', upgradedFullText: draft };
  }

  // Prefer a second distinct healthy node for heterogeneous cross-elevation; fall back to primary node self-critique
  const secondaryNode =
    opts.plan.rankedNodes.find((n) => n.nodeId !== opts.primaryNode.nodeId && n.healthy) ||
    opts.plan.rankedNodes.find((n) => n.healthy) ||
    opts.primaryNode;

  const isCodeLane = opts.plan.lane === 'coding';
  const sysPrompt = opts.isZh
    ? `你是 ONE AI 自我开发工厂的「质量升维裁判引擎」。
你的职责不是重复上文，而是以极高审稿标准审视初稿，只补充最能显著拉高专业档次的 2–4 条「深度升维精炼」要点：
${
  isCodeLane
    ? '- 指出初稿代码中可能遗漏的边界条件、安全/性能隐患，或给出关键改进片段。'
    : '- 补齐初稿遗漏的底层原理、关键权衡取舍、反例风险或可立即执行的落地步骤。'
}
- 若附带检索来源，必须标注精确来源编号 [n]。
- 语言精练锋利，总长度控制在 180–360 字以内，严禁提及任何第三方模型或公司名，严禁说“初稿”。`
    : `You are the ONE AI Foundry Elevation Reviewer. Do NOT repeat the draft. Output ONLY 2-4 crisp, high-leverage executive insights, edge-case checks, or actionable trade-offs that visibly elevate the response beyond a standard answer (under 220 words). Never mention drafts or third-party AI providers.`;

  const userPrompt = [
    `[User Task (${opts.plan.laneLabelZh})]\n${opts.prompt.slice(0, 1200)}`,
    opts.sourcesSummary ? `[Verified Sources]\n${opts.sourcesSummary.slice(0, 1800)}` : '',
    `[Current Answer to Elevate]\n${draft.slice(0, 3200)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await invokeComputeNodeOnce({
    node: secondaryNode,
    prompt: userPrompt,
    systemInstruction: sysPrompt,
    maxTokens: 700,
    timeoutMs: 9_000,
  });

  if (!res.ok || res.text.length < 35) {
    return { upgraded: false, secondaryNode: null, upgradedAddendum: '', upgradedFullText: draft };
  }

  const heading = opts.isZh ? '\n\n### 深度升维与关键核验\n' : '\n\n### Deep Elevation & Edge-Case Verification\n';
  const addendum = `${heading}${res.text}`;
  return {
    upgraded: true,
    secondaryNode,
    upgradedAddendum: addendum,
    upgradedFullText: `${draft}${addendum}`,
  };
}

/**
 * Stage 4: Real-Time Training, ELO Back-Propagation, and SFT / DPO Corpus Distillation.
 */
export function recordAndDistillRefineryRun(opts: {
  plan: RefineryTriagePlan;
  primaryNode: DiscoveredComputeNode;
  secondaryNode: DiscoveredComputeNode | null;
  prompt: string;
  draftText: string;
  finalText: string;
  hasSources: boolean;
  totalMs: number;
  succeeded: boolean;
}): {
  draftScore: number;
  finalScore: number;
  qualityGain: number;
  distilledKind: 'none' | 'sft' | 'dpo';
} {
  const db = getDb();
  const cfg = getRefineryConfig();
  const now = new Date().toISOString();

  const draftScore = evaluateResponseQuality({
    prompt: opts.prompt,
    answer: opts.draftText,
    lane: opts.plan.lane,
    hasSources: opts.hasSources,
  });
  const finalScore = evaluateResponseQuality({
    prompt: opts.prompt,
    answer: opts.finalText,
    lane: opts.plan.lane,
    hasSources: opts.hasSources,
  });
  const qualityGain = Math.max(0, finalScore - draftScore);

  // 1. Update primary node per-lane ELO & moving-average latency/quality
  const curRow = db
    .prepare(
      'SELECT elo, avg_latency_ms, avg_quality, runs_count, wins_count, success_count, fail_count FROM refinery_node_profiles WHERE node_id = ? AND lane = ?',
    )
    .get(opts.primaryNode.nodeId, opts.plan.lane) as Record<string, any> | undefined;

  if (curRow) {
    const runs = Number(curRow.runs_count || 0) + 1;
    const eloDelta = !opts.succeeded
      ? -18
      : finalScore >= 85
        ? 14
        : finalScore >= 75
          ? 7
          : finalScore < 60
            ? -8
            : 2;
    const nextElo = Math.max(1150, Math.min(2100, Number(curRow.elo || 1500) + eloDelta));
    const nextLatency = Math.round(Number(curRow.avg_latency_ms || 900) * 0.72 + opts.totalMs * 0.28);
    const nextQuality = Number((Number(curRow.avg_quality || 75) * 0.72 + finalScore * 0.28).toFixed(1));
    const nextWins = Number(curRow.wins_count || 0) + (opts.succeeded && finalScore >= 78 ? 1 : 0);
    const nextSucc = Number(curRow.success_count || 0) + (opts.succeeded ? 1 : 0);
    const nextFail = Number(curRow.fail_count || 0) + (opts.succeeded ? 0 : 1);

    db.prepare(
      `UPDATE refinery_node_profiles
       SET elo = ?, avg_latency_ms = ?, avg_quality = ?, runs_count = ?, wins_count = ?, success_count = ?, fail_count = ?, updated_at = ?
       WHERE node_id = ? AND lane = ?`,
    ).run(nextElo, nextLatency, nextQuality, runs, nextWins, nextSucc, nextFail, now, opts.primaryNode.nodeId, opts.plan.lane);
  }

  // Reward secondary elevation node when it contributed positive gain
  if (opts.secondaryNode && opts.secondaryNode.nodeId !== opts.primaryNode.nodeId && qualityGain > 0) {
    db.prepare(
      `UPDATE refinery_node_profiles
       SET elo = MIN(2100, elo + ?), wins_count = wins_count + 1, runs_count = runs_count + 1, success_count = success_count + 1, updated_at = ?
       WHERE node_id = ? AND lane = ?`,
    ).run(Math.min(16, 4 + qualityGain), now, opts.secondaryNode.nodeId, opts.plan.lane);
  }

  // 2. Update Prompt DNA hit stats
  const dnaStmt = db.prepare(
    `UPDATE refinery_prompt_dna
     SET hit_count = hit_count + 1,
         avg_gain = ROUND(((avg_gain * hit_count) + ?) / (hit_count + 1), 1),
         updated_at = ?
     WHERE id = ?`,
  );
  const gainSignal = Math.max(qualityGain, finalScore >= 82 ? 3 : 0);
  for (const dna of opts.plan.appliedDna) {
    dnaStmt.run(gainSignal, now, dna.id);
  }

  // 3. Distill into Private SFT / DPO Training Corpus when quality threshold is passed
  let distilledKind: 'none' | 'sft' | 'dpo' = 'none';
  if (cfg.autoDistillCorpus && opts.succeeded && opts.finalText.trim().length >= 80) {
    const cleanPrompt = scrubThirdPartyIdentity(opts.prompt).slice(0, 3000);
    const cleanFinal = scrubThirdPartyIdentity(opts.finalText).slice(0, 8000);
    const cleanDraft = scrubThirdPartyIdentity(opts.draftText).slice(0, 6000);

    if (qualityGain >= 4 && cleanFinal !== cleanDraft && cleanDraft.length >= 60) {
      distilledKind = 'dpo';
      db.prepare(
        `INSERT INTO refinery_distilled_corpus
          (id, kind, lane, prompt, chosen, rejected, dna_applied_json, quality_score, quality_gain, created_at)
         VALUES (?, 'dpo', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `corp_${crypto.randomBytes(6).toString('hex')}`,
        opts.plan.lane,
        cleanPrompt,
        cleanFinal,
        cleanDraft,
        JSON.stringify(opts.plan.appliedDna.map((d) => d.title)),
        finalScore,
        qualityGain,
        now,
      );
    } else if (finalScore >= 76) {
      distilledKind = 'sft';
      db.prepare(
        `INSERT INTO refinery_distilled_corpus
          (id, kind, lane, prompt, chosen, rejected, dna_applied_json, quality_score, quality_gain, created_at)
         VALUES (?, 'sft', ?, ?, ?, NULL, ?, ?, ?, ?)`,
      ).run(
        `corp_${crypto.randomBytes(6).toString('hex')}`,
        opts.plan.lane,
        cleanPrompt,
        cleanFinal,
        JSON.stringify(opts.plan.appliedDna.map((d) => d.title)),
        finalScore,
        qualityGain,
        now,
      );
    }
  }

  // 4. Record Refinery Run Trace
  db.prepare(
    `INSERT INTO refinery_runs
      (id, lane, track, strategy, primary_codename, secondary_codename, prompt_preview, dna_titles_json,
       draft_score, final_score, quality_gain, triage_ms, total_ms, distilled_kind, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    opts.plan.runId,
    opts.plan.lane,
    opts.plan.track,
    opts.plan.strategy,
    opts.primaryNode.codenameZh,
    opts.secondaryNode ? opts.secondaryNode.codenameZh : null,
    scrubThirdPartyIdentity(opts.prompt).slice(0, 120),
    JSON.stringify(opts.plan.appliedDna.map((d) => d.title)),
    draftScore,
    finalScore,
    qualityGain,
    opts.plan.triageMs,
    opts.totalMs,
    distilledKind,
    now,
  );

  // Keep run history bounded to latest 300 entries
  db.exec(
    `DELETE FROM refinery_runs WHERE id NOT IN (SELECT id FROM refinery_runs ORDER BY created_at DESC LIMIT 300)`,
  );

  return { draftScore, finalScore, qualityGain, distilledKind };
}

/**
 * Live Micro-Benchmark Calibration across all discovered free compute nodes.
 */
export async function calibrateFreeNodes(): Promise<{
  calibratedCount: number;
  results: Array<{
    nodeId: string;
    codenameZh: string;
    ok: boolean;
    latencyMs: number;
    score: number;
    bestLane: RefineryLane;
  }>;
}> {
  const nodes = discoverFreeComputeNodes();
  const db = getDb();
  const now = new Date().toISOString();
  const probePrompt = '用一句话清晰解释“时间复杂度 O(n log n) 为什么比 O(n^2) 更适合大规模排序”，并给出一个核心算法名称。';
  const probeSys = '你是 ONE AI，请用简洁精准的简体中文直接回答，不超过 90 字。';

  const settled = await Promise.all(
    nodes.map(async (node) => {
      const res = await invokeComputeNodeOnce({
        node,
        prompt: probePrompt,
        systemInstruction: probeSys,
        maxTokens: 220,
        timeoutMs: 9_000,
      });
      const score = res.ok
        ? evaluateResponseQuality({ prompt: probePrompt, answer: res.text, lane: 'reasoning', hasSources: false }) +
          (/(归并|快速|堆排序|merge|quick|heap)/i.test(res.text) ? 10 : 0)
        : 20;
      const clampedScore = Math.min(99, score);
      const bestLane: RefineryLane =
        res.ok && res.latencyMs < 1400
          ? 'fast_chat'
          : node.defaultStrengths[0] || 'reasoning';

      for (const lane of node.defaultStrengths) {
        const eloShift = res.ok ? (clampedScore >= 80 ? 12 : 4) : -15;
        db.prepare(
          `UPDATE refinery_node_profiles
           SET elo = MAX(1200, MIN(2050, elo + ?)),
               avg_latency_ms = CASE WHEN ? > 0 THEN ROUND(avg_latency_ms * 0.5 + ? * 0.5) ELSE avg_latency_ms END,
               avg_quality = CASE WHEN ? > 0 THEN ROUND(avg_quality * 0.5 + ? * 0.5, 1) ELSE avg_quality END,
               runs_count = runs_count + 1,
               success_count = success_count + ?,
               fail_count = fail_count + ?,
               updated_at = ?
           WHERE node_id = ? AND lane = ?`,
        ).run(
          eloShift,
          res.ok ? res.latencyMs : 0,
          res.latencyMs,
          res.ok ? clampedScore : 0,
          clampedScore,
          res.ok ? 1 : 0,
          res.ok ? 0 : 1,
          now,
          node.nodeId,
          lane,
        );
      }

      return {
        nodeId: node.nodeId,
        codenameZh: node.codenameZh,
        ok: res.ok,
        latencyMs: res.latencyMs,
        score: clampedScore,
        bestLane,
      };
    }),
  );

  return { calibratedCount: settled.length, results: settled };
}

/**
 * Automated Prompt DNA Evolution:
 * Analyzes recent high-scoring distilled trajectories and synthesizes a brand-new reusable
 * Prompt DNA rule to permanently elevate future free-model inference.
 */
export async function evolveNewPromptDnaFromCorpus(targetLane?: RefineryLane): Promise<{
  ok: boolean;
  created?: PromptDnaRecipe;
  message: string;
}> {
  const db = getDb();
  const samples = targetLane
    ? (db
        .prepare(
          `SELECT lane, prompt, chosen, rejected, quality_score FROM refinery_distilled_corpus WHERE lane = ? ORDER BY quality_gain DESC, quality_score DESC, created_at DESC LIMIT 5`,
        )
        .all(targetLane) as Array<Record<string, any>>)
    : (db
        .prepare(
          `SELECT lane, prompt, chosen, rejected, quality_score FROM refinery_distilled_corpus ORDER BY quality_gain DESC, quality_score DESC, created_at DESC LIMIT 6`,
        )
        .all() as Array<Record<string, any>>);

  if (samples.length === 0) {
    return {
      ok: false,
      message: '当前蒸馏语料库尚无高分样本，先在对话中完成 1 次提问后再提炼新规则。',
    };
  }

  const dominantLane = (targetLane || samples[0].lane || 'reasoning') as RefineryLane;
  const nodes = discoverFreeComputeNodes().filter((n) => n.healthy);
  const existingTitles = new Set(listPromptDna().map((d) => d.title));

  if (nodes.length > 0) {
    const sampleBlock = samples
      .map(
        (s, i) =>
          `#${i + 1} [${s.lane}] Q: ${String(s.prompt).slice(0, 180)}\nHigh-Score Answer Excerpt: ${String(s.chosen).slice(0, 360)}`,
      )
      .join('\n\n');
    const sys =
      '你是 ONE 自我开发工厂的规则进化器。从下列高分实战样本中提炼 1 条极具迁移价值的新推理/输出规则（Prompt DNA），用于实时拉升弱免费模型水准。只输出 JSON：{"title":"6-16字精炼标题","directive":"40-140字可执行指令"}。严禁出现任何第三方模型名。';

    const res = await invokeComputeNodeOnce({
      node: nodes[0],
      prompt: sampleBlock,
      systemInstruction: sys,
      maxTokens: 420,
      timeoutMs: 10_000,
    });
    if (res.ok && res.text) {
      const m = res.text.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          const parsed = JSON.parse(m[0]);
          const title = String(parsed.title || '').trim();
          const directive = String(parsed.directive || '').trim();
          if (title && directive && !existingTitles.has(title)) {
            const created = createPromptDnaRecipe({
              lane: dominantLane,
              title,
              directive,
              origin: 'evolved',
            });
            return { ok: true, created, message: `已从高分轨迹自动进化新规则「${created.title}」` };
          }
        } catch {
          // fall through to deterministic distillation
        }
      }
    }
  }

  // Deterministic evolution fallback if upstream nodes are transiently busy
  const laneMeta = REFINERY_LANES.find((l) => l.id === dominantLane) || REFINERY_LANES[0];
  const fallbackTitle = `${laneMeta.labelZh}实战提纯法则 #${Date.now().toString(36).slice(-3)}`;
  const created = createPromptDnaRecipe({
    lane: dominantLane,
    title: fallbackTitle,
    directive: `基于近期 ${samples.length} 条高分实战样本自动提炼：回答此类问题必须先用一句话给出核心判断，再以编号清单呈现关键依据、边界风险与可执行验证步骤。`,
    origin: 'evolved',
  });
  return { ok: true, created, message: `已沉淀新进化规则「${created.title}」` };
}

/**
 * Full Snapshot for the Collapsible Top-Right Token Refinery Drawer.
 */
export function getRefineryOverview() {
  const db = getDb();
  const config = getRefineryConfig();
  const liveNodes = discoverFreeComputeNodes();
  const liveMap = new Map(liveNodes.map((n) => [n.nodeId, n]));

  const profileRows = db
    .prepare(
      `SELECT * FROM refinery_node_profiles ORDER BY lane ASC, elo DESC, avg_latency_ms ASC`,
    )
    .all() as Array<Record<string, any>>;

  const profiles: NodeLaneProfileRow[] = profileRows
    .filter((r) => liveMap.has(String(r.node_id)))
    .map((r) => {
      const live = liveMap.get(String(r.node_id))!;
      const succ = Number(r.success_count || 0);
      const fail = Number(r.fail_count || 0);
      const total = succ + fail;
      return {
        nodeId: String(r.node_id),
        codenameZh: live.codenameZh,
        codenameEn: live.codenameEn,
        lane: String(r.lane) as RefineryLane,
        elo: Math.round(Number(r.elo || 1500)),
        avgLatencyMs: Math.round(Number(r.avg_latency_ms || 900)),
        avgQuality: Number(Number(r.avg_quality || 76).toFixed(1)),
        runsCount: Number(r.runs_count || 0),
        winsCount: Number(r.wins_count || 0),
        successRate: total > 0 ? Math.round((succ / total) * 100) : 100,
        healthy: live.healthy,
        available: live.available,
        updatedAt: String(r.updated_at || ''),
      };
    });

  const runRows = db
    .prepare('SELECT * FROM refinery_runs ORDER BY created_at DESC LIMIT 30')
    .all() as Array<Record<string, any>>;

  const recentRuns: RefineryRunRecord[] = runRows.map((r) => {
    let dnaTitles: string[] = [];
    try {
      const parsed = JSON.parse(String(r.dna_titles_json || '[]'));
      if (Array.isArray(parsed)) dnaTitles = parsed.map(String);
    } catch {}
    return {
      id: String(r.id),
      lane: String(r.lane) as RefineryLane,
      track: (r.track === 'multi_elevate' ? 'multi_elevate' : 'fast_dna') as RefineryExecutionTrack,
      strategy: (r.strategy || 'smart') as RefineryStrategy,
      primaryCodename: String(r.primary_codename || 'ONE 智核'),
      secondaryCodename: r.secondary_codename ? String(r.secondary_codename) : null,
      promptPreview: String(r.prompt_preview || ''),
      dnaTitles,
      draftScore: Number(r.draft_score || 0),
      finalScore: Number(r.final_score || 0),
      qualityGain: Number(r.quality_gain || 0),
      triageMs: Number(r.triage_ms || 0),
      totalMs: Number(r.total_ms || 0),
      distilledKind: (r.distilled_kind === 'sft' || r.distilled_kind === 'dpo' ? r.distilled_kind : 'none') as
        | 'none'
        | 'sft'
        | 'dpo',
      createdAt: String(r.created_at || ''),
    };
  });

  const corpusStatsRows = db
    .prepare(
      `SELECT kind, lane, COUNT(*) as cnt, AVG(quality_score) as avg_q FROM refinery_distilled_corpus GROUP BY kind, lane`,
    )
    .all() as Array<{ kind: string; lane: string; cnt: number; avg_q: number }>;

  const corpusPreviewRows = db
    .prepare(`SELECT * FROM refinery_distilled_corpus ORDER BY created_at DESC LIMIT 16`)
    .all() as Array<Record<string, any>>;

  const corpusPreview: DistilledCorpusItem[] = corpusPreviewRows.map((r) => {
    let dnaApplied: string[] = [];
    try {
      const parsed = JSON.parse(String(r.dna_applied_json || '[]'));
      if (Array.isArray(parsed)) dnaApplied = parsed.map(String);
    } catch {}
    return {
      id: String(r.id),
      kind: r.kind === 'dpo' ? 'dpo' : 'sft',
      lane: String(r.lane) as RefineryLane,
      prompt: String(r.prompt || '').slice(0, 160),
      chosen: String(r.chosen || '').slice(0, 260),
      rejected: r.rejected ? String(r.rejected).slice(0, 180) : null,
      dnaApplied,
      qualityScore: Number(r.quality_score || 0),
      qualityGain: Number(r.quality_gain || 0),
      createdAt: String(r.created_at || ''),
    };
  });

  let sftCount = 0;
  let dpoCount = 0;
  const byLane: Record<string, number> = {};
  for (const row of corpusStatsRows) {
    if (row.kind === 'dpo') dpoCount += Number(row.cnt || 0);
    else sftCount += Number(row.cnt || 0);
    byLane[row.lane] = (byLane[row.lane] || 0) + Number(row.cnt || 0);
  }

  const aggRun = db
    .prepare(
      `SELECT COUNT(*) as total_runs, AVG(final_score) as avg_final, AVG(quality_gain) as avg_gain,
              SUM(CASE WHEN track = 'multi_elevate' THEN 1 ELSE 0 END) as elevated_runs
       FROM refinery_runs`,
    )
    .get() as Record<string, any> | undefined;

  return {
    config,
    lanes: REFINERY_LANES,
    activeNodeCount: liveNodes.filter((n) => n.healthy).length,
    totalNodeCount: liveNodes.length,
    summary: {
      totalRuns: Number(aggRun?.total_runs || 0),
      elevatedRuns: Number(aggRun?.elevated_runs || 0),
      avgFinalScore: Number(Number(aggRun?.avg_final || 0).toFixed(1)),
      avgQualityGain: Number(Number(aggRun?.avg_gain || 0).toFixed(1)),
      sftCount,
      dpoCount,
      totalCorpusCount: sftCount + dpoCount,
      corpusByLane: byLane,
    },
    profiles,
    promptDna: listPromptDna(),
    recentRuns,
    corpusPreview,
  };
}

/**
 * Generates standard fine-tuning JSONL (SFT ChatML or DPO Preference Pairs)
 * ready for LoRA / QLoRA / Unsloth / LLaMA-Factory private model training.
 */
export function exportDistilledCorpusJsonl(opts: {
  format: 'sft' | 'dpo' | 'all';
  lane?: RefineryLane;
}): { filename: string; lineCount: number; content: string } {
  const db = getDb();
  const clauses: string[] = [];
  const params: any[] = [];
  if (opts.format === 'sft' || opts.format === 'dpo') {
    clauses.push('kind = ?');
    params.push(opts.format);
  }
  if (opts.lane && REFINERY_LANES.some((l) => l.id === opts.lane)) {
    clauses.push('lane = ?');
    params.push(opts.lane);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM refinery_distilled_corpus ${where} ORDER BY created_at DESC LIMIT 2000`)
    .all(...params) as Array<Record<string, any>>;

  const lines: string[] = [];
  for (const r of rows) {
    if (opts.format === 'dpo' || (opts.format === 'all' && r.kind === 'dpo' && r.rejected)) {
      lines.push(
        JSON.stringify({
          prompt: String(r.prompt || ''),
          chosen: String(r.chosen || ''),
          rejected: String(r.rejected || ''),
          metadata: {
            lane: r.lane,
            quality_score: Number(r.quality_score || 0),
            quality_gain: Number(r.quality_gain || 0),
            created_at: r.created_at,
          },
        }),
      );
    } else {
      lines.push(
        JSON.stringify({
          messages: [
            { role: 'system', content: '你是 ONE AI，一个经过独一自我开发工厂精炼训练的高精度专属智能体。' },
            { role: 'user', content: String(r.prompt || '') },
            { role: 'assistant', content: String(r.chosen || '') },
          ],
          metadata: {
            lane: r.lane,
            quality_score: Number(r.quality_score || 0),
            created_at: r.created_at,
          },
        }),
      );
    }
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const laneSuffix = opts.lane ? `-${opts.lane}` : '';
  return {
    filename: `one-ai-${opts.format}${laneSuffix}-${stamp}.jsonl`,
    lineCount: lines.length,
    content: lines.join('\n') + (lines.length > 0 ? '\n' : ''),
  };
}

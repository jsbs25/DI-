/**
 * ONE AUTONOMOUS INTELLIGENCE · One Developer 自主开发闭环（子任务 F）
 *
 * 提案 → 校验 → 应用 → 验证 → （失败自动回滚）→ 报告。全部复用
 * server/oneAi/selfDevEngine.ts 现有函数，不改其本体：
 * scanRepository / searchCodeInRepo / readRepoFileSlice /
 * validateAndPreviewOperations / createSnapshotForOperations /
 * applyValidatedOperations / runVerificationSuite / rollbackSnapshot。
 *
 * 提案生成走注入的 modelFn；默认走 oneAiRouter.executeUnifiedTurn（免费池，
 * 付费防线不变）。测试注入 stub，绝不真调模型。
 * 运行记录自建表 agent_dev_runs，DB 文件与 oneAi 模块同目录（one_ai.db）。
 * 本服务只做本地提案与本地应用；GitHub 写见 githubFlow.ts（默认关、四重门）。
 */
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyValidatedOperations,
  createSnapshotForOperations,
  readRepoFileSlice,
  rollbackSnapshot,
  runVerificationSuite,
  scanRepository,
  searchCodeInRepo,
  validateAndPreviewOperations,
  type RepositoryMap,
} from '../oneAi/selfDevEngine.ts';
import type { SelfDevFileOperation, SelfDevVerificationCommandResult } from '../oneAi/selfDevDb.ts';
import { oneAiRouter } from '../oneAi/router.ts';

export type AgentDevRunStatus = 'proposed' | 'applied_verified' | 'rolled_back' | 'failed';

export interface AgentDevRunRecord {
  runId: string;
  userId: string;
  goal: string;
  status: AgentDevRunStatus;
  diagnosis: string;
  plan: string[];
  operations: SelfDevFileOperation[];
  verification: { passed: boolean; checks: SelfDevVerificationCommandResult[]; ranAt: string } | null;
  snapshotId: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DevModelFn = (prompt: string) => Promise<string>;

export interface DevEngine {
  scanRepository: typeof scanRepository;
  searchCodeInRepo: typeof searchCodeInRepo;
  readRepoFileSlice: typeof readRepoFileSlice;
  validateAndPreviewOperations: typeof validateAndPreviewOperations;
  createSnapshotForOperations: typeof createSnapshotForOperations;
  applyValidatedOperations: typeof applyValidatedOperations;
  runVerificationSuite: typeof runVerificationSuite;
  rollbackSnapshot: typeof rollbackSnapshot;
}

const defaultEngine: DevEngine = {
  scanRepository,
  searchCodeInRepo,
  readRepoFileSlice,
  validateAndPreviewOperations,
  createSnapshotForOperations,
  applyValidatedOperations,
  runVerificationSuite,
  rollbackSnapshot,
};

/** 默认模型调用：oneAi router 统一回合（免费池优先，付费防线由 router 内部把关） */
export async function defaultDevModelFn(prompt: string): Promise<string> {
  const routed = await oneAiRouter.executeUnifiedTurn({
    requestId: `agent_dev_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
    userId: null,
    subjectKey: 'agent-developer',
    userTier: 'admin',
    prompt,
    messages: [
      {
        role: 'system',
        content:
          '你是 ONE AI 的自主开发引擎。只输出一个 JSON 对象，不要输出其他文字。格式：{"diagnosis":"根因与方案","plan":["步骤"],"operations":[{"path":"相对路径","action":"replace|create|overwrite","rationale":"意图","searchBlock":"replace 时与原文逐字匹配的块","replaceBlock":"替换后块","content":"create/overwrite 时完整内容"}]}。只能改 src/、server/、scripts/ 下文件。',
      },
      { role: 'user', content: prompt },
    ],
    mode: 'agent-developer',
    requiresStructuredOutput: true,
    maxTokens: 4000,
    stream: false,
  });
  if (!routed.success || !routed.content.trim()) {
    throw new Error(routed.errorMessage || 'ONE AI 模型回合未返回可用内容。');
  }
  return routed.content;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractGoalKeywords(goal: string): string[] {
  const tokens = goal
    .replace(/[^\p{L}\p{N}_./-]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  return Array.from(new Set(tokens)).slice(0, 6);
}

export interface DevServiceDeps {
  dbPath?: string;
  modelFn?: DevModelFn;
  engine?: Partial<DevEngine>;
  verificationFn?: DevEngine['runVerificationSuite'];
}

export interface DevRepairResult {
  /** 最后一轮的运行记录（成功为 applied_verified，耗尽轮次为 rolled_back/failed） */
  finalRun: AgentDevRunRecord;
  /** 每一轮的应用结果（含首轮；修复提案生成失败的那轮也计入） */
  rounds: AgentDevRunRecord[];
  /** 是否靠修复轮才成功 */
  repaired: boolean;
}

export interface DevService {
  devPropose(input: { goal: string; files?: string[]; userId?: string; modelFn?: DevModelFn }): Promise<AgentDevRunRecord>;
  devApply(proposalId: string, opts?: { userId?: string; runTsc?: boolean; testScripts?: string[] }): Promise<AgentDevRunRecord>;
  /**
   * 多轮自愈：应用 → 验证失败已回滚 → 把失败信息喂回模型生成修复提案 → 再应用验证，
   * 最多 maxRepairRounds 轮修复（默认 2、上限 3）。每轮独立快照+独立回滚，绝不带病保留改动。
   */
  devApplyWithRepair(
    proposalId: string,
    opts?: { userId?: string; runTsc?: boolean; testScripts?: string[]; maxRepairRounds?: number; modelFn?: DevModelFn }
  ): Promise<DevRepairResult>;
  devReport(runId: string): string | null;
  getRun(runId: string): AgentDevRunRecord | null;
  listRuns(limit?: number): AgentDevRunRecord[];
  close(): void;
}

function resolveDevDbPath(custom?: string): string {
  if (custom && custom.trim()) return custom.trim();
  if (process.env.EARTH_ONE_AI_DB_FILE) return process.env.EARTH_ONE_AI_DB_FILE;
  const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
  return path.join(dir, 'one_ai.db');
}

export function createDevService(deps: DevServiceDeps = {}): DevService {
  const engine: DevEngine = { ...defaultEngine, ...(deps.engine || {}) };
  const verify = deps.verificationFn || engine.runVerificationSuite;
  const dbPath = resolveDevDbPath(deps.dbPath);
  let db: DatabaseSync | null = null;

  function getDb(): DatabaseSync {
    if (!db) {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_dev_runs (
          run_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          goal TEXT NOT NULL,
          status TEXT NOT NULL,
          diagnosis TEXT NOT NULL DEFAULT '',
          plan_json TEXT NOT NULL DEFAULT '[]',
          operations_json TEXT NOT NULL DEFAULT '[]',
          verification_json TEXT,
          snapshot_id TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_agent_dev_runs_time ON agent_dev_runs(updated_at DESC);
      `);
    }
    return db;
  }

  function mapRun(row: any): AgentDevRunRecord {
    const parse = <T,>(raw: any, fallback: T): T => {
      if (!raw || typeof raw !== 'string') return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };
    return {
      runId: String(row.run_id),
      userId: String(row.user_id),
      goal: String(row.goal),
      status: row.status as AgentDevRunStatus,
      diagnosis: String(row.diagnosis || ''),
      plan: parse<string[]>(row.plan_json, []),
      operations: parse<SelfDevFileOperation[]>(row.operations_json, []),
      verification: parse<AgentDevRunRecord['verification']>(row.verification_json, null),
      snapshotId: row.snapshot_id || null,
      errorMessage: row.error_message || null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  function saveRun(run: AgentDevRunRecord): void {
    getDb()
      .prepare(
        `INSERT INTO agent_dev_runs (
          run_id, user_id, goal, status, diagnosis, plan_json, operations_json,
          verification_json, snapshot_id, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          status = excluded.status,
          diagnosis = excluded.diagnosis,
          plan_json = excluded.plan_json,
          operations_json = excluded.operations_json,
          verification_json = excluded.verification_json,
          snapshot_id = excluded.snapshot_id,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at`
      )
      .run(
        run.runId,
        run.userId,
        run.goal,
        run.status,
        run.diagnosis,
        JSON.stringify(run.plan),
        JSON.stringify(run.operations),
        run.verification ? JSON.stringify(run.verification) : null,
        run.snapshotId,
        run.errorMessage,
        run.createdAt,
        run.updatedAt
      );
  }

  function getRun(runId: string): AgentDevRunRecord | null {
    const row = getDb().prepare('SELECT * FROM agent_dev_runs WHERE run_id = ?').get(runId);
    return row ? mapRun(row) : null;
  }

  function listRuns(limit = 30): AgentDevRunRecord[] {
    const rows = getDb()
      .prepare('SELECT * FROM agent_dev_runs ORDER BY updated_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(100, Math.floor(limit))));
    return rows.map(mapRun);
  }

  async function devPropose(input: {
    goal: string;
    files?: string[];
    userId?: string;
    modelFn?: DevModelFn;
  }): Promise<AgentDevRunRecord> {
    const now = new Date().toISOString();
    const runId = `adev_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    const run: AgentDevRunRecord = {
      runId,
      userId: (input.userId || 'agent-developer').slice(0, 96),
      goal: String(input.goal || '').trim().slice(0, 1000),
      status: 'failed',
      diagnosis: '',
      plan: [],
      operations: [],
      verification: null,
      snapshotId: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    if (run.goal.length < 4) {
      run.errorMessage = '开发目标太短，请写清要改什么。';
      saveRun(run);
      return run;
    }
    try {
      const repoMap: RepositoryMap = engine.scanRepository();
      const contextBlocks: string[] = [
        `仓库概览：共 ${repoMap.totalFiles} 个源码文件，${repoMap.totalLines} 行；测试脚本：${repoMap.testScripts.join(', ') || '无'}`,
      ];
      for (const f of (input.files || []).slice(0, 4)) {
        const slice = engine.readRepoFileSlice(f, 1, 200);
        if (slice.ok) {
          contextBlocks.push(`[文件 ${slice.path} 第 ${slice.startLine}-${slice.endLine}/${slice.totalLines} 行]\n${slice.numberedContent}`);
        } else {
          contextBlocks.push(`[文件 ${f} 读取失败] ${slice.error}`);
        }
      }
      for (const kw of extractGoalKeywords(run.goal).slice(0, 4)) {
        const hits = engine.searchCodeInRepo(kw, { maxMatches: 8 });
        if (hits.length > 0) {
          contextBlocks.push(`[检索「${kw}」]\n${hits.map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')}`);
        }
      }
      const prompt = `开发目标：${run.goal}\n\n真实上下文：\n${contextBlocks.join('\n\n---\n\n').slice(-24000)}`;
      const modelFn = input.modelFn || deps.modelFn || defaultDevModelFn;
      const raw = await modelFn(prompt);
      const parsed = extractJsonObject(raw);
      if (!parsed) {
        run.errorMessage = '模型未返回合法 JSON 提案。';
        run.updatedAt = new Date().toISOString();
        saveRun(run);
        return run;
      }
      const rawOps: SelfDevFileOperation[] = Array.isArray(parsed.operations)
        ? (parsed.operations as any[]).map((o) => ({
            path: String(o?.path || ''),
            action: o?.action === 'create' || o?.action === 'overwrite' ? o.action : 'replace',
            rationale: o?.rationale ? String(o.rationale) : undefined,
            searchBlock: typeof o?.searchBlock === 'string' ? o.searchBlock : undefined,
            replaceBlock: typeof o?.replaceBlock === 'string' ? o.replaceBlock : undefined,
            content: typeof o?.content === 'string' ? o.content : undefined,
          }))
        : [];
      const validated = engine.validateAndPreviewOperations(rawOps);
      run.diagnosis = String(parsed.diagnosis || '').slice(0, 2000);
      run.plan = Array.isArray(parsed.plan) ? (parsed.plan as any[]).map(String).slice(0, 12) : [];
      if (!validated.ok) {
        run.errorMessage = `提案校验未通过：${validated.error}`;
        run.updatedAt = new Date().toISOString();
        saveRun(run);
        return run;
      }
      run.operations = validated.operations;
      run.status = 'proposed';
      run.updatedAt = new Date().toISOString();
      saveRun(run);
      return run;
    } catch (err: any) {
      run.errorMessage = err?.message || '提案生成失败。';
      run.updatedAt = new Date().toISOString();
      saveRun(run);
      return run;
    }
  }

  async function devApply(
    proposalId: string,
    opts: { userId?: string; runTsc?: boolean; testScripts?: string[] } = {}
  ): Promise<AgentDevRunRecord> {
    const run = getRun(proposalId);
    if (!run) {
      throw new Error(`未找到提案记录：${proposalId}`);
    }
    if (run.status !== 'proposed' || run.operations.length === 0) {
      run.errorMessage = `提案状态为 ${run.status}，没有可应用的改动。`;
      run.updatedAt = new Date().toISOString();
      saveRun(run);
      return run;
    }
    const adminUserId = (opts.userId || run.userId).slice(0, 96);
    const validated = engine.validateAndPreviewOperations(run.operations);
    if (!validated.ok) {
      run.status = 'failed';
      run.errorMessage = `应用前复检未通过：${validated.error}`;
      run.updatedAt = new Date().toISOString();
      saveRun(run);
      return run;
    }
    const snapshot = engine.createSnapshotForOperations(
      adminUserId,
      run.runId,
      `One Developer: ${run.goal.slice(0, 80)}`,
      validated.operations
    );
    run.snapshotId = snapshot.snapshotId;
    run.operations = validated.operations;
    saveRun(run);
    engine.applyValidatedOperations(validated.operations, snapshot);
    const verification = await verify({
      runTsc: opts.runTsc !== false,
      runBuild: false,
      testScripts: opts.testScripts,
    });
    run.verification = verification;
    if (verification.passed) {
      run.status = 'applied_verified';
      run.errorMessage = null;
    } else {
      const rb = engine.rollbackSnapshot(snapshot.snapshotId, adminUserId);
      run.status = 'rolled_back';
      run.errorMessage = rb.ok
        ? '验证未通过，已自动回滚到修改前的快照。'
        : `验证未通过且回滚失败：${rb.error || '未知原因'}`;
    }
    run.updatedAt = new Date().toISOString();
    saveRun(run);
    return run;
  }

  /** 把一轮验证失败压成给模型看的修复上下文（有界长度，goal 上限 1000 字符内）。 */
  function summarizeVerificationFailure(run: AgentDevRunRecord): string {
    const v = run.verification;
    if (!v) return run.errorMessage || '验证未通过（无明细）。';
    const parts: string[] = [];
    for (const c of v.checks.filter((x) => !x.ok).slice(0, 3)) {
      const diags = (c.diagnostics || [])
        .slice(0, 3)
        .map((d) => `${d.file}:${d.line}:${d.col} ${d.code} ${d.message}`)
        .join('；');
      const tail = String(c.output || '').slice(-200).replace(/\s+/g, ' ').trim();
      parts.push(`检查「${c.name}」失败（exit ${c.exitCode}）${diags ? `，诊断：${diags}` : ''}${tail ? `，输出尾部：${tail}` : ''}`);
    }
    return (parts.join('。') || '验证未通过。').slice(0, 480);
  }

  async function devApplyWithRepair(
    proposalId: string,
    opts: { userId?: string; runTsc?: boolean; testScripts?: string[]; maxRepairRounds?: number; modelFn?: DevModelFn } = {}
  ): Promise<DevRepairResult> {
    const maxRounds = Math.max(0, Math.min(3, Math.floor(opts.maxRepairRounds ?? 2)));
    const first = await devApply(proposalId, opts);
    const rounds: AgentDevRunRecord[] = [first];
    let current = first;
    let repair = 0;
    while (current.status === 'rolled_back' && repair < maxRounds) {
      repair += 1;
      const repairGoal =
        `${current.goal}\n\n【自愈修复第 ${repair} 轮】上一轮改动验证失败、已自动回滚到原始状态。失败信息：` +
        `${summarizeVerificationFailure(current)}\n请针对失败原因给出修复后的完整改动方案（基于回滚后的原始文件状态，不要假设上一轮改动还在）。`;
      const proposal = await devPropose({ goal: repairGoal, userId: opts.userId || current.userId, modelFn: opts.modelFn });
      if (proposal.status !== 'proposed') {
        rounds.push(proposal);
        current = proposal;
        break;
      }
      const applied = await devApply(proposal.runId, opts);
      rounds.push(applied);
      current = applied;
    }
    return {
      finalRun: current,
      rounds,
      repaired: rounds.length > 1 && current.status === 'applied_verified',
    };
  }

  function devReport(runId: string): string | null {
    const run = getRun(runId);
    if (!run) return null;
    const statusLabel: Record<AgentDevRunStatus, string> = {
      proposed: '已提案（未应用）',
      applied_verified: '已应用并验证通过',
      rolled_back: '验证失败已回滚',
      failed: '失败',
    };
    const lines: string[] = [
      `# ONE AI 自主开发报告 ${run.runId}`,
      '',
      `- 目标：${run.goal}`,
      `- 状态：${statusLabel[run.status]}`,
      `- 创建：${run.createdAt}，更新：${run.updatedAt}`,
      run.snapshotId ? `- 回滚快照：${run.snapshotId}` : '- 回滚快照：无',
      '',
      '## 诊断与方案',
      run.diagnosis || '（无）',
      '',
      '## 计划',
      ...(run.plan.length ? run.plan.map((p, i) => `${i + 1}. ${p}`) : ['（无）']),
      '',
      '## 改了什么',
    ];
    if (run.operations.length === 0) {
      lines.push('（无文件改动）');
    } else {
      lines.push('| 文件 | 动作 | 新增行 | 删除行 | 意图 |', '| --- | --- | --- | --- | --- |');
      for (const op of run.operations) {
        lines.push(`| ${op.path} | ${op.action} | ${op.additions ?? '-'} | ${op.deletions ?? '-'} | ${op.rationale || ''} |`);
      }
    }
    lines.push('', '## 测试结果');
    if (!run.verification) {
      lines.push('（尚未验证）');
    } else {
      lines.push(`- 总体：${run.verification.passed ? '全部通过' : '未通过'}（${run.verification.ranAt}）`);
      for (const c of run.verification.checks) {
        lines.push(`- ${c.name}：${c.ok ? 'PASS' : `FAIL（exit ${c.exitCode}）`}，耗时 ${c.durationMs}ms`);
      }
    }
    lines.push(
      '',
      '## 风险',
      '- 本报告只覆盖本地应用与验证；推送 GitHub / 开 PR 需另走四重门（开关 + Boss + confirm + token），且绝不自动合并。',
      run.snapshotId
        ? `- 如需撤销，可用快照 ${run.snapshotId} 回滚（selfDevEngine.rollbackSnapshot）。`
        : '- 尚无快照，未产生可回滚的改动。',
      run.errorMessage ? `- 错误信息：${run.errorMessage}` : '- 无错误信息。',
      '',
      '— ONE AI'
    );
    return lines.join('\n');
  }

  return {
    devPropose,
    devApply,
    devApplyWithRepair,
    devReport,
    getRun,
    listRuns,
    close() {
      if (db) {
        try {
          db.close();
        } catch {}
        db = null;
      }
    },
  };
}

export const devService: DevService = createDevService();

export function devPropose(input: {
  goal: string;
  files?: string[];
  userId?: string;
  modelFn?: DevModelFn;
}): Promise<AgentDevRunRecord> {
  return devService.devPropose(input);
}

export function devApply(
  proposalId: string,
  opts?: { userId?: string; runTsc?: boolean; testScripts?: string[] }
): Promise<AgentDevRunRecord> {
  return devService.devApply(proposalId, opts);
}

export function devApplyWithRepair(
  proposalId: string,
  opts?: { userId?: string; runTsc?: boolean; testScripts?: string[]; maxRepairRounds?: number; modelFn?: DevModelFn }
): Promise<DevRepairResult> {
  return devService.devApplyWithRepair(proposalId, opts);
}

export function devReport(runId: string): string | null {
  return devService.devReport(runId);
}

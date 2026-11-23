import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DB_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const DB_PATH = process.env.EARTH_ONE_SELF_DEV_DB_FILE || path.join(DB_DIR, 'self_dev.db');

export type SelfDevTaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'rolled_back';
export type SelfDevTaskMode = 'plan_only' | 'apply';

export interface SelfDevTaskRecord {
  id: string;
  userId: string;
  goal: string;
  focusFilesJson: string;
  mode: SelfDevTaskMode;
  status: SelfDevTaskStatus;
  summary: string;
  planJson: string;
  diffText: string;
  validationJson: string;
  snapshotId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SelfDevSnapshotRecord {
  id: string;
  taskId: string | null;
  userId: string;
  summary: string;
  filesJson: string;
  createdAt: string;
  restoredAt: string | null;
}

export interface SelfDevTodoRecord {
  id: string;
  title: string;
  detail: string;
  filePath: string | null;
  status: 'open' | 'done';
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface SelfDevTrainingRecord {
  id: string;
  kind: 'instruction' | 'example' | 'feedback' | 'rule';
  title: string;
  content: string;
  tagsJson: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SelfDevTrainingRunRecord {
  id: string;
  status: 'running' | 'completed' | 'failed';
  trigger: 'manual' | 'auto' | 'system';
  summary: string;
  addedCount: number;
  error: string | null;
  rawJson: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface SelfDevAutoTrainSettings {
  enabled: boolean;
  intervalMinutes: number;
  maxStepsPerDay: number;
}

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

export class SelfDevDatabase {
  private db: DatabaseSync;

  constructor(customPath?: string) {
    const finalPath = customPath || DB_PATH;
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(finalPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initTables();
    this.seedDefaultTraining();
  }

  private seedDefaultTraining() {
    const count = (this.db.prepare(`SELECT COUNT(1) as c FROM self_dev_training`).get() as any)?.c || 0;
    if (Number(count) > 0) return;
    const defaults: Array<{kind: SelfDevTrainingRecord['kind']; title: string; content: string; tags: string[]}> = [
      { kind:'rule', title:'先读后改', content:'修改前先理解目标、相关文件和现有模式；不要凭空猜测 API 或文件结构。', tags:['workflow','kilo'] },
      { kind:'rule', title:'最小安全改动', content:'只做完成目标所需的最小改动，不做无关重构；保持现有代码风格和命名。', tags:['safety'] },
      { kind:'rule', title:'验证优先', content:'代码改动后优先运行 tsc/相关校验；失败时分析原因并修复，必要时回滚。', tags:['validation'] },
      { kind:'instruction', title:'输出风格', content:'总结要简洁、技术化、可执行；说明改了什么、验证结果、风险/阻塞点。不要空话。', tags:['style'] },
      { kind:'rule', title:'敏感边界', content:'禁止触碰 .env、密钥、server_data、数据库、部署凭据；敏感核心文件需显式确认。', tags:['security'] },
    ];
    for (const d of defaults) this.upsertTraining({ ...d, enabled: true });
  }

  private initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS self_dev_tasks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        goal TEXT NOT NULL,
        focus_files_json TEXT NOT NULL DEFAULT '[]',
        mode TEXT NOT NULL DEFAULT 'plan_only',
        status TEXT NOT NULL DEFAULT 'pending',
        summary TEXT NOT NULL DEFAULT '',
        plan_json TEXT NOT NULL DEFAULT '{}',
        diff_text TEXT NOT NULL DEFAULT '',
        validation_json TEXT NOT NULL DEFAULT '{}',
        snapshot_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_self_dev_tasks_created ON self_dev_tasks(created_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_snapshots (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        user_id TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        files_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        restored_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_self_dev_snapshots_created ON self_dev_snapshots(created_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_todos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        file_path TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_self_dev_todos_status ON self_dev_todos(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_training (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'instruction',
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_self_dev_training_kind ON self_dev_training(kind, enabled, updated_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_training_runs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'running',
        trigger TEXT NOT NULL DEFAULT 'manual',
        summary TEXT NOT NULL DEFAULT '',
        added_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        raw_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_self_dev_training_runs_created ON self_dev_training_runs(created_at DESC);

      CREATE TABLE IF NOT EXISTS self_dev_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `);
  }

  createTask(input: { userId: string; goal: string; focusFiles?: string[]; mode: SelfDevTaskMode }): SelfDevTaskRecord {
    const id = makeId('sdt');
    const ts = nowIso();
    this.db.prepare(`
      INSERT INTO self_dev_tasks (id,user_id,goal,focus_files_json,mode,status,summary,plan_json,diff_text,validation_json,snapshot_id,error,created_at,updated_at)
      VALUES (?,?,?,?,?,'pending','','{}','{}','{}',NULL,NULL,?,?)
    `).run(id, input.userId, input.goal, JSON.stringify(input.focusFiles || []), input.mode, ts, ts);
    return this.getTask(id)!;
  }

  updateTask(id: string, patch: Partial<Omit<SelfDevTaskRecord, 'id' | 'userId' | 'createdAt'>>): SelfDevTaskRecord | null {
    const cur = this.getTask(id);
    if (!cur) return null;
    const next: SelfDevTaskRecord = {
      ...cur,
      ...patch,
      updatedAt: nowIso(),
    };
    this.db.prepare(`
      UPDATE self_dev_tasks SET goal=?,focus_files_json=?,mode=?,status=?,summary=?,plan_json=?,diff_text=?,validation_json=?,snapshot_id=?,error=?,updated_at=?
      WHERE id=?
    `).run(
      next.goal, next.focusFilesJson, next.mode, next.status, next.summary, next.planJson, next.diffText, next.validationJson,
      next.snapshotId, next.error, next.updatedAt, id
    );
    return this.getTask(id);
  }

  getTask(id: string): SelfDevTaskRecord | null {
    const row = this.db.prepare(`SELECT * FROM self_dev_tasks WHERE id=?`).get(id) as any;
    return row ? this.mapTask(row) : null;
  }

  listTasks(limit = 30): SelfDevTaskRecord[] {
    const rows = this.db.prepare(`SELECT * FROM self_dev_tasks ORDER BY created_at DESC LIMIT ?`).all(Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => this.mapTask(r));
  }

  createSnapshot(input: { taskId?: string | null; userId: string; summary: string; files: Array<{ path: string; existed: boolean; content: string | null }> }): SelfDevSnapshotRecord {
    const id = makeId('sds');
    const ts = nowIso();
    this.db.prepare(`
      INSERT INTO self_dev_snapshots (id,task_id,user_id,summary,files_json,created_at,restored_at)
      VALUES (?,?,?,?,?,?,NULL)
    `).run(id, input.taskId || null, input.userId, input.summary, JSON.stringify(input.files), ts);
    return this.getSnapshot(id)!;
  }

  getSnapshot(id: string): SelfDevSnapshotRecord | null {
    const row = this.db.prepare(`SELECT * FROM self_dev_snapshots WHERE id=?`).get(id) as any;
    return row ? this.mapSnapshot(row) : null;
  }

  listSnapshots(limit = 30): SelfDevSnapshotRecord[] {
    const rows = this.db.prepare(`SELECT * FROM self_dev_snapshots ORDER BY created_at DESC LIMIT ?`).all(Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => this.mapSnapshot(r));
  }

  markSnapshotRestored(id: string) {
    this.db.prepare(`UPDATE self_dev_snapshots SET restored_at=? WHERE id=?`).run(nowIso(), id);
  }

  upsertTodo(input: { id?: string; title: string; detail?: string; filePath?: string | null; status?: 'open' | 'done'; source?: string }): SelfDevTodoRecord {
    const ts = nowIso();
    if (input.id) {
      const cur = this.getTodo(input.id);
      if (cur) {
        this.db.prepare(`UPDATE self_dev_todos SET title=?,detail=?,file_path=?,status=?,source=?,updated_at=? WHERE id=?`)
          .run(input.title, input.detail || '', input.filePath || null, input.status || cur.status, input.source || cur.source, ts, input.id);
        return this.getTodo(input.id)!;
      }
    }
    const id = input.id || makeId('sdtodo');
    this.db.prepare(`INSERT INTO self_dev_todos (id,title,detail,file_path,status,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, input.title, input.detail || '', input.filePath || null, input.status || 'open', input.source || 'manual', ts, ts);
    return this.getTodo(id)!;
  }

  getTodo(id: string): SelfDevTodoRecord | null {
    const row = this.db.prepare(`SELECT * FROM self_dev_todos WHERE id=?`).get(id) as any;
    return row ? this.mapTodo(row) : null;
  }

  listTodos(limit = 100): SelfDevTodoRecord[] {
    const rows = this.db.prepare(`SELECT * FROM self_dev_todos ORDER BY status ASC, updated_at DESC LIMIT ?`).all(Math.max(1, Math.min(200, limit))) as any[];
    return rows.map((r) => this.mapTodo(r));
  }

  deleteTodo(id: string) {
    this.db.prepare(`DELETE FROM self_dev_todos WHERE id=?`).run(id);
  }

  listTraining(limit = 100): SelfDevTrainingRecord[] {
    const rows = this.db.prepare(`SELECT * FROM self_dev_training ORDER BY enabled DESC, updated_at DESC LIMIT ?`).all(Math.max(1, Math.min(300, limit))) as any[];
    return rows.map((r) => this.mapTraining(r));
  }

  getTraining(id: string): SelfDevTrainingRecord | null {
    const row = this.db.prepare(`SELECT * FROM self_dev_training WHERE id=?`).get(id) as any;
    return row ? this.mapTraining(row) : null;
  }

  upsertTraining(input: { id?: string; kind?: SelfDevTrainingRecord['kind']; title: string; content: string; tags?: string[]; enabled?: boolean }): SelfDevTrainingRecord {
    const ts = nowIso();
    const kind = input.kind || 'instruction';
    const tagsJson = JSON.stringify(Array.isArray(input.tags) ? input.tags.filter(Boolean).slice(0, 20) : []);
    const enabled = input.enabled === false ? 0 : 1;
    if (input.id) {
      const cur = this.getTraining(input.id);
      if (cur) {
        this.db.prepare(`UPDATE self_dev_training SET kind=?,title=?,content=?,tags_json=?,enabled=?,updated_at=? WHERE id=?`)
          .run(kind, input.title, input.content, tagsJson, enabled, ts, input.id);
        return this.getTraining(input.id)!;
      }
    }
    const id = input.id || makeId('sdtr');
    this.db.prepare(`INSERT INTO self_dev_training (id,kind,title,content,tags_json,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, kind, input.title, input.content, tagsJson, enabled, ts, ts);
    return this.getTraining(id)!;
  }

  deleteTraining(id: string) {
    this.db.prepare(`DELETE FROM self_dev_training WHERE id=?`).run(id);
  }

  createTrainingRun(input: { trigger: SelfDevTrainingRunRecord['trigger']; summary?: string }): SelfDevTrainingRunRecord {
    const id = makeId('sdtrun');
    const ts = nowIso();
    this.db.prepare(`INSERT INTO self_dev_training_runs (id,status,trigger,summary,added_count,error,raw_json,created_at,finished_at) VALUES (?,'running',?, ?,0,NULL,'{}',?,NULL)`)
      .run(id, input.trigger, input.summary || '', ts);
    return this.getTrainingRun(id)!;
  }

  finishTrainingRun(id: string, patch: { status: 'completed' | 'failed'; summary?: string; addedCount?: number; error?: string | null; raw?: any }) {
    const cur = this.getTrainingRun(id);
    if (!cur) return null;
    this.db.prepare(`UPDATE self_dev_training_runs SET status=?, summary=?, added_count=?, error=?, raw_json=?, finished_at=? WHERE id=?`)
      .run(patch.status, patch.summary ?? cur.summary, Number(patch.addedCount ?? cur.addedCount), patch.error ?? null, JSON.stringify(patch.raw ?? {}), nowIso(), id);
    return this.getTrainingRun(id);
  }

  getTrainingRun(id: string): SelfDevTrainingRunRecord | null {
    const row = this.db.prepare(`SELECT * FROM self_dev_training_runs WHERE id=?`).get(id) as any;
    return row ? this.mapTrainingRun(row) : null;
  }

  listTrainingRuns(limit = 30): SelfDevTrainingRunRecord[] {
    const rows = this.db.prepare(`SELECT * FROM self_dev_training_runs ORDER BY created_at DESC LIMIT ?`).all(Math.max(1, Math.min(100, limit))) as any[];
    return rows.map((r) => this.mapTrainingRun(r));
  }

  countTrainingRunsSince(isoSince: string): number {
    const row = this.db.prepare(`SELECT COUNT(1) as c FROM self_dev_training_runs WHERE created_at >= ?`).get(isoSince) as any;
    return Number(row?.c || 0);
  }

  private static readonly DEFAULT_AUTO_TRAIN_SETTINGS: SelfDevAutoTrainSettings = {
    enabled: true,
    intervalMinutes: 30,
    maxStepsPerDay: 24,
  };

  private readAutoTrainSettingsRow(): SelfDevAutoTrainSettings | null {
    const row = this.db.prepare(`SELECT value_json FROM self_dev_settings WHERE key='self_dev_auto_train'`).get() as any;
    if (!row?.value_json) return null;
    const defaults = SelfDevDatabase.DEFAULT_AUTO_TRAIN_SETTINGS;
    try {
      const v = JSON.parse(String(row.value_json));
      return {
        enabled: v.enabled === undefined ? defaults.enabled : Boolean(v.enabled),
        intervalMinutes: Math.max(10, Math.min(24 * 60, Number(v.intervalMinutes) || defaults.intervalMinutes)),
        maxStepsPerDay: Math.max(1, Math.min(96, Number(v.maxStepsPerDay) || defaults.maxStepsPerDay)),
      };
    } catch {
      return { ...defaults };
    }
  }

  getAutoTrainSettings(): SelfDevAutoTrainSettings {
    const existing = this.readAutoTrainSettingsRow();
    if (existing) return existing;
    const defaults = { ...SelfDevDatabase.DEFAULT_AUTO_TRAIN_SETTINGS };
    this.db.prepare(`INSERT INTO self_dev_settings (key,value_json,updated_at) VALUES ('self_dev_auto_train',?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
      .run(JSON.stringify(defaults), nowIso());
    return defaults;
  }

  setAutoTrainSettings(patch: Partial<SelfDevAutoTrainSettings>): SelfDevAutoTrainSettings {
    const cur = this.readAutoTrainSettingsRow() || SelfDevDatabase.DEFAULT_AUTO_TRAIN_SETTINGS;
    const next: SelfDevAutoTrainSettings = {
      enabled: patch.enabled ?? cur.enabled,
      intervalMinutes: Math.max(30, Math.min(24 * 60, Number(patch.intervalMinutes ?? cur.intervalMinutes))),
      maxStepsPerDay: Math.max(1, Math.min(48, Number(patch.maxStepsPerDay ?? cur.maxStepsPerDay))),
    };
    this.db.prepare(`INSERT INTO self_dev_settings (key,value_json,updated_at) VALUES ('self_dev_auto_train',?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
      .run(JSON.stringify(next), nowIso());
    return next;
  }

  private mapTrainingRun(row: any): SelfDevTrainingRunRecord {
    return {
      id: String(row.id),
      status: (['running','completed','failed'].includes(String(row.status)) ? String(row.status) : 'running') as SelfDevTrainingRunRecord['status'],
      trigger: (['manual','auto','system'].includes(String(row.trigger)) ? String(row.trigger) : 'manual') as SelfDevTrainingRunRecord['trigger'],
      summary: String(row.summary || ''),
      addedCount: Number(row.added_count || 0),
      error: row.error ? String(row.error) : null,
      rawJson: String(row.raw_json || '{}'),
      createdAt: String(row.created_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
    };
  }

  private mapTraining(row: any): SelfDevTrainingRecord {
    return {
      id: String(row.id),
      kind: (['instruction','example','feedback','rule'].includes(String(row.kind)) ? String(row.kind) : 'instruction') as SelfDevTrainingRecord['kind'],
      title: String(row.title || ''),
      content: String(row.content || ''),
      tagsJson: String(row.tags_json || '[]'),
      enabled: Number(row.enabled) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapTask(row: any): SelfDevTaskRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      goal: String(row.goal),
      focusFilesJson: String(row.focus_files_json || '[]'),
      mode: (row.mode === 'apply' ? 'apply' : 'plan_only'),
      status: String(row.status) as SelfDevTaskStatus,
      summary: String(row.summary || ''),
      planJson: String(row.plan_json || '{}'),
      diffText: String(row.diff_text || ''),
      validationJson: String(row.validation_json || '{}'),
      snapshotId: row.snapshot_id ? String(row.snapshot_id) : null,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapSnapshot(row: any): SelfDevSnapshotRecord {
    return {
      id: String(row.id),
      taskId: row.task_id ? String(row.task_id) : null,
      userId: String(row.user_id),
      summary: String(row.summary || ''),
      filesJson: String(row.files_json || '[]'),
      createdAt: String(row.created_at),
      restoredAt: row.restored_at ? String(row.restored_at) : null,
    };
  }

  private mapTodo(row: any): SelfDevTodoRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      detail: String(row.detail || ''),
      filePath: row.file_path ? String(row.file_path) : null,
      status: row.status === 'done' ? 'done' : 'open',
      source: String(row.source || 'manual'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}

export const selfDevDb = new SelfDevDatabase();

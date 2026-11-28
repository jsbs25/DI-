/**
 * One Scheduler · 主动任务系统
 *
 * 三种计划：once（指定时刻一次）、interval（固定间隔）、cron（5 段：
 * 分 时 日 月 周，支持 *、* /n、a-b、a-b/n、逗号列表、月份名 JAN-DEC 与
 * 星期名 SUN-SAT（不分大小写，含 MON-FRI 式范围）、@daily/@hourly/@weekly/
 * @monthly/@yearly/@midnight 别名；周 0/7 均为周日；
 * 日与周同时受限时按标准 cron 语义取「或」。本地时间。秒级 6 段不支持。）
 * tick() 扫到期计划 → enqueue 任务 → 推进 next_run_at；once 触发后自动停用。
 * 单个计划失败不影响其他计划（逐条 try/catch）。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  getRuntimeDb,
  newRuntimeId,
  parseJsonSafe,
  stringifyJsonSafe,
  type AgentSchedule,
  type RuntimeTaskTemplate,
  type ScheduleKind,
} from './runtimeDb.ts';
import { enqueue } from './taskQueue.ts';

export type ScheduleSpec =
  | { type: 'once'; at: number }
  | { type: 'interval'; everyMs: number }
  | { type: 'cron'; expr: string };

function db(): DatabaseSync {
  return getRuntimeDb();
}

/* ---------------- cron 子集解析 ---------------- */

interface CronField {
  values: Set<number>;
  restricted: boolean;
}

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};

function cronTokenValue(token: string, names?: Record<string, number>): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  if (names) {
    const v = names[token.toUpperCase()];
    if (v !== undefined) return v;
  }
  return null;
}

function parseCronField(raw: string, min: number, max: number, names?: Record<string, number>): CronField {
  const values = new Set<number>();
  const text = raw.trim();
  if (!text) throw new Error('cron 字段为空');
  for (const part of text.split(',')) {
    const seg = part.trim();
    if (!seg) throw new Error(`cron 字段不合法：${raw}`);
    const [rangePart, stepPart] = seg.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) throw new Error(`cron 步长不合法：${seg}`);
    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = min;
      hi = max;
    } else if (rangePart.includes('-')) {
      const [aRaw, bRaw, ...rest] = rangePart.split('-');
      const a = rest.length === 0 ? cronTokenValue(aRaw, names) : null;
      const b = rest.length === 0 ? cronTokenValue(bRaw, names) : null;
      if (a === null || b === null) throw new Error(`cron 字段不合法：${seg}`);
      lo = a;
      hi = b;
    } else {
      const single = cronTokenValue(rangePart, names);
      if (single === null) throw new Error(`cron 字段不合法：${seg}`);
      lo = single;
      hi = stepPart === undefined ? lo : max;
    }
    if (lo < min || hi > max || lo > hi) throw new Error(`cron 取值超出范围：${seg}`);
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return { values, restricted: text !== '*' };
}

/** @别名 → 标准 5 段表达式；非别名原样返回（去空白）。 */
export function expandCronAlias(expr: string): string {
  const text = String(expr || '').trim();
  const aliases: Record<string, string> = {
    '@yearly': '0 0 1 1 *',
    '@annually': '0 0 1 1 *',
    '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *',
    '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *',
  };
  return aliases[text.toLowerCase()] || text;
}

export interface ParsedCron {
  minute: CronField;
  hour: CronField;
  dom: CronField;
  month: CronField;
  dow: CronField;
}

export function parseCron(expr: string): ParsedCron {
  const parts = expandCronAlias(expr).split(/\s+/);
  if (parts.length !== 5) throw new Error('cron 必须是 5 段：分 时 日 月 周');
  const [mi, ho, dom, mo, dow] = parts;
  const dowField = parseCronField(dow, 0, 7, DOW_NAMES);
  // 7 与 0 同为周日，归一到 0
  if (dowField.values.has(7)) {
    dowField.values.delete(7);
    dowField.values.add(0);
  }
  return {
    minute: parseCronField(mi, 0, 59),
    hour: parseCronField(ho, 0, 23),
    dom: parseCronField(dom, 1, 31),
    month: parseCronField(mo, 1, 12, MONTH_NAMES),
    dow: dowField,
  };
}

function cronMatches(cron: ParsedCron, d: Date): boolean {
  if (!cron.minute.values.has(d.getMinutes())) return false;
  if (!cron.hour.values.has(d.getHours())) return false;
  if (!cron.month.values.has(d.getMonth() + 1)) return false;
  const domHit = cron.dom.values.has(d.getDate());
  const dowHit = cron.dow.values.has(d.getDay());
  // 标准 cron 语义：日、周同时受限时取「或」，否则取「与」
  if (cron.dom.restricted && cron.dow.restricted) return domHit || dowHit;
  return domHit && dowHit;
}

/* ---------------- 下一次运行计算 ---------------- */

/**
 * 计算 from 之后的下一次触发时刻（epoch ms）；无下一次返回 null。
 * - once：返回 spec.at（哪怕已过，调用方据此判定到期；触发后由 tick 停用）
 * - interval：from + everyMs
 * - cron：严格大于 from 的下一个整分钟匹配点（本地时间），最多向前找 366 天
 */
export function computeNextRun(spec: ScheduleSpec, from: number): number | null {
  if (!spec || typeof spec !== 'object') return null;
  if (spec.type === 'once') {
    const at = Number((spec as { at?: unknown }).at);
    return Number.isFinite(at) ? Math.trunc(at) : null;
  }
  if (spec.type === 'interval') {
    const everyMs = Number((spec as { everyMs?: unknown }).everyMs);
    if (!Number.isFinite(everyMs) || everyMs < 1000) return null;
    return from + Math.trunc(everyMs);
  }
  if (spec.type === 'cron') {
    let cron: ParsedCron;
    try {
      cron = parseCron(String((spec as { expr?: unknown }).expr || ''));
    } catch {
      return null;
    }
    const cursor = new Date(from);
    cursor.setSeconds(0, 0);
    cursor.setMinutes(cursor.getMinutes() + 1);
    const maxSteps = 366 * 24 * 60;
    for (let i = 0; i < maxSteps; i++) {
      if (cronMatches(cron, cursor)) return cursor.getTime();
      cursor.setMinutes(cursor.getMinutes() + 1);
    }
    return null;
  }
  return null;
}

/** 校验并规范化用户传入的 spec；不合法抛中文错误。 */
export function normalizeSpec(kind: ScheduleKind, rawSpec: unknown): ScheduleSpec {
  const spec = (rawSpec && typeof rawSpec === 'object' ? rawSpec : {}) as Record<string, unknown>;
  if (kind === 'once') {
    const at = Number(spec.at);
    if (!Number.isFinite(at) || at <= 0) throw new Error('一次性计划需要有效的执行时间。');
    return { type: 'once', at: Math.trunc(at) };
  }
  if (kind === 'interval') {
    const everyMs = Number(spec.everyMs);
    if (!Number.isFinite(everyMs) || everyMs < 1000) throw new Error('间隔计划的间隔至少 1 秒。');
    return { type: 'interval', everyMs: Math.trunc(everyMs) };
  }
  if (kind === 'cron') {
    const expr = expandCronAlias(String(spec.expr || ''));
    parseCron(expr); // 不合法会抛错
    return { type: 'cron', expr };
  }
  throw new Error('计划类型不合法。');
}

/* ---------------- 计划 CRUD ---------------- */

export interface CreateScheduleInput {
  userId: string;
  name?: string;
  kind: ScheduleKind;
  spec: unknown;
  taskTemplate: RuntimeTaskTemplate;
  now?: number;
}

export function createSchedule(input: CreateScheduleInput): AgentSchedule {
  const now = input.now ?? Date.now();
  const kind: ScheduleKind = (['once', 'interval', 'cron'] as string[]).includes(input.kind)
    ? input.kind
    : 'once';
  const spec = normalizeSpec(kind, input.spec);
  const template = input.taskTemplate;
  if (!template || typeof template.prompt !== 'string' || !template.prompt.trim()) {
    throw new Error('计划需要填写要执行的任务内容。');
  }
  const nextRunAt = kind === 'once' ? (spec as { at: number }).at : computeNextRun(spec, now);
  const row: AgentSchedule = {
    id: newRuntimeId('sch'),
    user_id: String(input.userId || ''),
    name: String(input.name || '').slice(0, 200),
    kind,
    spec_json: stringifyJsonSafe(spec) ?? '{}',
    task_template_json: stringifyJsonSafe(template) ?? '{}',
    enabled: 1,
    next_run_at: nextRunAt,
    last_run_at: null,
    created_at: now,
  };
  db()
    .prepare(
      `INSERT INTO agent_schedules
       (id, user_id, name, kind, spec_json, task_template_json, enabled, next_run_at, last_run_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.id, row.user_id, row.name, row.kind, row.spec_json, row.task_template_json, row.enabled, row.next_run_at, row.last_run_at, row.created_at);
  return row;
}

export function getSchedule(scheduleId: string): AgentSchedule | null {
  const row = db().prepare('SELECT * FROM agent_schedules WHERE id = ?').get(scheduleId) as
    | AgentSchedule
    | undefined;
  return row ?? null;
}

export function listSchedules(userId?: string): AgentSchedule[] {
  if (userId) {
    return db()
      .prepare('SELECT * FROM agent_schedules WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as unknown as AgentSchedule[];
  }
  return db().prepare('SELECT * FROM agent_schedules ORDER BY created_at DESC').all() as unknown as AgentSchedule[];
}

export function deleteSchedule(scheduleId: string): boolean {
  const res = db().prepare('DELETE FROM agent_schedules WHERE id = ?').run(scheduleId);
  return Number(res.changes) === 1;
}

export function setScheduleEnabled(scheduleId: string, enabled: boolean): AgentSchedule | null {
  const res = db()
    .prepare('UPDATE agent_schedules SET enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, scheduleId);
  if (Number(res.changes) !== 1) return null;
  return getSchedule(scheduleId);
}

/* ---------------- tick ---------------- */

export interface SchedulerTickResult {
  enqueuedTaskIds: string[];
  firedScheduleIds: string[];
  errors: Array<{ scheduleId: string; error: string }>;
}

/**
 * 扫一遍到期计划：逐个 enqueue 任务并推进 next_run_at。
 * interval/cron 从 now 起算下一次（不补跑错过的次数，避免风暴）；
 * once 触发后自动停用。单条异常不影响其他计划。
 */
export function schedulerTick(now: number = Date.now()): SchedulerTickResult {
  const result: SchedulerTickResult = { enqueuedTaskIds: [], firedScheduleIds: [], errors: [] };
  let due: AgentSchedule[] = [];
  try {
    due = db()
      .prepare(
        `SELECT * FROM agent_schedules
         WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
         ORDER BY next_run_at ASC LIMIT 100`,
      )
      .all(now) as unknown as AgentSchedule[];
  } catch (err) {
    result.errors.push({ scheduleId: '', error: err instanceof Error ? err.message : String(err) });
    return result;
  }
  for (const schedule of due) {
    try {
      const template = parseJsonSafe<RuntimeTaskTemplate>(schedule.task_template_json);
      if (!template || typeof template.prompt !== 'string' || !template.prompt.trim()) {
        throw new Error('计划的任务模板为空，已跳过。');
      }
      const task = enqueue({
        userId: schedule.user_id,
        title: template.title || schedule.name || '定时任务',
        prompt: template.prompt,
        kind: template.kind,
        payload: { ...(template.payload ?? {}), scheduleId: schedule.id, scheduled: true },
        priority: template.priority,
        maxAttempts: template.maxAttempts,
        runAfter: now,
      });
      result.enqueuedTaskIds.push(task.id);
      result.firedScheduleIds.push(schedule.id);

      const spec = parseJsonSafe<ScheduleSpec>(schedule.spec_json);
      if (schedule.kind === 'once' || !spec) {
        db()
          .prepare('UPDATE agent_schedules SET enabled = 0, last_run_at = ?, next_run_at = NULL WHERE id = ?')
          .run(now, schedule.id);
      } else {
        const next = computeNextRun(spec, now);
        db()
          .prepare('UPDATE agent_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?')
          .run(now, next, schedule.id);
      }
    } catch (err) {
      result.errors.push({
        scheduleId: schedule.id,
        error: err instanceof Error ? err.message : String(err),
      });
      // 坏计划不丢也不死循环：推迟 60 秒再试
      try {
        db()
          .prepare('UPDATE agent_schedules SET next_run_at = ? WHERE id = ?')
          .run(now + 60_000, schedule.id);
      } catch {}
    }
  }
  return result;
}

/* ---------------- 调度器实例 ---------------- */

export interface SchedulerHandle {
  start: () => void;
  stop: () => void;
  tick: (now?: number) => SchedulerTickResult;
  isRunning: () => boolean;
}

export function createScheduler(opts?: {
  intervalMs?: number;
  onTaskEnqueued?: (taskId: string, scheduleId: string) => void;
}): SchedulerHandle {
  const intervalMs = Math.max(500, opts?.intervalMs ?? 5000);
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = (now: number = Date.now()): SchedulerTickResult => {
    const res = schedulerTick(now);
    if (opts?.onTaskEnqueued) {
      res.enqueuedTaskIds.forEach((taskId, i) => {
        try {
          opts.onTaskEnqueued?.(taskId, res.firedScheduleIds[i] || '');
        } catch {}
      });
    }
    return res;
  };

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        try {
          tick();
        } catch {
          // tick 内部已逐条兜底，这里只防意外冒泡
        }
      }, intervalMs);
      if (typeof timer === 'object' && timer && 'unref' in timer) {
        (timer as { unref: () => void }).unref();
      }
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    tick,
    isRunning() {
      return timer !== null;
    },
  };
}

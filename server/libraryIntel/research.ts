/**
 * ONE LIBRARY INTELLIGENCE · 跨书研究（子任务 B）
 *
 * 职责：研究任务 create → plan（拆子问题）→ retrieve（多书取证）→
 * compare（跨书对照）→ report（fact/opinion/analysis/inference 四栏 + 引用）。
 * 经 Agent Runtime 后台跑（server/agentRuntime/taskQueue.ts），支持
 * pause / resume / cancel；完成后写站内通知 + 尽力 Web Push。
 *
 * 状态机（lib_research.status，A 的 ResearchStatus）：
 *   pending → running → done | failed | cancelled；running ⇄ paused。
 * 阶段进度写进 plan_json.stage（planning/retrieving/comparing/reporting），
 * lib_jobs 镜像一份 kind='research' 的进度供前端轮询。
 *
 * Runtime 接线（协调人负责，见 index.ts）：taskQueue 的 kind 枚举没有
 * 'research'，故用 kind='custom' + payload {libraryIntel:'research', researchId}；
 * 本文件导出 createResearchExecutor() 生成 RuntimeExecutor 兼容执行器，
 * 协调人把它与默认执行器做分发（payload.libraryIntel 命中则走研究管线）。
 * Runtime 不可用（开关关/未注入）时 createResearch 仍落库 pending，
 * 由 routes 的「立即运行」或后续 worker 补跑——不假装已在后台跑。
 *
 * 引用纪律：报告四栏每条必须带 chunkIds，且必须在本次检索证据集内；
 * 校验不过的条目丢弃。fact 栏只放原文可证的事实，推断必须进 inference 栏。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  createLibJob,
  getDocument,
  newLibId,
  nowIso,
  updateLibJob,
  type Citation,
  type LibResearch,
  type ResearchStatus,
} from './db.ts';
import {
  assembleCitations,
  buildGroundedPrompt,
  libFail,
  loadReadableDocument,
  type HybridHit,
  type HybridSearchFn,
  type LibResult,
  type ModelFn,
} from './readingAi.ts';

/* ---------------- Runtime 注入契约（与 taskQueue.ts 签名对齐） ---------------- */

export interface RuntimeTaskLike {
  id: string;
  user_id: string;
  payload_json: string | null;
  status: string;
}

export interface ResearchRuntime {
  enqueue: (input: {
    userId: string;
    title?: string;
    prompt: string;
    kind?: 'chat_task' | 'orchestrated' | 'browser' | 'dev' | 'maintenance' | 'custom';
    payload?: Record<string, unknown>;
    priority?: number;
    maxAttempts?: number;
  }) => RuntimeTaskLike;
  pause: (taskId: string) => RuntimeTaskLike | null;
  resume: (taskId: string) => RuntimeTaskLike | null;
  cancel: (taskId: string) => RuntimeTaskLike | null;
  getTask: (taskId: string) => RuntimeTaskLike | null;
  createNotification: (input: {
    userId: string;
    taskId?: string | null;
    title: string;
    body: string;
  }) => unknown;
}

export interface ResearchDeps {
  db: DatabaseSync;
  search: HybridSearchFn;
  runModel: ModelFn;
  /** Agent Runtime 队列（index.ts 注入 taskQueue 的函数；缺省时只落库不入队） */
  runtime?: ResearchRuntime;
  /** 完成通知的 Web Push（尽力而为；index.ts 注入 pushNotificationService） */
  pushNotify?: (
    userId: string,
    payload: { type: 'notification'; title: string; body: string; tag?: string; url?: string },
  ) => Promise<unknown>;
}

/* ---------------- 报告结构 ---------------- */

export interface ReportItem {
  text: string;
  chunkIds: string[];
}

export interface ResearchReport {
  topic: string;
  fact: ReportItem[];
  opinion: ReportItem[];
  analysis: ReportItem[];
  inference: ReportItem[];
  citations: Citation[];
  notice: string;
}

export interface ResearchPlan {
  subQuestions: string[];
  stage?: 'planning' | 'retrieving' | 'comparing' | 'reporting' | 'done';
  runtimeTaskId?: string;
  jobId?: string;
  evidenceChunkIds?: string[];
  compareNotes?: string;
}

const MAX_DOCS = 8;
const MAX_SUB_QUESTIONS = 6;
const HITS_PER_QUESTION = 6;

function parseJsonLoose<T>(raw: string): T | null {
  const text = String(raw || '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export function createResearch(deps: ResearchDeps) {
  const { db, search, runModel, runtime, pushNotify } = deps;

  function getOwnedResearch(userId: string, id: string): LibResearch | null {
    const row = db
      .prepare('SELECT * FROM lib_research WHERE id = ? AND user_id = ?')
      .get(String(id || ''), userId) as LibResearch | undefined;
    return row ?? null;
  }

  function setStatus(id: string, status: ResearchStatus): void {
    db.prepare('UPDATE lib_research SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      nowIso(),
      id,
    );
  }

  function readPlan(row: LibResearch): ResearchPlan {
    try {
      const p = JSON.parse(row.plan_json || '{}') as ResearchPlan;
      return { ...p, subQuestions: Array.isArray(p.subQuestions) ? p.subQuestions : [] };
    } catch {
      return { subQuestions: [] };
    }
  }

  function writePlan(id: string, plan: ResearchPlan): void {
    db.prepare('UPDATE lib_research SET plan_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(plan),
      nowIso(),
      id,
    );
  }

  function currentStatus(id: string): ResearchStatus | null {
    const row = db
      .prepare('SELECT status FROM lib_research WHERE id = ?')
      .get(id) as { status: ResearchStatus } | undefined;
    return row?.status ?? null;
  }

  /** 阶段之间检查：被暂停/取消就停下（状态机守卫）。 */
  function shouldStop(id: string): boolean {
    const s = currentStatus(id);
    return s === 'paused' || s === 'cancelled';
  }

  async function notifyDone(userId: string, research: LibResearch, ok: boolean): Promise<void> {
    const title = ok ? '研究完成了' : '研究没能完成';
    const body = ok
      ? `「${research.topic}」的跨书研究报告已经写好，可以去研究室查看。`
      : `「${research.topic}」这次研究失败了，可以重新发起。`;
    try {
      runtime?.createNotification({ userId, title, body });
    } catch {
      // 通知失败不影响研究状态机
    }
    try {
      await pushNotify?.(userId, {
        type: 'notification',
        title,
        body,
        tag: `library-research-${research.id}`,
        url: '/library',
      });
    } catch {
      // Push 尽力而为
    }
  }

  /* ---------------- 创建 ---------------- */

  /**
   * 创建研究任务：校验每本书可读 → 落库 pending → 建 lib_jobs 镜像 →
   * 有 runtime 则入队（kind='custom' + payload.libraryIntel='research'）。
   */
  function createResearch(
    userId: string,
    input: { topic: string; docIds: string[] },
  ): LibResult<{ research: LibResearch; enqueued: boolean; notice: string }> {
    const topic = String(input.topic || '').trim().slice(0, 500);
    if (!topic) return libFail(400, 'TOPIC_REQUIRED', '研究主题不能为空。');
    const docIds = [...new Set((input.docIds || []).filter(Boolean))].slice(0, MAX_DOCS);
    if (docIds.length === 0) {
      return libFail(400, 'DOCS_REQUIRED', '至少选一本书再开始研究。');
    }
    for (const id of docIds) {
      const r = loadReadableDocument(db, userId, id);
      if (!r.ok) return r; // 越权/不存在一律 404
      if (r.value.status !== 'ready') {
        return libFail(
          409,
          'DOCUMENT_NOT_READY',
          `《${r.value.title}》还没入库完成，等它可检索后再纳入研究。`,
        );
      }
    }
    const row: LibResearch = {
      id: newLibId('research'),
      user_id: userId,
      topic,
      doc_ids_json: JSON.stringify(docIds),
      status: 'pending',
      plan_json: JSON.stringify({ subQuestions: [], stage: 'planning' } satisfies ResearchPlan),
      report_json: '{}',
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    db.prepare(
      `INSERT INTO lib_research (id, user_id, topic, doc_ids_json, status, plan_json, report_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.id, row.user_id, row.topic, row.doc_ids_json, row.status, row.plan_json, row.report_json, row.created_at, row.updated_at);

    const job = createLibJob(db, { userId, kind: 'research', refId: row.id });
    const plan = readPlan(row);
    plan.jobId = job.id;

    let enqueued = false;
    if (runtime) {
      try {
        const task = runtime.enqueue({
          userId,
          title: `跨书研究：${topic}`.slice(0, 200),
          prompt: `执行 ONE 图书馆跨书研究 ${row.id}：${topic}`,
          kind: 'custom',
          payload: { libraryIntel: 'research', researchId: row.id },
          maxAttempts: 2,
        });
        plan.runtimeTaskId = task.id;
        enqueued = true;
      } catch {
        enqueued = false;
      }
    }
    writePlan(row.id, plan);
    return {
      ok: true,
      value: {
        research: { ...row, plan_json: JSON.stringify(plan) },
        enqueued,
        notice: enqueued
          ? '研究已进入后台队列，关掉页面也会继续跑，完成后会通知你。'
          : '研究已建好但后台队列未启用，需要手动点「立即运行」或等队列开启后补跑。',
      },
    };
  }

  function getResearch(userId: string, id: string): LibResult<LibResearch> {
    const row = getOwnedResearch(userId, id);
    if (!row) return libFail(404, 'RESEARCH_NOT_FOUND', '研究任务不存在。');
    return { ok: true, value: row };
  }

  function listResearch(userId: string, opts?: { limit?: number }): LibResearch[] {
    const limit = Math.max(1, Math.min(100, opts?.limit ?? 30));
    return db
      .prepare('SELECT * FROM lib_research WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(userId, limit) as unknown as LibResearch[];
  }

  /* ---------------- 管线（worker 执行器与手动运行共用） ---------------- */

  async function planStage(row: LibResearch): Promise<string[]> {
    const docTitles = (JSON.parse(row.doc_ids_json) as string[])
      .map((id) => getDocument(db, id)?.title || id)
      .join('、');
    const res = await runModel({
      prompt: [
        `为跨书研究主题「${row.topic}」拆解 ${MAX_SUB_QUESTIONS} 个以内可检索的子问题。`,
        `涉及书籍：${docTitles}。子问题要具体、能用书中原文回答。`,
        '只返回严格 JSON：{"subQuestions":["问题1","问题2"]}',
      ].join('\n'),
      systemInstruction:
        'You are ONE AI. Return strict JSON only. Never mention any other AI or model name.',
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 1024,
      temperature: 0.3,
    });
    const parsed = res.success ? parseJsonLoose<{ subQuestions?: unknown[] }>(res.content) : null;
    const subs = (parsed?.subQuestions || [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .slice(0, MAX_SUB_QUESTIONS);
    // 模型失败/格式不对时降级：直接用主题本身检索（诚实降级，不编造子问题）
    return subs.length > 0 ? subs : [row.topic];
  }

  async function retrieveStage(
    row: LibResearch,
    subQuestions: string[],
  ): Promise<HybridHit[]> {
    const docIds = JSON.parse(row.doc_ids_json) as string[];
    const byChunk = new Map<string, HybridHit>();
    for (const q of subQuestions) {
      if (shouldStop(row.id)) break;
      const hits = await search(row.user_id, q, { docIds, limit: HITS_PER_QUESTION });
      for (const h of hits) {
        if (!byChunk.has(h.chunk.id)) byChunk.set(h.chunk.id, h);
      }
    }
    return [...byChunk.values()].slice(0, 24);
  }

  async function compareStage(row: LibResearch, hits: HybridHit[]): Promise<string> {
    if (hits.length === 0) return '';
    const { prompt, systemInstruction } = buildGroundedPrompt(
      hits,
      `围绕「${row.topic}」，对照这几本书的说法：哪里一致、哪里不同、各自依据什么。`,
    );
    const res = await runModel({
      prompt,
      systemInstruction,
      mode: 'library',
      speed: 'deep',
      maxTokens: 2048,
      temperature: 0.4,
    });
    return res.success ? res.content.trim() : '';
  }

  async function reportStage(
    row: LibResearch,
    hits: HybridHit[],
    compareNotes: string,
  ): Promise<ResearchReport> {
    const evidenceBlock = hits
      .map((h) => `[chunk:${h.chunk.id}] 《${h.citation.docTitle}》${h.chunk.text.slice(0, 1200)}`)
      .join('\n\n');
    const res = await runModel({
      prompt: [
        `为跨书研究主题「${row.topic}」写四栏报告。严格只依据下面原文段落。`,
        'fact=原文可直接证实的事实；opinion=书中作者的观点；analysis=基于原文的分析对照；inference=推断（必须标明是推断）。',
        '每条标注来源 chunk id（每段开头方括号里 chunk: 后面的编号）。只返回严格 JSON：',
        '{"fact":[{"text":"...","chunkIds":["xxx"]}],"opinion":[...],"analysis":[...],"inference":[...]}',
        compareNotes ? `\n跨书对照笔记（同样只依据原文）：\n${compareNotes.slice(0, 4000)}` : '',
        '',
        evidenceBlock,
      ].join('\n'),
      systemInstruction:
        'You are ONE AI. Write only from the supplied passages. Return strict JSON only. ' +
        'Never invent chunk ids. Never mention any other AI or model name.',
      mode: 'library',
      speed: 'deep',
      responseMimeType: 'application/json',
      maxTokens: 4096,
      temperature: 0.3,
    });
    const parsed = res.success
      ? parseJsonLoose<Record<string, Array<Record<string, unknown>>>>(res.content)
      : null;
    const validChunkIds = new Set(hits.map((h) => h.chunk.id));
    const norm = (v: unknown): ReportItem[] => {
      if (!Array.isArray(v)) return [];
      return v
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
        .map((x) => ({
          text: String(x.text || '').trim().slice(0, 3000),
          chunkIds: (Array.isArray(x.chunkIds) ? x.chunkIds : [])
            .map((c) => String(c).trim())
            .filter((c) => validChunkIds.has(c)),
        }))
        .filter((x) => x.text && x.chunkIds.length > 0)
        .slice(0, 20);
    };
    const report: ResearchReport = {
      topic: row.topic,
      fact: norm(parsed?.fact),
      opinion: norm(parsed?.opinion),
      analysis: norm(parsed?.analysis),
      inference: norm(parsed?.inference),
      citations: [],
      notice: '',
    };
    const used = new Set<string>();
    for (const col of [report.fact, report.opinion, report.analysis, report.inference]) {
      for (const item of col) item.chunkIds.forEach((c) => used.add(c));
    }
    report.citations = hits.filter((h) => used.has(h.chunk.id)).map((h) => h.citation);
    const totalItems =
      report.fact.length + report.opinion.length + report.analysis.length + report.inference.length;
    report.notice =
      totalItems === 0
        ? '检索证据不足以支撑四栏报告，未编造任何条目。可以换主题或多选几本书重试。'
        : `报告依据 ${hits.length} 段跨书原文；每条都带来源段落可回查。fact 为原文事实，inference 为推断，请分开看。`;
    return report;
  }

  /**
   * 跑完整管线（幂等守卫：已 done/cancelled 直接返回当前状态）。
   * 每阶段落盘 plan.stage 与 lib_jobs 进度；阶段间检查 pause/cancel。
   */
  async function runResearch(researchId: string): Promise<LibResult<LibResearch>> {
    const row = db
      .prepare('SELECT * FROM lib_research WHERE id = ?')
      .get(String(researchId || '')) as LibResearch | undefined;
    if (!row) return libFail(404, 'RESEARCH_NOT_FOUND', '研究任务不存在。');
    if (row.status === 'done' || row.status === 'cancelled') {
      return { ok: true, value: row };
    }
    const plan = readPlan(row);
    const jobId = plan.jobId;
    const setProgress = (p: number) => {
      if (jobId) updateLibJob(db, jobId, { status: 'running', progress: p });
    };
    try {
      setStatus(row.id, 'running');
      setProgress(0.05);

      plan.stage = 'planning';
      writePlan(row.id, plan);
      if (plan.subQuestions.length === 0) {
        plan.subQuestions = await planStage(row);
        writePlan(row.id, plan);
      }
      if (shouldStop(row.id)) return { ok: true, value: getOwnedResearch(row.user_id, row.id)! };
      setProgress(0.25);

      plan.stage = 'retrieving';
      writePlan(row.id, plan);
      const hits = await retrieveStage(row, plan.subQuestions);
      plan.evidenceChunkIds = hits.map((h) => h.chunk.id);
      writePlan(row.id, plan);
      if (shouldStop(row.id)) return { ok: true, value: getOwnedResearch(row.user_id, row.id)! };
      setProgress(0.5);

      plan.stage = 'comparing';
      writePlan(row.id, plan);
      const compareNotes = await compareStage(row, hits);
      plan.compareNotes = compareNotes.slice(0, 8000);
      writePlan(row.id, plan);
      if (shouldStop(row.id)) return { ok: true, value: getOwnedResearch(row.user_id, row.id)! };
      setProgress(0.75);

      plan.stage = 'reporting';
      writePlan(row.id, plan);
      const report = await reportStage(row, hits, compareNotes);
      if (shouldStop(row.id)) return { ok: true, value: getOwnedResearch(row.user_id, row.id)! };

      plan.stage = 'done';
      writePlan(row.id, plan);
      db.prepare(
        'UPDATE lib_research SET status = ?, report_json = ?, updated_at = ? WHERE id = ?',
      ).run('done', JSON.stringify(report), nowIso(), row.id);
      if (jobId) updateLibJob(db, jobId, { status: 'succeeded', progress: 1 });
      const done = getOwnedResearch(row.user_id, row.id)!;
      await notifyDone(row.user_id, done, true);
      return { ok: true, value: done };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // 被暂停/取消时状态已被外部改掉，不要覆盖成 failed
      const cur = currentStatus(row.id);
      if (cur !== 'paused' && cur !== 'cancelled') {
        setStatus(row.id, 'failed');
        if (jobId) updateLibJob(db, jobId, { status: 'failed', error: message.slice(0, 500) });
        await notifyDone(row.user_id, row, false);
      }
      return libFail(500, 'RESEARCH_FAILED', `研究执行失败：${message.slice(0, 300)}`);
    }
  }

  /* ---------------- 暂停 / 恢复 / 取消 ---------------- */

  function pauseResearch(userId: string, id: string): LibResult<LibResearch> {
    const row = getOwnedResearch(userId, id);
    if (!row) return libFail(404, 'RESEARCH_NOT_FOUND', '研究任务不存在。');
    if (row.status !== 'pending' && row.status !== 'running') {
      return libFail(409, 'RESEARCH_NOT_PAUSABLE', `当前状态（${row.status}）不能暂停。`);
    }
    const plan = readPlan(row);
    if (plan.runtimeTaskId && runtime) {
      try {
        runtime.pause(plan.runtimeTaskId);
      } catch {}
    }
    setStatus(row.id, 'paused');
    if (plan.jobId) updateLibJob(db, plan.jobId, { status: 'paused' });
    return { ok: true, value: getOwnedResearch(userId, id)! };
  }

  function resumeResearch(userId: string, id: string): LibResult<LibResearch> {
    const row = getOwnedResearch(userId, id);
    if (!row) return libFail(404, 'RESEARCH_NOT_FOUND', '研究任务不存在。');
    if (row.status !== 'paused') {
      return libFail(409, 'RESEARCH_NOT_RESUMABLE', `当前状态（${row.status}）不能恢复。`);
    }
    const plan = readPlan(row);
    setStatus(row.id, 'pending');
    if (plan.jobId) updateLibJob(db, plan.jobId, { status: 'queued' });
    if (plan.runtimeTaskId && runtime) {
      try {
        const t = runtime.resume(plan.runtimeTaskId);
        if (!t) {
          // runtime 任务已不在可恢复状态：重新入队一份
          const task = runtime.enqueue({
            userId,
            title: `跨书研究：${row.topic}`.slice(0, 200),
            prompt: `执行 ONE 图书馆跨书研究 ${row.id}：${row.topic}`,
            kind: 'custom',
            payload: { libraryIntel: 'research', researchId: row.id },
            maxAttempts: 2,
          });
          plan.runtimeTaskId = task.id;
          writePlan(row.id, plan);
        }
      } catch {}
    }
    return { ok: true, value: getOwnedResearch(userId, id)! };
  }

  function cancelResearch(userId: string, id: string): LibResult<LibResearch> {
    const row = getOwnedResearch(userId, id);
    if (!row) return libFail(404, 'RESEARCH_NOT_FOUND', '研究任务不存在。');
    if (row.status === 'done' || row.status === 'failed' || row.status === 'cancelled') {
      return libFail(409, 'RESEARCH_TERMINAL', `当前状态（${row.status}）已是终态，不能取消。`);
    }
    const plan = readPlan(row);
    if (plan.runtimeTaskId && runtime) {
      try {
        runtime.cancel(plan.runtimeTaskId);
      } catch {}
    }
    setStatus(row.id, 'cancelled');
    if (plan.jobId) updateLibJob(db, plan.jobId, { status: 'cancelled' });
    return { ok: true, value: getOwnedResearch(userId, id)! };
  }

  /** 解析报告 JSON（供 routes/tools 展示；坏数据如实返回空报告结构）。 */
  function parseReport(row: LibResearch): ResearchReport | null {
    try {
      const r = JSON.parse(row.report_json || '{}') as ResearchReport;
      if (!r || typeof r !== 'object' || !('fact' in r)) return null;
      return r;
    } catch {
      return null;
    }
  }

  return {
    createResearch,
    getResearch,
    listResearch,
    runResearch,
    pauseResearch,
    resumeResearch,
    cancelResearch,
    parseReport,
    readPlan,
  };
}

export type Research = ReturnType<typeof createResearch>;

/**
 * Agent Runtime 执行器（与 worker.ts 的 RuntimeExecutor 形状对齐）：
 * 只接 payload.libraryIntel === 'research' 的任务，其余抛错让分发层走默认执行器。
 * 协调人接线示例（server.ts / agentRuntime index）：
 *   const researchExecutor = createResearchExecutor(research);
 *   startAgentRuntime({ executor: async (task, ctx) => {
 *     const p = parseJsonSafe(task.payload_json);
 *     if (p?.libraryIntel === 'research') return researchExecutor(task, ctx);
 *     return defaultRuntimeExecutor(task, ctx);
 *   }});
 */
export function createResearchExecutor(research: Research) {
  return async (
    task: RuntimeTaskLike,
    _ctx?: { heartbeat?: () => void; signal?: AbortSignal },
  ): Promise<{ result: unknown }> => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(task.payload_json || '{}') as Record<string, unknown>;
    } catch {}
    const researchId = String(payload.researchId || '');
    if (payload.libraryIntel !== 'research' || !researchId) {
      throw new Error('非图书馆研究任务，执行器不接管。');
    }
    const r = await research.runResearch(researchId);
    if (!r.ok) throw new Error(r.error);
    return {
      result: {
        researchId,
        status: r.value.status,
        topic: r.value.topic,
      },
    };
  };
}

/** 供 assembleCitations 复用的小工具（研究追问时把报告证据再喂模型用）。 */
export { assembleCitations };

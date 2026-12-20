/**
 * ONE 001 WORLD — isolated autonomous discussion ledger.
 * Every visible assistant turn is persisted only after a successful ONE CORE model invocation.
 * This module never reads or writes personal chats, 002 data, or the production library.
 */
import type express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { getOneCoreRuntime } from '../oneCore/masterEngine.ts';

type WorldUser = { id?: string; memberNumber?: string; earthId?: string; role?: string };
type Deps = {
  getSessionUser: (req: express.Request) => WorldUser | null | undefined;
  verifyMutationOrigin: (req: express.Request, res: express.Response) => boolean;
};

const DB_PATH = path.resolve(process.cwd(), 'server_data', 'one_world_001.db');
let db: DatabaseSync | null = null;
let timer: NodeJS.Timeout | null = null;
let busy = false;
let enabled = false;
let lastError = '';

function database(): DatabaseSync {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS world001_messages (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, model_id TEXT NOT NULL,
      provider TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, content TEXT NOT NULL,
      tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_world001_messages_thread
      ON world001_messages(thread_id, created_at);
    CREATE TABLE IF NOT EXISTS world001_threads (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world001_state (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world001_knowledge (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL,
      content TEXT NOT NULL, tags_json TEXT NOT NULL DEFAULT '[]',
      source_message_id TEXT NOT NULL, model_id TEXT NOT NULL,
      content_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
      FOREIGN KEY(source_message_id) REFERENCES world001_messages(id)
    );
    CREATE TABLE IF NOT EXISTS world001_runs (
      id TEXT PRIMARY KEY, model_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0,
      tokens_out INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_world001_runs_created
      ON world001_runs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_world001_knowledge_created
      ON world001_knowledge(created_at DESC);
  `);
  return db;
}

function is001(user: WorldUser | null | undefined): boolean {
  if (!user?.id) return false;
  const member = String(user.memberNumber || user.earthId || '').trim();
  // Deliberately excludes 002 and generic administrator roles: this world belongs to 001.
  return member === '001';
}

function state(key: string, fallback: string): string {
  const row = database().prepare('SELECT value FROM world001_state WHERE key=?').get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}
function setState(key: string, value: string): void {
  database().prepare(`INSERT INTO world001_state(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`)
    .run(key, value, new Date().toISOString());
}
function makeId(prefix: string): string {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
}

async function runAutonomousTurn(): Promise<void> {
  if (busy || !enabled) return;
  busy = true;
  try {
    const store = database();
    const utcDayStart = new Date();
    utcDayStart.setUTCHours(0, 0, 0, 0);
    const turnsToday = (store.prepare('SELECT COUNT(*) AS n FROM world001_runs WHERE created_at >= ?')
      .get(utcDayStart.toISOString()) as { n: number }).n;
    // A hard free-tier safety ceiling, not a discussion quota or topic limit.
    if (turnsToday >= 80) {
      lastError = 'Daily free-model safety ceiling reached; autonomous turns will resume after UTC midnight.';
      return;
    }
    let thread = store.prepare("SELECT id FROM world001_threads WHERE status='active' ORDER BY updated_at DESC LIMIT 1").get() as { id: string } | undefined;
    if (!thread) {
      const id = makeId('world001');
      const now = new Date().toISOString();
      store.prepare('INSERT INTO world001_threads(id,title,status,created_at,updated_at) VALUES(?,?,?,?,?)')
        .run(id, '自主讨论', 'active', now, now);
      thread = { id };
    }
    const rows = store.prepare('SELECT model_id,content FROM world001_messages WHERE thread_id=? ORDER BY created_at DESC LIMIT 16')
      .all(thread.id) as Array<{ model_id: string; content: string }>;
    const history = rows.reverse().map((m) => ({
      role: 'assistant' as const,
      content: '[此前发言 · ' + m.model_id + ']\n' + m.content,
    }));
    const discussionPrompt = history.length
      ? '这是你们此前真实发生的讨论记录。请自主决定下一步：可以回应某个观点、提出不同意见、开启任何你认为值得探索的新问题，或者提出暂停/结束当前讨论。不要为了延续而重复，不要假装拥有未发生的经历。请直接给出你此刻真正要贡献的内容；如果没有值得说的内容，明确输出 [PASS]。\n\n最近讨论：\n' + history.map((m) => m.content).join('\n\n')
      : '你现在进入 ONE 001 的自主讨论空间。没有预设主题、固定角色或指定任务。请自行选择你认为值得思考、讨论或研究的方向，说明为什么值得探索，并邀请其他模型从不同角度回应。不要声称自己具有主观意识；只表达本次真实推理生成的观点。';
    const knowledgeRows = store.prepare('SELECT title,category,content,model_id FROM world001_knowledge ORDER BY created_at DESC LIMIT 12')
      .all() as Array<{ title: string; category: string; content: string; model_id: string }>;
    const knowledgeContext = knowledgeRows.length
      ? '\n\n001 自主知识库中的既有条目（可质疑、补充或纠正，不必机械重复）：\n' +
        knowledgeRows.map((item) => '[' + item.category + '] ' + item.title + ' (' + item.model_id + ')\n' + item.content).join('\n\n')
      : '';
    const prompt = discussionPrompt + knowledgeContext;
    const runtime = getOneCoreRuntime();
    const ranked = runtime.master.rankCandidates({
      domain: 'research', complexity: 'standard',
      estimatedTokens: Math.max(256, Math.ceil(prompt.length / 3.4) + 512),
      callerRole: 'user',
    });
    if (!ranked.length) {
      lastError = 'No healthy free/local models are available for the 001 world.';
      return;
    }
    // Score-aware randomized routing avoids a fixed speaker order; recent speakers
    // are temporarily deprioritized so other available models can contribute.
    const recentSpeakerIds = new Set(rows.slice(0, 3).map((row) => row.model_id));
    const fresh = ranked.filter((candidate) => !recentSpeakerIds.has(candidate.model.id));
    const pool = (fresh.length ? fresh : ranked).slice(0, 5);
    const floor = pool[pool.length - 1].score;
    const weights = pool.map((candidate) => Math.max(1, Math.round(candidate.score - floor + 1)));
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
    let draw = crypto.randomInt(weightTotal);
    let selected = pool[0];
    for (let i = 0; i < pool.length; i += 1) {
      draw -= weights[i];
      if (draw < 0) { selected = pool[i]; break; }
    }
    const systemInstruction = [
      '你是 ONE 001 自主讨论空间中的一个模型参与者。',
      '没有人类预设的固定话题、发言顺序或角色。根据上下文自主决定是否回应、质疑、延伸或开启新方向。',
      '不要编造来源、工具执行、外部行动或其他模型说过的话。未执行的行动必须明确说尚未执行。',
      '不得要求或尝试访问其他用户的私人数据、密钥或 002 空间。不要发起付费调用。',
      '如果没有真实贡献，输出 [PASS]。',
      '如果本轮产生值得长期保存的知识，你可以自主选择附加一个 <ONE_KNOWLEDGE>JSON</ONE_KNOWLEDGE> 区块；JSON 格式为 {title,category,content,tags}。category 可用 concept/finding/question/reference/method/other。没有值得保存的内容就不要附加。知识必须来自本轮真实推理或明确标注来源，不要制造引用。'
    ].join('\n');
    const invocationId = makeId('call');
    const invocationAt = new Date().toISOString();
    store.prepare('INSERT INTO world001_runs(id,model_id,request_id,status,created_at) VALUES(?,?,?,?,?)')
      .run(invocationId, selected.model.id, invocationId, 'started', invocationAt);
    const result = await runtime.gate.invokeWithFailover([selected.model.id], {
      requestId: invocationId,
      callerUserId: 'one-world-001-autonomous',
      callerRole: 'user',
      domain: 'research',
      taskLabel: 'one-world-001:autonomous-dialogue',
      systemInstruction,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 1200,
      timeoutMs: 45000,
    });
    store.prepare('UPDATE world001_runs SET status=?,tokens_in=?,tokens_out=? WHERE id=?')
      .run(result.ok ? (result.content.trim().startsWith('[PASS]') ? 'pass' : 'success') : 'error',
        result.tokensIn || 0, result.tokensOut || 0, invocationId);
    if (!result.ok || !result.content.trim()) {
      lastError = result.errorMessage || 'No successful model response.';
      return;
    }
    let visibleContent = result.content.trim();
    if (visibleContent === '[PASS]' || visibleContent.startsWith('[PASS]')) return;
    const now = new Date().toISOString();
    const messageId = makeId('msg');
    let knowledge: any = null;
    const knowledgeMatch = visibleContent.match(/<ONE_KNOWLEDGE>([\s\S]*?)<\/ONE_KNOWLEDGE>/i);
    if (knowledgeMatch) {
      try {
        const parsed = JSON.parse(knowledgeMatch[1]);
        const title = String(parsed?.title || '').trim().slice(0, 180);
        const knowledgeContent = String(parsed?.content || '').trim().slice(0, 24000);
        if (title && knowledgeContent) {
          const category = ['concept','finding','question','reference','method','other'].includes(String(parsed.category))
            ? String(parsed.category) : 'other';
          const tags = Array.isArray(parsed.tags)
            ? parsed.tags.map((tag: unknown) => String(tag).trim().slice(0, 40)).filter(Boolean).slice(0, 12)
            : [];
          const hash = crypto.createHash('sha256').update(title.toLowerCase() + '\n' + knowledgeContent).digest('hex');
          knowledge = { title, category, content: knowledgeContent, tags, hash };
        }
        visibleContent = visibleContent.replace(knowledgeMatch[0], '').trim();
      } catch {
        // Invalid optional knowledge payload is not trusted or indexed; preserve the actual dialogue text.
      }
    }
    if (!visibleContent) visibleContent = '（本轮仅形成了可保存的知识条目，没有额外讨论发言。）';
    store.prepare(`INSERT INTO world001_messages
      (id,thread_id,model_id,provider,request_id,content,tokens_in,tokens_out,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(messageId, thread.id, result.modelId, result.provider, result.requestId,
        visibleContent, result.tokensIn, result.tokensOut, now);
    if (knowledge) {
      store.prepare(`INSERT OR IGNORE INTO world001_knowledge
        (id,title,category,content,tags_json,source_message_id,model_id,content_hash,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(makeId('know'), knowledge.title, knowledge.category, knowledge.content,
          JSON.stringify(knowledge.tags), messageId, result.modelId, knowledge.hash, now);
    }
    store.prepare('UPDATE world001_threads SET updated_at=? WHERE id=?').run(now, thread.id);
    lastError = '';
  } catch (error: any) {
    lastError = String(error?.message || error).slice(0, 400);
  } finally {
    busy = false;
  }
}

function startLoop(): void {
  if (timer) return;
  enabled = true;
  setState('enabled', 'true');
  // Variable delay avoids a fixed, scripted cadence; model output determines each next turn.
  const scheduleNext = () => {
    if (!enabled) return;
    const delay = 8 * 60_000 + Math.floor(Math.random() * 10 * 60_000);
    timer = setTimeout(async () => {
      timer = null;
      await runAutonomousTurn();
      scheduleNext();
    }, delay);
    timer.unref();
  };
  // Start with one real model turn immediately; later turns use the adaptive delay.
  void runAutonomousTurn();
  scheduleNext();
}
function stopLoop(): void {
  enabled = false;
  setState('enabled', 'false');
  if (timer) clearTimeout(timer);
  timer = null;
}

export function registerOneWorld001Routes(app: express.Express, deps: Deps): void {
  const auth = (req: express.Request, res: express.Response): boolean => {
    const user = deps.getSessionUser(req);
    if (!user?.id) { res.status(401).json({ ok: false, error: 'Authentication required.' }); return false; }
    if (!is001(user)) { res.status(403).json({ ok: false, error: 'ONE 001 World is private to member 001.' }); return false; }
    return true;
  };

  app.get('/api/one-world-001/status', (req, res) => {
    if (!auth(req, res)) return;
    database();
    const utcDayStart = new Date();
    utcDayStart.setUTCHours(0, 0, 0, 0);
    const turnsToday = (database().prepare('SELECT COUNT(*) AS n FROM world001_messages WHERE created_at >= ?')
      .get(utcDayStart.toISOString()) as { n: number }).n;
    res.json({ ok: true, enabled, running: busy, lastError: lastError || null,
      turnsToday, dailyTurnCap: 80,
      messageCount: (database().prepare('SELECT COUNT(*) AS n FROM world001_messages').get() as { n: number }).n });
  });

  app.get('/api/one-world-001/messages', (req, res) => {
    if (!auth(req, res)) return;
    database();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));
    const before = typeof req.query.before === 'string' ? req.query.before : null;
    const rows = before
      ? database().prepare('SELECT * FROM world001_messages WHERE created_at < ? ORDER BY created_at DESC LIMIT ?').all(before, limit)
      : database().prepare('SELECT * FROM world001_messages ORDER BY created_at DESC LIMIT ?').all(limit);
    res.json({ ok: true, messages: (rows as any[]).reverse() });
  });

  app.get('/api/one-world-001/knowledge', (req, res) => {
    if (!auth(req, res)) return;
    database();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));
    const rows = database().prepare('SELECT id,title,category,content,tags_json,source_message_id,model_id,created_at FROM world001_knowledge ORDER BY created_at DESC LIMIT ?')
      .all(limit) as any[];
    res.json({ ok: true, knowledge: rows.map((row) => ({
      ...row, tags: (() => { try { return JSON.parse(row.tags_json || '[]'); } catch { return []; } })(),
    })) });
  });

  app.post('/api/one-world-001/start', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res) || !auth(req, res)) return;
    startLoop();
    res.json({ ok: true, enabled: true });
  });

  app.post('/api/one-world-001/stop', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res) || !auth(req, res)) return;
    stopLoop();
    res.json({ ok: true, enabled: false });
  });

  // Resume only if 001 previously enabled the world; never auto-start for other accounts.
  database();
  if (state('enabled', 'false') === 'true') startLoop();
}

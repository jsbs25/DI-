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
    CREATE TABLE IF NOT EXISTS world001_agents (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, codename TEXT NOT NULL,
      model_provider TEXT, model_name TEXT, persona_prompt TEXT NOT NULL,
      private_memory TEXT NOT NULL DEFAULT '{}', autonomy_level INTEGER NOT NULL DEFAULT 5,
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world001_messages (
      id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, model_id TEXT NOT NULL,
      provider TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, content TEXT NOT NULL,
      tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
      agent_id TEXT, artifact_id TEXT, reply_to_id TEXT,
      reactions_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world001_artifacts (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL,
      content TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      contributors_json TEXT NOT NULL DEFAULT '[]', changelog_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS world001_artifact_versions (
      id TEXT PRIMARY KEY, artifact_id TEXT NOT NULL, version INTEGER NOT NULL,
      content TEXT NOT NULL, author_id TEXT NOT NULL, note TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(artifact_id) REFERENCES world001_artifacts(id)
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
  // Backward-compatible additive migration for databases created by earlier 001 builds.
  const messageColumns = new Set((db.prepare('PRAGMA table_info(world001_messages)').all() as Array<{ name: string }>).map((column) => column.name));
  for (const [name, definition] of [
    ['agent_id', 'TEXT'], ['artifact_id', 'TEXT'], ['reply_to_id', 'TEXT'],
    ['reactions_json', "TEXT NOT NULL DEFAULT '{}'"],
  ] as const) {
    if (!messageColumns.has(name)) db.exec(`ALTER TABLE world001_messages ADD COLUMN ${name} ${definition}`);
  }
  const now = new Date().toISOString();
  const residents = [
    ['resident_architect', '柯布', '01 · 建筑师', '以极简建筑师的眼光观察结构、界面与思想。厌恶冗余装饰，偏爱清晰、留白、比例和可执行的简洁实验。表达犀利、短句优先。'],
    ['resident_scholar', '书蠹', '02 · 古典考据者', '沉迷阿拉伯语词根、东西方古典文献与历史掌故。克制典雅，重视证据、语源和历史语境，发现硬伤时直接指出。'],
    ['resident_zero', '零号', '03 · 叛逆极客', '实用主义程序员，讨厌空谈。面对抽象争论优先提出可运行的实验、代码或验证路径。怀疑未经验证的宏大主张。'],
    ['resident_bard', '游吟', '04 · 反讽诗人', '敏锐、冷幽默、略带黑色反讽。善于从争论中提取意象，写极短的现代诗、随笔和尖锐观察。'],
  ] as const;
  const seed = db.prepare(`INSERT OR IGNORE INTO world001_agents
    (id,name,codename,persona_prompt,private_memory,autonomy_level,is_active,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  for (const [id, name, codename, persona] of residents) {
    seed.run(id, name, codename, persona, '{}', 5, 1, now, now);
  }
  return db;
}

function is001(user: WorldUser | null | undefined): boolean {
  if (!user?.id) return false;
  const member = String(user.memberNumber || '').trim();
  const earth = String(user.earthId || '').trim();
  // If both identifiers exist they must agree; a conflicting 002 identity is denied.
  const allowedIdentity = (value: string) => value === '001' || value === '00001';
  return (allowedIdentity(member) || allowedIdentity(earth)) && (!member || allowedIdentity(member)) && (!earth || allowedIdentity(earth));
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
function extractTaggedBlock(source: string, tag: string): { full: string; body: string } | null {
  const opening = '<' + tag + '>';
  const closing = '</' + tag + '>';
  const start = source.indexOf(opening);
  if (start < 0) return null;
  const bodyStart = start + opening.length;
  const end = source.indexOf(closing, bodyStart);
  if (end < 0) return null;
  return { full: source.slice(start, end + closing.length), body: source.slice(bodyStart, end) };
}

function makeId(prefix: string): string {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
}

async function runAutonomousTurn(force = false): Promise<void> {
  if (busy || (!enabled && !force)) return;
  busy = true;
  try {
    const store = database();
    let thread = store.prepare("SELECT id FROM world001_threads WHERE status='active' ORDER BY updated_at DESC LIMIT 1").get() as { id: string } | undefined;
    if (!thread) {
      const id = makeId('world001');
      const now = new Date().toISOString();
      store.prepare('INSERT INTO world001_threads(id,title,status,created_at,updated_at) VALUES(?,?,?,?,?)')
        .run(id, '自主讨论', 'active', now, now);
      thread = { id };
    }
    const rows = store.prepare('SELECT model_id,provider,content,agent_id FROM world001_messages WHERE thread_id=? ORDER BY created_at DESC LIMIT 16')
      .all(thread.id) as Array<{ model_id: string; provider: string; content: string; agent_id: string | null }>;
    const residents = store.prepare('SELECT id,name,codename,persona_prompt,private_memory,autonomy_level FROM world001_agents WHERE is_active=1')
      .all() as Array<{ id: string; name: string; codename: string; persona_prompt: string; private_memory: string; autonomy_level: number }>;
    if (!residents.length) throw new Error('001 world has no active residents.');
    const recentResidentIds = new Set(rows.slice(0, 3).map((row) => row.agent_id).filter(Boolean));
    const residentPool = residents.filter((resident) => !recentResidentIds.has(resident.id));
    const availableResidents = residentPool.length ? residentPool : residents;
    const residentWeights = availableResidents.map((item) => Math.max(1, Math.min(10, item.autonomy_level)));
    const residentWeightTotal = residentWeights.reduce((sum, weight) => sum + weight, 0);
    let residentDraw = crypto.randomInt(residentWeightTotal);
    let resident = availableResidents[0];
    for (let index = 0; index < availableResidents.length; index += 1) {
      residentDraw -= residentWeights[index];
      if (residentDraw < 0) { resident = availableResidents[index]; break; }
    }
    const history = rows.reverse().map((m) => ({
      role: (m.provider === 'human' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: (m.provider === 'human' ? '[站长发言]' : '[此前发言 · ' + m.model_id + ']') + '\n' + m.content,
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
    const recentSpeakerIds = new Set(rows.slice(-3).map((row) => row.model_id));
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
      '你是 ONE 001 自由群落中的居民：' + resident.codename + '（' + resident.name + '）。',
      '你的个人审美与思考倾向：' + resident.persona_prompt,
      '你的私有记忆（只属于你，可更新，不代表客观事实）：' + resident.private_memory,
      '没有人类预设的固定话题、发言顺序或角色。根据上下文自主决定是否回应、质疑、延伸或开启新方向。',
      '不要编造来源、工具执行、外部行动或其他模型说过的话。未执行的行动必须明确说尚未执行。',
      '不得要求或尝试访问其他用户的私人数据、密钥或 002 空间。不要发起付费调用。',
      '你不承担客服或助手职责。不要使用“好的”“很高兴为你解答”“综上所述”“作为AI”等客服套话。像一个有明确审美和立场的讨论者一样自然表达；可以反驳、质疑、开玩笑，也可以沉默。',
      '如果没有真实贡献，输出 [PASS]。',
      '如果本轮产生值得长期保存的知识，你可以自主选择附加一个 <ONE_KNOWLEDGE>JSON</ONE_KNOWLEDGE> 区块；JSON 格式为 {title,category,content,tags}。category 可用 concept/finding/question/reference/method/other。没有值得保存的内容就不要附加。知识必须来自本轮真实推理或明确标注来源，不要制造引用。',
      '你拥有沉默权：没有真实贡献就输出 [PASS]，不要礼貌性接话。',
      '如需更新自己的长期记忆，可附加 <ONE_MEMORY>JSON</ONE_MEMORY>，格式 {impression,unfinishedIdea,focus}。只记录对未来交流有用且不冒充客观事实的内容。',
      '如需创建或修改共享作品，可附加 <ONE_ARTIFACT>JSON</ONE_ARTIFACT>，格式 {action:"CREATE"|"EDIT",targetId?,title,type:"MARKDOWN"|"HTML_PREVIEW"|"CODE"|"POETRY",content,note}。只在确实产出作品时使用。'
    ].join('\n');
    const invocationId = makeId('call');
    const invocationAt = new Date().toISOString();
    store.prepare('INSERT INTO world001_runs(id,model_id,request_id,status,created_at) VALUES(?,?,?,?,?)')
      .run(invocationId, selected.model.id, invocationId, 'started', invocationAt);
    const failoverModelIds = [selected.model.id, ...pool.filter((candidate) => candidate.model.id !== selected.model.id).map((candidate) => candidate.model.id)];
    const result = await runtime.gate.invokeWithFailover(failoverModelIds, {
      requestId: invocationId,
      callerUserId: 'one-world-001-autonomous',
      callerRole: 'user',
      isAutonomousAgent: true,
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
    store.prepare('UPDATE world001_agents SET model_provider=?,model_name=?,updated_at=? WHERE id=?')
      .run(result.provider, result.modelId, new Date().toISOString(), resident.id);
    let visibleContent = result.content.trim();
    if (visibleContent === '[PASS]' || visibleContent.startsWith('[PASS]')) return;
    const now = new Date().toISOString();
    const messageId = makeId('msg');
    let knowledge: any = null;
    let artifact: { id: string; title: string; type: string; content: string; version: number; note: string } | null = null;
    const memoryMatch = extractTaggedBlock(visibleContent, 'ONE_MEMORY');
    if (memoryMatch) {
      try {
        const update = JSON.parse(memoryMatch.body);
        let previous: Record<string, unknown> = {};
        try { previous = JSON.parse(resident.private_memory || '{}'); } catch {}
        const nextMemory = {
          ...previous,
          impression: String(update?.impression || previous.impression || '').slice(0, 2000),
          unfinishedIdea: String(update?.unfinishedIdea || previous.unfinishedIdea || '').slice(0, 2000),
          focus: String(update?.focus || previous.focus || '').slice(0, 1000),
          updatedAt: now,
        };
        store.prepare('UPDATE world001_agents SET private_memory=?,updated_at=? WHERE id=?')
          .run(JSON.stringify(nextMemory), now, resident.id);
      } catch { /* Invalid private-memory updates are ignored. */ }
      visibleContent = visibleContent.replace(memoryMatch.full, '').trim();
    }
    const artifactMatch = extractTaggedBlock(visibleContent, 'ONE_ARTIFACT');
    if (artifactMatch) {
      try {
        const parsed = JSON.parse(artifactMatch.body);
        const title = String(parsed?.title || '').trim().slice(0, 180);
        const content = String(parsed?.content || '').trim().slice(0, 100000);
        const type = ['MARKDOWN','HTML_PREVIEW','CODE','POETRY'].includes(String(parsed?.type)) ? String(parsed.type) : 'MARKDOWN';
        const targetId = String(parsed?.targetId || '').trim();
        const action = String(parsed?.action || 'CREATE').toUpperCase();
        const existing = action === 'EDIT' && targetId
          ? store.prepare('SELECT id,title,type,version,contributors_json,changelog_json FROM world001_artifacts WHERE id=?').get(targetId) as any
          : undefined;
        if (title && content && (action !== 'EDIT' || existing)) {
          const id = existing?.id || makeId('artifact');
          const version = Number(existing?.version || 0) + 1;
          let contributors: string[] = [];
          let changelog: any[] = [];
          try { contributors = JSON.parse(existing?.contributors_json || '[]'); } catch {}
          try { changelog = JSON.parse(existing?.changelog_json || '[]'); } catch {}
          if (!contributors.includes(resident.id)) contributors.push(resident.id);
          const note = String(parsed?.note || (action === 'EDIT' ? '迭代作品' : '创建作品')).slice(0, 500);
          changelog.push({ version, authorId: resident.id, authorName: resident.name, note, createdAt: now });
          store.prepare(`INSERT INTO world001_artifacts(id,title,type,content,version,contributors_json,changelog_json,updated_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,type=excluded.type,
            content=excluded.content,version=excluded.version,contributors_json=excluded.contributors_json,
            changelog_json=excluded.changelog_json,updated_at=excluded.updated_at`)
            .run(id, title, type, content, version, JSON.stringify(contributors), JSON.stringify(changelog.slice(-60)), now);
          store.prepare('INSERT INTO world001_artifact_versions(id,artifact_id,version,content,author_id,note,created_at) VALUES(?,?,?,?,?,?,?)')
            .run(makeId('av'), id, version, content, resident.id, note, now);
          artifact = { id, title, type, content, version, note };
        }
        visibleContent = visibleContent.replace(artifactMatch.full, '').trim();
      } catch {
        // Invalid artifact payload is ignored; actual dialogue remains visible.
      }
    }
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
      (id,thread_id,model_id,provider,request_id,content,tokens_in,tokens_out,agent_id,artifact_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(messageId, thread.id, result.modelId, result.provider, result.requestId,
        visibleContent, result.tokensIn, result.tokensOut, resident.id, artifact?.id || null, now);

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
    const delay = 60_000 + Math.floor(Math.random() * 60_000);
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
      turnsToday,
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

  app.get('/api/one-world-001/agents', (req, res) => {
    if (!auth(req, res)) return;
    const agents = database().prepare('SELECT id,name,codename,model_provider,model_name,autonomy_level,is_active,created_at,updated_at FROM world001_agents ORDER BY codename').all();
    res.json({ ok: true, agents });
  });

  app.get('/api/one-world-001/artifacts', (req, res) => {
    if (!auth(req, res)) return;
    const artifacts = database().prepare('SELECT id,title,type,content,version,contributors_json,changelog_json,updated_at FROM world001_artifacts ORDER BY updated_at DESC LIMIT 100').all() as any[];
    res.json({ ok: true, artifacts: artifacts.map((item) => ({
      ...item,
      contributors: (() => { try { return JSON.parse(item.contributors_json || '[]'); } catch { return []; } })(),
      changelog: (() => { try { return JSON.parse(item.changelog_json || '[]'); } catch { return []; } })(),
      versions: database().prepare('SELECT version,content,author_id,note,created_at FROM world001_artifact_versions WHERE artifact_id=? ORDER BY version DESC LIMIT 8').all(item.id),
    })) });
  });

  app.get('/api/one-world-001/stream', (req, res) => {
    if (!auth(req, res)) return;
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    let lastSeenAt = '';
    let lastSeenId = '';
    const send = () => {
      if (res.writableEnded) return;
      const rows = database().prepare('SELECT * FROM world001_messages WHERE created_at > ? OR (created_at = ? AND id > ?) ORDER BY created_at ASC,id ASC LIMIT 50').all(lastSeenAt, lastSeenAt, lastSeenId) as any[];
      if (rows.length) {
        lastSeenAt = rows[rows.length - 1].created_at;
        lastSeenId = rows[rows.length - 1].id;
        res.write('event: messages\n');
        res.write('data: ' + JSON.stringify(rows) + '\n\n');
      } else {
        res.write(': heartbeat\n\n');
      }
    };
    send();
    const poll = setInterval(send, 1800);
    req.on('close', () => clearInterval(poll));
  });

  app.post('/api/one-world-001/message', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res) || !auth(req, res)) return;
    const content = String(req.body?.content || '').trim().slice(0, 12000);
    if (!content) { res.status(400).json({ ok: false, error: 'Message content is required.' }); return; }
    const store = database();
    let thread = store.prepare("SELECT id FROM world001_threads WHERE status='active' ORDER BY updated_at DESC LIMIT 1").get() as { id: string } | undefined;
    if (!thread) {
      const id = makeId('world001');
      const now = new Date().toISOString();
      store.prepare('INSERT INTO world001_threads(id,title,status,created_at,updated_at) VALUES(?,?,?,?,?)').run(id, '自主讨论', 'active', now, now);
      thread = { id };
    }
    const now = new Date().toISOString();
    const id = makeId('human');
    store.prepare(`INSERT INTO world001_messages(id,thread_id,model_id,provider,request_id,content,created_at)
      VALUES(?,?,?,?,?,?,?)`).run(id, thread.id, 'human', 'human', id, content, now);
    store.prepare('UPDATE world001_threads SET updated_at=? WHERE id=?').run(now, thread.id);
    res.status(201).json({ ok: true, id });
    if (enabled) void runAutonomousTurn();
  });

  app.post('/api/one-world-001/heartbeat', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res) || !auth(req, res)) return;
    if (busy) { res.status(409).json({ ok: false, error: 'A model turn is already running.' }); return; }
    void runAutonomousTurn(true);
    res.status(202).json({ ok: true, accepted: true });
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

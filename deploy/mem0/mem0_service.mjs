#!/usr/bin/env node
/**
 * ONE mem0 真向量语义记忆小服务 — 跑在 VPS，与真浏览器共存（2026-12-01 Boss 批准接入）。
 *
 * 职责：内嵌 mem0ai/oss Memory（Apache-2.0，本地 fastembed 嵌入
 * fast-bge-small-zh-v1.5/512 维、memory 向量库落 VPS 磁盘 dbPath 持久化、
 * infer:false），给网站提供
 * （注：mem0ai 3.3.1 的 huggingface embedder 是远程 TEI 端点不是本地嵌入，
 * 沙箱实测通过的是 fastembed 路线，见 ~/workspace/one-oss-eval/mem0ts test2/test3。）
 * /add /search /delete /embed。记忆提取仍在网站侧 memoryStore 现有链，本服务
 * 只做嵌入+存储+语义召回，不调任何 LLM（付费调用恒 0）。
 *
 * 内存与共存纪律（1GB VPS，与真浏览器暖机槽 + Piper TTS 共存）：
 * - 模型懒加载：进程启动只起 HTTP（RSS ~40MB），首个签名请求才初始化 Memory；
 * - 初始化前查 MemAvailable，低于 250MB 直接 503，网站侧自动回落词面召回，
 *   绝不挤真浏览器；
 * - 所有操作串行（1 核，排队不并行）；
 * - 空闲 300 秒自动退出进程，systemd Restart=always 拉起裸进程，把模型内存
 *   全部还给浏览器（下次请求重新懒加载，约数秒）；
 * - systemd 侧 MemoryMax 守卫 + Nice 10 + OOMScoreAdjust 偏向先杀本服务。
 *
 * 鉴权与 VPS agent / Piper / markitdown 服务同口径：HMAC-SHA256
 * （X-One-Timestamp + X-One-Signature，签名内容 `${timestamp}.${原始请求体}`），
 * 密钥只在 ONE_VPS_AGENT_SECRET 环境变量（/root/one-vps-agent.env）。
 * 身份隔离：所有接口强制带 userId 并按 user_id 过滤，绝不跨用户。
 *
 * 接口：
 * - GET  /health  无鉴权存活探针（ready/内存/计数，不含任何记忆内容）
 * - POST /add     {userId, text, ref, category} → {ok, id}（按 ref 先删后加，幂等）
 * - POST /search  {userId, query, topK} → {ok, results:[{id,memory,score,ref,category}]}
 * - POST /delete  {userId, ref} → {ok, deleted}
 * - POST /embed   {text} → {ok, embedding:[512 维]}
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

process.env.MEM0_TELEMETRY = 'false';

const SECRET = String(process.env.ONE_VPS_AGENT_SECRET || '').trim();
const PORT = Number(process.env.ONE_MEM0_PORT || 8794);
const DB_PATH = process.env.ONE_MEM0_DB_PATH || '/root/one-mem0/data/mem0.db';
const MODEL = 'fast-bge-small-zh-v1.5';
const DIMENSION = 512;
const MIN_AVAILABLE_MB_TO_LOAD = 250;
const IDLE_EXIT_SEC = 300;
const MAX_BODY = 64 * 1024;

const state = { ready: false, loading: false, requests: 0, errors: 0, lastError: '', lastUsedAt: Date.now() };
let memory = null;
let initPromise = null;
let queue = Promise.resolve();

function memAvailableMb() {
  try {
    const m = readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (m) return Math.round(Number(m[1]) / 1024);
  } catch {}
  return 9999;
}

function rssMb() {
  return Math.round(process.memoryUsage().rss / 1048576);
}

function checkSignature(headers, body) {
  if (!SECRET) return false;
  const ts = String(headers['x-one-timestamp'] || '');
  const sig = String(headers['x-one-signature'] || '');
  if (!ts || !sig) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 600) return false;
  const expect = createHmac('sha256', SECRET).update(`${ts}.`).update(body).digest('hex');
  const a = Buffer.from(expect);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function ensureMemory() {
  if (memory && state.ready) return memory;
  if (!initPromise) {
    if (memAvailableMb() < MIN_AVAILABLE_MB_TO_LOAD) {
      throw Object.assign(new Error('memory pressure'), { status: 503 });
    }
    state.loading = true;
    initPromise = (async () => {
      const { Memory } = await import('mem0ai/oss');
      const m = new Memory({
        embedder: { provider: 'fastembed', config: { model: MODEL } },
        vectorStore: {
          provider: 'memory',
          config: { collectionName: 'one_memories', dimension: DIMENSION, dbPath: DB_PATH },
        },
        // infer:false 时永不调用 LLM；dummy 配置仅为满足构造器（沙箱实测同款）
        llm: { provider: 'openai', config: { apiKey: 'dummy-not-used', model: 'gpt-4o-mini' } },
        disableHistory: true,
      });
      // 触发模型加载与向量库初始化（首跑含 ~90MB 模型下载，之后走磁盘缓存）
      await m.search('warmup', { filters: { user_id: '__warmup__' }, topK: 1 });
      memory = m;
      state.ready = true;
      state.loading = false;
      console.log('one-mem0 ready: model loaded, db at', DB_PATH);
      return m;
    })().catch((err) => {
      initPromise = null;
      state.loading = false;
      state.ready = false;
      throw err;
    });
  }
  return initPromise;
}

function runSerial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function cleanUserId(v) {
  return String(v || '').trim().slice(0, 96);
}

async function handleAdd(req) {
  const userId = cleanUserId(req.userId);
  const text = String(req.text || '').trim().slice(0, 2000);
  const ref = String(req.ref || '').slice(0, 96);
  const category = String(req.category || '').slice(0, 32);
  if (!userId || !text) throw Object.assign(new Error('userId/text invalid'), { status: 400 });
  const m = await ensureMemory();
  // 按 ref 幂等：先删该用户下同 ref 的旧向量，再写新（merged 改摘要不留旧向量）
  if (ref) {
    const existing = await m.getAll({ filters: { user_id: userId } });
    for (const item of existing.results || []) {
      if (item.metadata && item.metadata.ref === ref) await m.delete(item.id);
    }
  }
  const res = await m.add(text, { userId, infer: false, metadata: { ref, category } });
  return { ok: true, id: String(res.results?.[0]?.id || '') };
}

async function handleSearch(req) {
  const userId = cleanUserId(req.userId);
  const query = String(req.query || '').trim().slice(0, 1000);
  const topK = Math.max(1, Math.min(20, Number(req.topK) || 8));
  if (!userId || !query) throw Object.assign(new Error('userId/query invalid'), { status: 400 });
  const m = await ensureMemory();
  const res = await m.search(query, { filters: { user_id: userId }, topK });
  return {
    ok: true,
    results: (res.results || []).map((r) => ({
      id: String(r.id || ''),
      memory: String(r.memory || ''),
      score: Number(r.score) || 0,
      ref: String(r.metadata?.ref || ''),
      category: String(r.metadata?.category || ''),
    })),
  };
}

async function handleDelete(req) {
  const userId = cleanUserId(req.userId);
  const ref = String(req.ref || '').trim();
  if (!userId || !ref) throw Object.assign(new Error('userId/ref invalid'), { status: 400 });
  const m = await ensureMemory();
  const existing = await m.getAll({ filters: { user_id: userId } });
  let deleted = 0;
  for (const item of existing.results || []) {
    if (item.metadata && item.metadata.ref === ref) {
      await m.delete(item.id);
      deleted += 1;
    }
  }
  return { ok: true, deleted };
}

async function handleEmbed(req) {
  const text = String(req.text || '').trim().slice(0, 4000);
  if (!text) throw Object.assign(new Error('text invalid'), { status: 400 });
  const m = await ensureMemory();
  const embedder = m.embedder;
  if (!embedder || typeof embedder.embed !== 'function') {
    throw Object.assign(new Error('embedder unavailable'), { status: 501 });
  }
  const embedding = await embedder.embed(text);
  return { ok: true, embedding: Array.from(embedding, Number) };
}

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = String(req.url || '').split('?')[0];
  if (req.method === 'GET' && (url === '/health' || url === '/')) {
    return sendJson(res, 200, {
      ok: true,
      service: 'one-mem0',
      ready: state.ready,
      loading: state.loading,
      rssMb: rssMb(),
      memAvailableMb: memAvailableMb(),
      requests: state.requests,
      errors: state.errors,
      lastError: state.lastError.slice(0, 200),
    });
  }
  if (req.method !== 'POST' || !['/add', '/search', '/delete', '/embed'].includes(url)) {
    return sendJson(res, 404, { ok: false, error: 'not found' });
  }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) req.destroy();
    else chunks.push(c);
  });
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (!checkSignature(req.headers, body)) return sendJson(res, 401, { ok: false, error: 'bad signature' });
    let payload;
    try {
      payload = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      return sendJson(res, 400, { ok: false, error: 'bad json' });
    }
    state.lastUsedAt = Date.now();
    state.requests += 1;
    runSerial(async () => {
      if (url === '/add') return handleAdd(payload);
      if (url === '/search') return handleSearch(payload);
      if (url === '/delete') return handleDelete(payload);
      return handleEmbed(payload);
    }).then(
      (out) => sendJson(res, 200, out),
      (err) => {
        state.errors += 1;
        state.lastError = `${err?.name || 'Error'}: ${err?.message || err}`;
        sendJson(res, Number(err?.status) || 500, { ok: false, error: String(err?.message || 'failed').slice(0, 200) });
      },
    );
  });
});

// 空闲卸载：模型驻留超过 IDLE_EXIT_SEC 无请求 → 退出，systemd 拉起裸进程还内存
setInterval(() => {
  if (state.ready && Date.now() - state.lastUsedAt > IDLE_EXIT_SEC * 1000) {
    console.log('one-mem0 idle unload: exiting to return memory');
    process.exit(0);
  }
}, 30000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`one-mem0 listening on ${PORT} (model lazy-loads on first signed request)`);
});

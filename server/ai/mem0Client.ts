/**
 * mem0 真向量语义记忆客户端 — 2026-12-01 Boss 批准接入（沙箱实测通过，
 * ~/workspace/one-oss-eval/mem0ts：Memory + fastembed 本地嵌入
 * （fast-bge-small-zh-v1.5，512 维；mem0ai 3.3.1 的 huggingface embedder 是
 * 远程 TEI 端点非本地嵌入，沙箱实测通过的是 fastembed 路线 test2/test3）
 * + memory 向量库 dbPath 持久化 + infer:false）。
 *
 * 架构：VPS（与真浏览器同机）常驻小服务 one-mem0（:8794，服务文件在
 * deploy/mem0/），内嵌 mem0ai/oss Memory（Apache-2.0）。本站不引 onnxruntime
 * 原生依赖，只做签名调用；任何失败/超时/服务不可达都返回 null/false，
 * 调用方回落现有词面召回，绝不冒充向量结果。
 *
 * 分工（诚实边界）：记忆提取仍走 memoryStore 现有链；mem0 只做嵌入+存储+
 * 语义召回（infer:false，不另调 LLM，付费调用恒 0）。身份隔离沿用现有
 * userId（resolveSemanticMemoryOwnerId/会话 uid），按 userId 分桶，绝不跨用户；
 * 'guest' 共享桶不写不读（与 memoryStore 语义开关下的 guest 隔离同口径）。
 *
 * 鉴权与 VPS agent / Piper 服务同口径：HMAC-SHA256（X-One-Timestamp +
 * X-One-Signature，签名内容 `${timestamp}.${原始请求体}`），密钥复用
 * remoteContainerConfig。开关 ONE_AI_MEM0 默认开，env=0 回落纯词面。
 */
import { remoteContainerConfig, signVpsRequest } from '../agentWorkspace/remoteContainerRunner.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

export interface Mem0SearchHit {
  /** mem0 内部 id */
  id: string;
  /** 记忆文本（本站 summary） */
  memory: string;
  /** 向量相似度分（0..1 量级，mem0 原始分） */
  score: number;
  /** 本站 ai_memories.id（写入时经 metadata.ref 带入；无则空串） */
  ref: string;
  category: string;
}

export function isMem0Enabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_MEM0');
}

/** 由 VPS agent 地址推导 mem0 服务地址（同主机 :8794）；env 可整体覆盖。 */
export function mem0ServiceUrl(): string {
  const override = String(process.env.ONE_MEM0_URL || '').trim().replace(/\/+$/, '');
  if (override) return override;
  const cfg = remoteContainerConfig();
  if (!cfg.url) return '';
  try {
    const u = new URL(cfg.url);
    u.port = '8794';
    u.pathname = '';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

async function mem0Post(pathName: string, payload: unknown, timeoutMs: number): Promise<any | null> {
  if (!isMem0Enabled()) return null;
  const base = mem0ServiceUrl();
  const secret = remoteContainerConfig().secret;
  if (!base || !secret) return null;
  const body = JSON.stringify(payload ?? {});
  const { timestamp, signature } = signVpsRequest(secret, body);
  try {
    const res = await fetch(`${base}${pathName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    return data && data.ok === true ? data : null;
  } catch {
    return null;
  }
}

function cleanUserId(userId: string): string {
  return String(userId || '').trim().slice(0, 96);
}

/**
 * 异步同步一条记忆到 mem0（fire-and-forget 用：调用方不 await 也不阻塞回复）。
 * ref = 本站 ai_memories.id，供召回合并与删除时对齐。guest 桶拒绝同步。
 */
export async function mem0Add(opts: {
  userId: string;
  text: string;
  ref: string;
  category?: string;
}): Promise<boolean> {
  const userId = cleanUserId(opts.userId);
  const text = String(opts.text || '').trim().slice(0, 2000);
  if (!userId || userId === 'guest' || !text) return false;
  // 冷载模型可能数秒，add 是异步车道，给足 30s；失败静默（下次 upsert 再同步）
  const data = await mem0Post(
    '/add',
    { userId, text, ref: String(opts.ref || '').slice(0, 96), category: String(opts.category || '').slice(0, 32) },
    30000,
  );
  return Boolean(data);
}

/** 语义搜索（按 userId 隔离）。失败/超时返回 null，调用方回落词面分。 */
export async function mem0Search(opts: {
  userId: string;
  query: string;
  topK?: number;
  timeoutMs?: number;
}): Promise<Mem0SearchHit[] | null> {
  const userId = cleanUserId(opts.userId);
  const query = String(opts.query || '').trim().slice(0, 1000);
  if (!userId || userId === 'guest' || !query) return null;
  const data = await mem0Post(
    '/search',
    { userId, query, topK: Math.max(1, Math.min(20, opts.topK ?? 8)) },
    Math.max(500, Math.min(30000, opts.timeoutMs ?? 2500)),
  );
  if (!data || !Array.isArray(data.results)) return null;
  return data.results
    .map((r: any) => ({
      id: String(r?.id || ''),
      memory: String(r?.memory || ''),
      score: Number(r?.score) || 0,
      ref: String(r?.ref || ''),
      category: String(r?.category || ''),
    }))
    .filter((r: Mem0SearchHit) => r.memory.trim().length > 0);
}

/** 按本站 ref 删除 mem0 里的对应记忆（supersede/delete 同步用，fire-and-forget）。 */
export async function mem0DeleteByRef(opts: { userId: string; ref: string }): Promise<boolean> {
  const userId = cleanUserId(opts.userId);
  const ref = String(opts.ref || '').trim();
  if (!userId || userId === 'guest' || !ref) return false;
  const data = await mem0Post('/delete', { userId, ref }, 15000);
  return Boolean(data);
}

/** 真向量嵌入（semanticMemory EmbeddingProvider 的 mem0 实现用）。失败返回 null。 */
export async function mem0Embed(text: string): Promise<number[] | null> {
  const clean = String(text || '').trim().slice(0, 4000);
  if (!clean) return null;
  const data = await mem0Post('/embed', { text: clean }, 15000);
  const vec = data?.embedding;
  if (!Array.isArray(vec) || vec.length === 0) return null;
  const nums = vec.map(Number).filter(Number.isFinite);
  return nums.length === vec.length ? nums : null;
}

/**
 * One Workspace · 远程容器客户端（网站服务端 ↔ VPS 容器对接，Boss 2026-11-29 02:09 授权）
 *
 * 背景：网站服务端在 Enzonic（无 Docker），容器镜像与真浏览器在犹他 VPS 上。
 * VPS 侧跑一个小型 HTTP Agent（deploy/agent-workspace/vps-agent.mjs），
 * 本模块是网站侧客户端：
 * - 配置：Boss 后台「VPS 容器服务」表单优先（server.ts 启动/保存时经
 *   setRemoteContainerConfigOverride 注入），表单为空时用环境变量
 *   ONE_AGENT_VPS_AGENT_URL / ONE_AGENT_VPS_AGENT_SECRET。密钥只存服务端
 *   数据文件，接口打码，绝不下发前端、绝不进仓库。
 * - 鉴权：HMAC-SHA256 签名（X-One-Timestamp + X-One-Signature），密钥本身
 *   不经过网络。
 * - 健康探测：30 秒缓存；VPS 未连通/密钥不对/Docker 未就绪时诚实报不可用，
 *   commandRunner 回退进程围栏，不假装容器隔离。
 * - 远程执行：POST /exec → VPS 上一次性加固容器（与本地 containerRunner
 *   同等加固参数）；真浏览器：POST /browser/screenshot|snapshot（镜像内
 *   Playwright + Chromium），供 agentBrowser/headless.ts 在本机无 Chromium
 *   时对接。
 */

import { createHmac } from 'node:crypto';
import type { ContainerRunOutcome } from './containerRunner.ts';

export interface RemoteContainerConfig {
  url: string;
  secret: string;
  configured: boolean;
}

export interface RemoteBackendStatus {
  available: boolean;
  configured: boolean;
  reason: string;
  docker?: boolean;
  image?: boolean;
  /** VPS agent 版本号（/health 带回；旧版 agent 没有此字段时为 undefined） */
  agentVersion?: string;
  /** 最近一次真浏览器操作结果（VPS agent /health 带回或网站侧缓存；健康探测只查 Docker+镜像，
   *  Chromium 能不能真启动要看这个——2026-11-29 假 IP 事件后补） */
  lastBrowserAct?: { ok: boolean; at: string; error?: string } | null;
  /** 最近一次真浏览器实际使用的 Chromium 变体（VPS agent v6+ /health 带回；旧版无此字段） */
  browserVariant?: string;
  /** 暖 Chromium 最近一次 CDP 探活是否活着（VPS agent v7+ /health 带回；旧版无此字段） */
  browserAlive?: boolean;
  /** 最近一次 CDP 探活时间 ISO（VPS agent v7+；从未探活为 null） */
  lastPingAt?: string | null;
  /** 暖机状态（VPS agent v7+）：state warming 时 note 为「浏览器热身中」，不假装可用 */
  warmBrowser?: { active: boolean; state?: string; note?: string; idleMs?: number; opCount?: number; ageMs?: number } | null;
  /** 暖机容器 cgroup 内存真值（VPS agent v7+；读不到 available:false，不编数字） */
  memory?: { available: boolean; currentBytes?: number; peakBytes?: number; oomKill?: number; maxEvents?: number; at?: string } | null;
}

let configOverride: { url: string; secret: string } | null = null;

/** Boss 后台表单注入（server.ts 启动与保存表单时调用，与 LiveKit 同套路） */
export function setRemoteContainerConfigOverride(cfg: { url?: string; secret?: string } | null): void {
  if (!cfg) {
    configOverride = null;
    return;
  }
  configOverride = {
    url: String(cfg.url || '').trim(),
    secret: String(cfg.secret || '').trim(),
  };
  // 配置变更后旧健康缓存作废，下一次探测重新判定
  cachedStatus = null;
  cachedAt = 0;
}

/** 当前生效配置：表单（override 非空字段）优先，环境变量兜底 */
export function remoteContainerConfig(): RemoteContainerConfig {
  const url = (configOverride?.url || process.env.ONE_AGENT_VPS_AGENT_URL || '').trim().replace(/\/+$/, '');
  const secret = (configOverride?.secret || process.env.ONE_AGENT_VPS_AGENT_SECRET || '').trim();
  return { url, secret, configured: Boolean(url && secret) };
}

/** HMAC 签名（导出供测试）：签名内容 `${timestamp}.${原始请求体}` */
export function signVpsRequest(secret: string, body: string, tsSeconds?: number): { timestamp: string; signature: string } {
  const timestamp = String(tsSeconds ?? Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return { timestamp, signature };
}

async function vpsFetch(
  pathName: string,
  init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
  timeoutMs: number,
): Promise<{ status: number; json: any }> {
  const cfg = remoteContainerConfig();
  const bodyText = init.method === 'POST' ? JSON.stringify(init.body ?? {}) : '';
  const { timestamp, signature } = signVpsRequest(cfg.secret, bodyText);
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (init.signal) {
    if (init.signal.aborted) controller.abort();
    else init.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`${cfg.url}${pathName}`, {
      method: init.method,
      headers: {
        'Content-Type': 'application/json',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
      },
      body: init.method === 'POST' ? bodyText : undefined,
      signal: controller.signal,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`目标网页或 VPS 响应超时（>${Math.round(timeoutMs / 1000)} 秒）`) as Error & { errorKind?: string };
      timeoutErr.errorKind = 'timeout';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (init.signal) init.signal.removeEventListener('abort', onParentAbort);
  }
}

/* ---------------- 健康探测（30 秒缓存 + 同步缓存读） ---------------- */

let cachedStatus: RemoteBackendStatus | null = null;
let cachedAt = 0;
const STATUS_TTL_MS = 30_000;
let probeInFlight: Promise<RemoteBackendStatus> | null = null;

/** 网站侧缓存的最近一次真浏览器操作结果（act/截图/快照任一都算 Chromium 实跑证据） */
let lastBrowserOutcome: { ok: boolean; at: string; error?: string } | null = null;

function recordBrowserOutcome(ok: boolean, error?: string): void {
  lastBrowserOutcome = { ok, at: new Date().toISOString(), ...(error ? { error: error.slice(0, 300) } : {}) };
}

/** 最近一次真浏览器操作结果（供健康状态/诊断读取；从未操作过返回 null） */
export function lastRemoteBrowserOutcome(): { ok: boolean; at: string; error?: string } | null {
  return lastBrowserOutcome;
}

async function probeRemote(): Promise<RemoteBackendStatus> {
  const cfg = remoteContainerConfig();
  if (!cfg.configured) {
    return { available: false, configured: false, reason: 'VPS 容器服务未配置（Boss 后台「VPS 容器服务」表单未填地址/密钥）。' };
  }
  try {
    const { status, json } = await vpsFetch('/health', { method: 'GET' }, 4_000);
    if (status === 401) {
      return { available: false, configured: true, reason: 'VPS 密钥不对（签名校验失败），请核对 Boss 后台表单与 VPS 上的密钥。' };
    }
    if (status !== 200 || !json?.ok) {
      return { available: false, configured: true, reason: `VPS 未连通（健康检查返回 ${status}）。` };
    }
    const docker = Boolean(json.docker);
    const image = Boolean(json.image);
    const agentVersion = typeof json.agentVersion === 'string' && json.agentVersion ? json.agentVersion : undefined;
    // VPS agent 新版 /health 带最近一次真浏览器结果；旧版没有就用网站侧缓存兜底
    const agentLastAct =
      json.lastBrowserAct && typeof json.lastBrowserAct === 'object'
        ? {
            ok: Boolean(json.lastBrowserAct.ok),
            at: String(json.lastBrowserAct.at || ''),
            error: typeof json.lastBrowserAct.error === 'string' ? json.lastBrowserAct.error : undefined,
          }
        : null;
    const lastBrowserAct = agentLastAct || lastBrowserOutcome;
    const browserVariant =
      typeof json.browserVariant === 'string' && json.browserVariant ? json.browserVariant : undefined;
    // P2 增量字段（agent v7+；旧版无此字段时保持 undefined/null，不改既有契约）
    const browserAlive = typeof json.browserAlive === 'boolean' ? json.browserAlive : undefined;
    const lastPingAt = typeof json.lastPingAt === 'string' && json.lastPingAt ? json.lastPingAt : null;
    const warmBrowser =
      json.warmBrowser && typeof json.warmBrowser === 'object'
        ? {
            active: Boolean(json.warmBrowser.active),
            state: typeof json.warmBrowser.state === 'string' ? json.warmBrowser.state : undefined,
            note: typeof json.warmBrowser.note === 'string' ? json.warmBrowser.note : undefined,
            idleMs: typeof json.warmBrowser.idleMs === 'number' ? json.warmBrowser.idleMs : undefined,
            opCount: typeof json.warmBrowser.opCount === 'number' ? json.warmBrowser.opCount : undefined,
            ageMs: typeof json.warmBrowser.ageMs === 'number' ? json.warmBrowser.ageMs : undefined,
          }
        : null;
    const memory =
      json.memory && typeof json.memory === 'object'
        ? {
            available: Boolean(json.memory.available),
            currentBytes: typeof json.memory.currentBytes === 'number' ? json.memory.currentBytes : undefined,
            peakBytes: typeof json.memory.peakBytes === 'number' ? json.memory.peakBytes : undefined,
            oomKill: typeof json.memory.oomKill === 'number' ? json.memory.oomKill : undefined,
            maxEvents: typeof json.memory.maxEvents === 'number' ? json.memory.maxEvents : undefined,
            at: typeof json.memory.at === 'string' ? json.memory.at : undefined,
          }
        : null;
    if (!docker || !image) {
      return { available: false, configured: true, docker, image, agentVersion, lastBrowserAct, browserVariant, browserAlive, lastPingAt, warmBrowser, memory, reason: 'VPS 已连通但 Docker 或工作空间镜像未就绪，容器不可用。' };
    }
    const recentActFailed =
      lastBrowserAct && !lastBrowserAct.ok && Date.now() - Date.parse(lastBrowserAct.at || '') < 10 * 60_000;
    const warmingNote = warmBrowser?.state === 'warming' ? '（浏览器热身中）' : '';
    return {
      available: true,
      configured: true,
      docker,
      image,
      agentVersion,
      lastBrowserAct,
      browserVariant,
      browserAlive,
      lastPingAt,
      warmBrowser,
      memory,
      reason: recentActFailed
        ? `VPS 容器服务可用，但真浏览器最近一次操作失败（${lastBrowserAct?.error || '原因未知'}），Chromium 可能起不来。`
        : `VPS 容器服务可用${agentVersion ? `（agent v${agentVersion}）` : '（agent 版本未知，可能是旧版）'}${warmingNote}。`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { available: false, configured: true, reason: `VPS 未连通（连接失败：${msg.slice(0, 120)}）。` };
  }
}

/** 探测远程容器后端（30 秒缓存；force 绕过缓存） */
export async function detectRemoteContainerBackend(force = false): Promise<RemoteBackendStatus> {
  const now = Date.now();
  if (!force && cachedStatus && now - cachedAt < STATUS_TTL_MS) return cachedStatus;
  if (!probeInFlight) {
    probeInFlight = probeRemote()
      .then((status) => {
        cachedStatus = status;
        cachedAt = Date.now();
        return status;
      })
      .finally(() => {
        probeInFlight = null;
      });
  }
  return probeInFlight;
}

/**
 * 同步读最近一次健康状态（供 containerRunner.workspaceBackend / headless
 * 的同步判定用）。缓存过期时后台触发刷新，先返回旧值；从未探测过返回 null。
 */
export function remoteContainerStatusCached(): RemoteBackendStatus | null {
  if (!cachedStatus || Date.now() - cachedAt >= STATUS_TTL_MS) {
    void detectRemoteContainerBackend().catch(() => undefined);
  }
  return cachedStatus;
}

/* ---------------- 远程命令执行 ---------------- */

/**
 * 在 VPS 的一次性加固容器里执行命令。调用方（commandRunner）已做白名单与
 * 围栏校验；本层只负责签名请求与结果映射。传输/HTTP 失败时抛错，由调用方
 * 诚实回退进程围栏。
 */
export async function runRemoteContainerCommand(
  userId: string,
  argv: string[],
  timeoutMs: number,
): Promise<ContainerRunOutcome> {
  const cfg = remoteContainerConfig();
  if (!cfg.configured) {
    throw new Error('VPS 容器服务未配置。');
  }
  let status: number;
  let json: any;
  try {
    ({ status, json } = await vpsFetch('/exec', { method: 'POST', body: { userId, argv, timeoutMs } }, timeoutMs + 20_000));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`VPS 未连通（连接失败：${msg.slice(0, 120)}）。`);
  }
  if (status === 401) throw new Error('VPS 密钥不对（签名校验失败）。');
  if (status !== 200 || !json?.ok) {
    throw new Error(typeof json?.error === 'string' && json.error ? json.error : `VPS 容器执行失败（HTTP ${status}）。`);
  }
  return {
    exitCode: json.exitCode === null || json.exitCode === undefined ? null : Number(json.exitCode),
    signal: json.signal ? String(json.signal) : null,
    stdout: String(json.stdout || ''),
    stderr: String(json.stderr || ''),
    truncated: Boolean(json.truncated),
    timedOut: Boolean(json.timedOut),
    stdoutBytes: Number(json.stdoutBytes || 0),
    stderrBytes: Number(json.stderrBytes || 0),
  };
}

/* ---------------- 真浏览器预热（agent v7.5 /warm） ---------------- */

const warmThrottleAt = new Map<string, number>();
const WARM_THROTTLE_MS = 60_000;

/**
 * 预热 VPS 真浏览器（fire-and-forget）：AI 任务开始时调用，把冷启动
 * （建容器+拉 Chromium，约 4 秒）藏进模型决策轮次里，工具真正执行时
 * 已是暖机。每用户 60 秒节流；未配置/失败一律静默，绝不阻塞主链路。
 * 旧版 agent 没有 /warm 接口时返回 404，同样静默忽略。
 */
export function warmRemoteBrowser(userId: string): void {
  const uid = String(userId || '').trim();
  if (!uid) return;
  const cfg = remoteContainerConfig();
  if (!cfg.configured) return;
  const now = Date.now();
  if (now - (warmThrottleAt.get(uid) || 0) < WARM_THROTTLE_MS) return;
  warmThrottleAt.set(uid, now);
  void vpsFetch('/warm', { method: 'POST', body: { userId: uid } }, 3_000).catch(() => undefined);
}

/* ---------------- 远程真浏览器（供 headless.ts 对接） ---------------- */

export type RemoteBrowserResult =
  | { ok: true; imageBase64?: string; html?: string; title?: string; finalUrl?: string; browserVariant?: string; blockMode?: string }
  | { ok: false; reason: string };

async function remoteBrowserCall(pathName: string, url: string, timeoutMs: number): Promise<RemoteBrowserResult> {
  const cfg = remoteContainerConfig();
  if (!cfg.configured) return { ok: false, reason: 'VPS 容器服务未配置，真浏览器不可用。' };
  try {
    const { status, json } = await vpsFetch(pathName, { method: 'POST', body: { url, timeoutMs } }, timeoutMs + 20_000);
    if (status === 401) return { ok: false, reason: 'VPS 密钥不对（签名校验失败），真浏览器不可用。' };
    if (status !== 200 || !json?.ok) {
      const reason = typeof json?.error === 'string' && json.error ? json.error : `VPS 真浏览器失败（HTTP ${status}）。`;
      recordBrowserOutcome(false, reason);
      return { ok: false, reason };
    }
    recordBrowserOutcome(true);
    return {
      ok: true,
      imageBase64: typeof json.imageBase64 === 'string' ? json.imageBase64 : undefined,
      html: typeof json.html === 'string' ? json.html : undefined,
      title: typeof json.title === 'string' ? json.title : undefined,
      finalUrl: typeof json.finalUrl === 'string' ? json.finalUrl : undefined,
      browserVariant: typeof json.browserVariant === 'string' ? json.browserVariant : undefined,
      blockMode: typeof json.blockMode === 'string' ? json.blockMode : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const reason = `VPS 未连通（连接失败：${msg.slice(0, 120)}），真浏览器不可用。`;
    recordBrowserOutcome(false, reason);
    return { ok: false, reason };
  }
}

/** 远程真浏览器截图（PNG base64） */
export async function remoteBrowserScreenshot(url: string, timeoutMs = 30_000): Promise<RemoteBrowserResult> {
  return remoteBrowserCall('/browser/screenshot', url, timeoutMs);
}

/** 远程真渲染：返回执行过 JS 的页面 HTML（网站侧再提取快照） */
export async function remoteBrowserRenderHtml(url: string, timeoutMs = 30_000): Promise<RemoteBrowserResult> {
  return remoteBrowserCall('/browser/snapshot', url, timeoutMs);
}

/* ---------------- 远程网络诊断 + 真浏览器自主操作（六条验收标准补齐） ---------------- */

export type RemoteNetDiagResult =
  | { ok: true; diag: Record<string, unknown> }
  | { ok: false; reason: string };

/** 容器内网络诊断：DNS 解析/TLS 证书与握手/TCP 连通/HTTP/出口 IP（固定脚本） */
export async function remoteNetDiag(host: string, url?: string, timeoutMs = 45_000): Promise<RemoteNetDiagResult> {
  const cfg = remoteContainerConfig();
  if (!cfg.configured) return { ok: false, reason: 'VPS 容器服务未配置，网络诊断不可用。' };
  try {
    const { status, json } = await vpsFetch('/netdiag', { method: 'POST', body: { host, url: url || '', timeoutMs } }, timeoutMs + 20_000);
    if (status === 401) return { ok: false, reason: 'VPS 密钥不对（签名校验失败），网络诊断不可用。' };
    if (status !== 200 || !json?.ok) {
      return { ok: false, reason: typeof json?.error === 'string' && json.error ? json.error : `VPS 网络诊断失败（HTTP ${status}）。` };
    }
    return { ok: true, diag: (json.diag && typeof json.diag === 'object' ? json.diag : {}) as Record<string, unknown> };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `VPS 未连通（连接失败：${msg.slice(0, 120)}），网络诊断不可用。` };
  }
}

export interface RemoteBrowserAction {
  type: 'click' | 'fill' | 'type' | 'press' | 'waitFor' | 'waitMs' | 'extractText' | 'screenshot' | 'download'
    | 'clickAt' | 'scroll' | 'typeText' | 'back' | 'forward' | 'reload';
  selector?: string;
  value?: string;
  text?: string;
  key?: string;
  ms?: number;
  x?: number;
  y?: number;
  dy?: number;
}

export interface RemoteBrowserActOptions {
  /** 通用浏览器会话：保留当前页不回 about:blank（agent v7.7+） */
  keepPage?: boolean;
  /** 不重新 goto，直接在当前页上执行动作（keepPage 会话续操作） */
  noGoto?: boolean;
  viewport?: { width: number; height: number };
  screenshotType?: 'jpeg' | 'png';
}

export type RemoteBrowserActResult =
  | {
      ok: true;
      title?: string;
      finalUrl?: string;
      results: Array<Record<string, unknown>>;
      imageBase64?: string;
      screenshotNote?: string;
      /** 实际使用的 Chromium 变体（headless-shell / chromium，VPS agent v6+ 带回，如实报告） */
      browserVariant?: string;
      /** 实际使用的资源屏蔽分级（text / visual，VPS agent v7+ 带回，如实区分） */
      blockMode?: string;
    }
  | { ok: false; reason: string };

/**
 * 远程真浏览器自主操作：点击/填写/按键/提取文本/下载/截图。
 * 每用户独立持久 profile（存在该用户自己的工作区卷里），互不可见。
 * 下载文件落在该用户卷的 downloads/ 目录，后续容器命令可读。
 */
export async function remoteBrowserAct(
  userId: string,
  url: string,
  actions: RemoteBrowserAction[],
  timeoutMs = 35_000,
  signal?: AbortSignal,
  options?: RemoteBrowserActOptions,
): Promise<RemoteBrowserActResult> {
  const cfg = remoteContainerConfig();
  if (!cfg.configured) return { ok: false, reason: 'VPS 容器服务未配置，真浏览器操作不可用。' };
  const clampedTimeout = Math.min(Math.max(Math.floor(Number(timeoutMs) || 35_000), 10_000), 90_000);
  try {
    const { status, json } = await vpsFetch(
      '/browser/act',
      { method: 'POST', body: { userId, url, actions, timeoutMs: clampedTimeout, keepPage: options?.keepPage === true, noGoto: options?.noGoto === true, viewport: options?.viewport, screenshotType: options?.screenshotType }, signal },
      clampedTimeout + 12_000,
    );
    if (status === 401) return { ok: false, reason: 'VPS 密钥不对（签名校验失败），真浏览器操作不可用。' };
    if (status !== 200 || !json?.ok) {
      const baseReason = typeof json?.error === 'string' && json.error ? json.error : `VPS 真浏览器操作失败（HTTP ${status}）。`;
      const reason =
        json?.errorKind === 'timeout'
          ? `真浏览器打开网页超时（冷启动或页面太慢）：${baseReason}`
          : baseReason;
      recordBrowserOutcome(false, reason);
      return { ok: false, reason };
    }
    recordBrowserOutcome(true);
    return {
      ok: true,
      title: typeof json.title === 'string' ? json.title : undefined,
      finalUrl: typeof json.finalUrl === 'string' ? json.finalUrl : undefined,
      results: Array.isArray(json.results) ? json.results : [],
      imageBase64: typeof json.imageBase64 === 'string' ? json.imageBase64 : undefined,
      screenshotNote: typeof json.screenshotNote === 'string' ? json.screenshotNote : undefined,
      browserVariant: typeof json.browserVariant === 'string' ? json.browserVariant : undefined,
      blockMode: typeof json.blockMode === 'string' ? json.blockMode : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isTimeout = (err as { errorKind?: string } | null)?.errorKind === 'timeout' || /超时/.test(msg);
    const reason = isTimeout
      ? `真浏览器打开网页超时（${msg}），多半是冷启动慢，请稍后重试或换个网页。`
      : `VPS 未连通（连接失败：${msg.slice(0, 120)}），真浏览器操作不可用。`;
    recordBrowserOutcome(false, reason);
    return { ok: false, reason };
  }
}

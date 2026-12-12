/**
 * ONE LIVE INTELLIGENCE — 冷启动预热 + 空闲保活（2026-12-12）
 *
 * 问题：Router 首次调用实测 28–80 秒（含多次 failover），冷启动首翻约
 * 17.5 秒（15 秒超时中止 + 兜底 2.5 秒），只影响服务器刚启动后第一句，
 * 但每次部署重启后用户第一句都会撞上。
 *
 * 本模块：
 * - 启动预热：server 启动后后台暖两条免费路——免费 Google 翻译端点
 *   （无钥匙、不限额的公开端点，建 TLS 连接）与 One AI Router 免费池
 *   （guest 层级，付费端点被层级硬过滤 + ONE_AI_ALLOW_PAID 关双重挡住，
 *   只发 1 token 的 ping，不烧付费额度）。
 * - 会话预热：用户打开同传会话时再暖一次（fire-and-forget，不堵会话）。
 * - 空闲保活：每 4 分钟检查，距上次真实翻译/预热都超过 4 分钟才补暖，
 *   有人用时绝不额外发请求。
 * - 开关：ONE_LIVE_WARMUP=0 全关。预热失败只记日志，绝不影响主服务。
 */

import { oneAiRouter } from '../oneAi/router.ts';

interface WarmupState {
  lastActivityAt: number;
  lastWarmAt: number;
  lastWarmReason: string;
  lastWarmMs: number | null;
  lastFreeLaneOk: boolean | null;
  lastRouterOk: boolean | null;
  /** Router 预热最近失败时刻：失败后 30 分钟内不再预热 Router，
   *  避免反复把端点打进冷却、反而拖慢真实请求。 */
  lastRouterWarmFailAt: number;
  warmCount: number;
  timer: ReturnType<typeof setInterval> | null;
  warming: Promise<void> | null;
}

const state: WarmupState = {
  lastActivityAt: 0,
  lastWarmAt: 0,
  lastWarmReason: '',
  lastWarmMs: null,
  lastFreeLaneOk: null,
  lastRouterOk: null,
  lastRouterWarmFailAt: 0,
  warmCount: 0,
  timer: null,
  warming: null,
};

const KEEPALIVE_IDLE_MS = 4 * 60 * 1000;

export function isWarmupEnabled(): boolean {
  return process.env.ONE_LIVE_WARMUP !== '0';
}

/** 真实翻译活动打点（翻译引擎每次真翻时调用），保活据此判断空闲。 */
export function markTranslationActivity(at = Date.now()): void {
  state.lastActivityAt = at;
}

export function getWarmupState(): Omit<WarmupState, 'timer' | 'warming'> & { warming: boolean } {
  const { timer: _timer, warming, ...rest } = state;
  return { ...rest, warming: Boolean(warming) };
}

/** 暖免费 Google 翻译端点：一次极小请求建 DNS/TLS/连接池。无钥匙无额度。 */
async function warmFreeLane(): Promise<boolean> {
  try {
    const res = await fetch(
      'https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=ar&tl=zh&dt=t&q=' +
        encodeURIComponent('مرحبا'),
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) },
    );
    await res.text().catch(() => '');
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 暖 One AI Router 免费池：guest 层级 + preferFastest，1 token ping。
 * guest 层级 allowPaid=false，付费端点在 selectCandidates 被硬过滤；
 * ONE_AI_ALLOW_PAID 保持关时策略层 allowPaidEndpoints 亦为 0。双保险，
 * 预热绝不产生付费调用。无可用免费端点时直接跳过（不报错）。
 */
async function warmRouter(): Promise<boolean> {
  try {
    if (!oneAiRouter.hasAnyUsableEngine()) return false;
    const result = await oneAiRouter.executeUnifiedTurn({
      requestId: `live-warmup-${Date.now().toString(36)}`,
      subjectKey: 'live-warmup',
      userTier: 'guest',
      prompt: 'ping',
      messages: [{ role: 'user', content: 'ping' }],
      stream: false,
      preferFastest: true,
      temperature: 0,
      maxTokens: 1,
      signal: AbortSignal.timeout(12_000),
    });
    if (!result.success) state.lastRouterWarmFailAt = Date.now();
    return result.success;
  } catch {
    state.lastRouterWarmFailAt = Date.now();
    return false;
  }
}

/**
 * 执行一次预热（两条路并行）。并发调用合并为一次；距上次预热 <60 秒
 * 且非强制时跳过（会话频繁开关不重复打）。永不抛错。
 */
export function warmUpLiveTranslationLanes(
  reason: string,
  opts: { force?: boolean; router?: boolean } = {},
): Promise<void> {
  if (!isWarmupEnabled()) return Promise.resolve();
  if (state.warming) return state.warming;
  if (!opts.force && Date.now() - state.lastWarmAt < 60_000) return Promise.resolve();
  const started = Date.now();
  // Router 预热只在启动/会话开始时做，且失败后退避 30 分钟；
  // 空闲保活只暖免费路（无额度、无冷却副作用）。
  const wantRouter =
    opts.router !== false && Date.now() - state.lastRouterWarmFailAt >= 30 * 60 * 1000;
  state.warming = (async () => {
    const [freeOk, routerOk] = await Promise.all([
      warmFreeLane(),
      wantRouter ? warmRouter() : Promise.resolve(state.lastRouterOk ?? false),
    ]);
    state.lastWarmAt = Date.now();
    state.lastWarmReason = reason;
    state.lastWarmMs = Date.now() - started;
    state.lastFreeLaneOk = freeOk;
    state.lastRouterOk = routerOk;
    state.warmCount += 1;
    console.log(
      `[live-warmup] ${reason}: freeLane=${freeOk ? 'ok' : 'fail'} router=${routerOk ? 'ok' : 'skip/fail'} ${state.lastWarmMs}ms`,
    );
  })()
    .catch(() => {})
    .finally(() => {
      state.warming = null;
    });
  return state.warming;
}

/**
 * 启动预热 + 空闲保活（server 启动时调用一次）。
 * 启动后 3 秒先暖（不抢首屏/健康检查），之后每 4 分钟空闲才补暖。
 */
export function startLiveTranslationWarmup(): void {
  if (!isWarmupEnabled() || state.timer) return;
  const bootTimer = setTimeout(() => {
    void warmUpLiveTranslationLanes('boot', { force: true });
  }, 3000);
  bootTimer.unref?.();
  state.timer = setInterval(() => {
    const now = Date.now();
    if (now - state.lastActivityAt >= KEEPALIVE_IDLE_MS && now - state.lastWarmAt >= KEEPALIVE_IDLE_MS) {
      void warmUpLiveTranslationLanes('keepalive', { router: false });
    }
  }, KEEPALIVE_IDLE_MS);
  state.timer.unref?.();
}

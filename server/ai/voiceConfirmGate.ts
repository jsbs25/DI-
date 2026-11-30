/**
 * 语音口头确认门判定（每小时检查 2026-11-29 23:28 语音通道深查修复）。
 *
 * 修复前的问题（aiLiveWs 内联正则）：
 * 1. 否定误确认：确认正则含单字「好/行/对」，用户说「不行」「不对」「不好」
 *    不匹配取消正则，反而命中确认正则 → 高风险写操作（github_write、
 *    workspace_files delete、拨号/发消息等）被误确认执行。
 * 2. 待确认无过期：pendingVoiceConfirms 只存不删（at 字段从未使用），
 *    很久以前的一次确认可被后来同参数调用直接消费，绕过当场确认。
 * 3. 一句确认全部：一次「好」把所有待确认条目一起置为已确认。
 *
 * 本模块口径：取消/否定优先判定；确认只作用于最近一条待确认；
 * 待确认超过 TTL 自动作废，模型须重新走确认流程。
 */

export const VOICE_CONFIRM_TTL_MS = 3 * 60 * 1000;

export interface PendingVoiceConfirm {
  summary: string;
  userConfirmed: boolean;
  at: number;
}

// 取消/否定优先：含「不X」否定式与明确拒绝词。命中即作废全部待确认。
const VOICE_CANCEL_RE =
  /取消|不要了|不要|不可以|不行|不对|不好|不确认|别(做|执行|提交|删|发|打|弄)|算了|停下|停止|stop|cancel/i;

// 确认：否定已在上一步拦截；单字「好/行/对」加描述性后缀守卫，
// 「好累/好看/对了（话说回来）/银行/进行」这类日常说法不得算确认。
const VOICE_CONFIRM_RE =
  /确认|可以|好的|好(?![累难看听吃喝玩大多少久远近早晚忙闲冷热高低长短])|(?<![进银])行(?![不为])|对(?![了话面方])|是的|没问题|就这样|执行吧|提交吧|yes|okay|ok|confirm/i;

export type VoiceConfirmVerdict = 'confirm' | 'cancel' | 'none';

export function classifyVoiceConfirmUtterance(text: string): VoiceConfirmVerdict {
  const t = String(text || '');
  if (!t.trim()) return 'none';
  if (VOICE_CANCEL_RE.test(t)) return 'cancel';
  if (VOICE_CONFIRM_RE.test(t)) return 'confirm';
  return 'none';
}

/** 删除超过 TTL 的待确认条目，返回删除条数。 */
export function pruneExpiredVoiceConfirms(
  pending: Map<string, PendingVoiceConfirm>,
  now: number = Date.now(),
  ttlMs: number = VOICE_CONFIRM_TTL_MS
): number {
  let removed = 0;
  for (const [key, entry] of pending) {
    if (now - entry.at > ttlMs) {
      pending.delete(key);
      removed += 1;
    }
  }
  return removed;
}

/**
 * 只确认最近一条尚未确认的待确认（按 at 最大），返回其 key；无可确认条目返回 null。
 * 一句口头确认只放行一个操作，其余待确认仍须逐个确认。
 */
export function confirmLatestVoicePending(
  pending: Map<string, PendingVoiceConfirm>
): string | null {
  let latestKey: string | null = null;
  let latestAt = -Infinity;
  for (const [key, entry] of pending) {
    if (!entry.userConfirmed && entry.at >= latestAt) {
      latestKey = key;
      latestAt = entry.at;
    }
  }
  if (latestKey) {
    const entry = pending.get(latestKey);
    if (entry) entry.userConfirmed = true;
  }
  return latestKey;
}

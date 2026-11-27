// 夫妻定制款互相感知：固定账号 00001（用户本人）与 00002（妻子）
// 客户端定时上报当前在网站里做什么；对方的 AI 通过工具查询。
// 只保留最近一次状态（内存），不落盘、不记录历史轨迹。

export const FIXED_MEMBER_1 = '00001';
export const FIXED_MEMBER_2 = '00002';

type PresenceEntry = {
  activity: string;
  detail: string;
  updatedAt: number;
};

const presenceMap = new Map<string, PresenceEntry>();

export function isFixedMember(memberNumber: unknown): boolean {
  const n = String(memberNumber || '').trim();
  return n === FIXED_MEMBER_1 || n === FIXED_MEMBER_2;
}

export function partnerOf(memberNumber: unknown): string | null {
  const n = String(memberNumber || '').trim();
  if (n === FIXED_MEMBER_1) return FIXED_MEMBER_2;
  if (n === FIXED_MEMBER_2) return FIXED_MEMBER_1;
  return null;
}

export function partnerLabelFor(memberNumber: unknown): string {
  // 00001 问的是老婆；00002 问的是老公。
  return String(memberNumber || '').trim() === FIXED_MEMBER_1 ? '老婆' : '老公';
}

export function reportPresence(memberNumber: unknown, activity: unknown, detail?: unknown): boolean {
  if (!isFixedMember(memberNumber)) return false;
  const n = String(memberNumber).trim();
  const act = typeof activity === 'string' ? activity.trim().slice(0, 80) : '';
  const det = typeof detail === 'string' ? detail.trim().slice(0, 120) : '';
  if (!act && !det) return false;
  presenceMap.set(n, { activity: act, detail: det, updatedAt: Date.now() });
  return true;
}

function agoText(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 90) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}小时前`;
  return `${Math.floor(hour / 24)}天前`;
}

export function getPartnerPresence(memberNumber: unknown): {
  ok: boolean;
  partnerLabel: string;
  status: string;
  online: boolean;
} {
  const partner = partnerOf(memberNumber);
  const label = partnerLabelFor(memberNumber);
  if (!partner) {
    return { ok: false, partnerLabel: label, status: '只有两个定制款账号之间才能互相查看。', online: false };
  }
  const entry = presenceMap.get(partner);
  if (!entry) {
    return {
      ok: true,
      partnerLabel: label,
      status: `还没记录到${label}在网站上的活动，可能还没打开过网站。`,
      online: false,
    };
  }
  const age = Date.now() - entry.updatedAt;
  const what = entry.detail || entry.activity || '在网站里';
  if (age < 90_000) {
    return { ok: true, partnerLabel: label, status: `${label}现在就在网站里：${what}。`, online: true };
  }
  if (age < 30 * 60_000) {
    return {
      ok: true,
      partnerLabel: label,
      status: `${label}${agoText(age)}还在网站里：${what}，现在可能刚离开一会儿。`,
      online: false,
    };
  }
  return {
    ok: true,
    partnerLabel: label,
    status: `${label}现在不在网站上，上次在线是${agoText(age)}，当时${what}。`,
    online: false,
  };
}

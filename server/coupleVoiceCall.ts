// 夫妻语音通话信令（状态式，替代旧的「取走即清」传话通道）
// 旧问题：voice-offer 走传话队列，被悬浮伙伴/presence 上报先取走后，
// 对方再进 AI 中心就看不到来电了 —— 接不了。
// 新方案：服务器保存一份通话状态（offer/answer/ICE 候选按序号追加），
// 双方轮询读取（可重复读、不丢），接听在任何页面原地完成。
// 仅固定账号 00001（老公）/ 00002（老婆）之间，只保留内存状态不落盘。

import { FIXED_MEMBER_1, FIXED_MEMBER_2, isFixedMember, partnerOf } from './partnerPresence.ts';
import { getWebRtcIceServers } from './calls/service.ts';

export type CoupleCallStatus = 'ringing' | 'connecting' | 'active' | 'ended' | 'rejected' | 'missed' | 'canceled';

type IceCandidateEntry = { seq: number; from: string; candidate: string };

type CoupleCallRecord = {
  callId: string;
  caller: string;
  withVideo: boolean;
  status: CoupleCallStatus;
  offer: string | null;
  offerVersion: number;
  answer: string | null;
  answerVersion: number;
  candidates: IceCandidateEntry[];
  createdAt: number;
  updatedAt: number;
  answeredAt: number;
  endedBy: string;
  endReason: string;
};

const RING_TIMEOUT_MS = 60_000;
const ENDED_KEEP_MS = 30_000;
const MAX_CANDIDATES = 120;
const MAX_SDP_LEN = 30_000;
const MAX_CANDIDATE_LEN = 2_000;

let currentCall: CoupleCallRecord | null = null;
let callSeq = 0;
let candidateSeq = 0;

function isLiveStatus(s: CoupleCallStatus): boolean {
  return s === 'ringing' || s === 'connecting' || s === 'active';
}

/** 惰性清理：响铃超时→未接；已结束的保留一小段时间让对方读到结束原因，然后清掉。 */
function sweep(now = Date.now()): void {
  if (!currentCall) return;
  if (currentCall.status === 'ringing' && now - currentCall.createdAt > RING_TIMEOUT_MS) {
    currentCall.status = 'missed';
    currentCall.endReason = 'timeout';
    currentCall.updatedAt = now;
  }
  if (!isLiveStatus(currentCall.status) && now - currentCall.updatedAt > ENDED_KEEP_MS) {
    currentCall = null;
  }
}

function cleanSignal(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

export type CoupleCallStartResult =
  | { ok: true; callId: string }
  | { ok: false; error: 'not-couple' | 'busy' | 'glare' | 'bad-offer'; callId?: string };

/** 发起呼叫：保存 offer，状态 ringing。对方正在呼叫我时返回 glare（我转被叫）。
 *  withVideo 标记这是视频电话，被叫接听时据此自动打开自己的摄像头，两边都能看到对方。 */
export function startCoupleCall(fromMember: unknown, offerRaw: unknown, withVideoRaw?: unknown): CoupleCallStartResult {
  const from = String(fromMember || '').trim();
  if (!isFixedMember(from)) return { ok: false, error: 'not-couple' };
  const offer = cleanSignal(offerRaw, MAX_SDP_LEN);
  if (!offer) return { ok: false, error: 'bad-offer' };
  sweep();
  if (currentCall && isLiveStatus(currentCall.status)) {
    if (currentCall.caller !== from && currentCall.status === 'ringing') {
      return { ok: false, error: 'glare', callId: currentCall.callId };
    }
    return { ok: false, error: 'busy', callId: currentCall.callId };
  }
  const now = Date.now();
  currentCall = {
    callId: `cc_${now.toString(36)}_${(callSeq += 1)}`,
    caller: from,
    withVideo: withVideoRaw === true,
    status: 'ringing',
    offer,
    offerVersion: 1,
    answer: null,
    answerVersion: 0,
    candidates: [],
    createdAt: now,
    updatedAt: now,
    answeredAt: 0,
    endedBy: '',
    endReason: '',
  };
  candidateSeq = 0;
  return { ok: true, callId: currentCall.callId };
}

/** 主叫 ICE 重启时更新 offer（版本+1），被叫轮询到新版本后重新应答。仅主叫本人（固定账号）可调。 */
export function updateCoupleCallOffer(fromMember: unknown, offerRaw: unknown): boolean {
  const from = String(fromMember || '').trim();
  if (!isFixedMember(from)) return false;
  sweep();
  if (!currentCall || currentCall.caller !== from || !isLiveStatus(currentCall.status)) return false;
  const offer = cleanSignal(offerRaw, MAX_SDP_LEN);
  if (!offer) return false;
  currentCall.offer = offer;
  currentCall.offerVersion += 1;
  currentCall.updatedAt = Date.now();
  return true;
}

/** 被叫接听：保存 answer，状态 connecting。仅对方固定账号（被叫本人）可调，普通会员调接口也用不了。 */
export function answerCoupleCall(fromMember: unknown, answerRaw: unknown): boolean {
  const from = String(fromMember || '').trim();
  if (!isFixedMember(from)) return false;
  sweep();
  if (!currentCall || !isLiveStatus(currentCall.status)) return false;
  if (from !== partnerOf(currentCall.caller)) return false;
  const answer = cleanSignal(answerRaw, MAX_SDP_LEN);
  if (!answer) return false;
  currentCall.answer = answer;
  currentCall.answerVersion += 1;
  if (currentCall.status === 'ringing') {
    currentCall.status = 'connecting';
    currentCall.answeredAt = Date.now();
  }
  currentCall.updatedAt = Date.now();
  return true;
}

/** trickle ICE：候选按序号追加，双方按 afterSeq 增量读取，重复读不丢。 */
export function addCoupleCallCandidate(fromMember: unknown, candidateRaw: unknown): boolean {
  const from = String(fromMember || '').trim();
  if (!isFixedMember(from)) return false;
  sweep();
  if (!currentCall || !isLiveStatus(currentCall.status)) return false;
  if (from !== currentCall.caller && from !== partnerOf(currentCall.caller)) return false;
  const candidate = cleanSignal(candidateRaw, MAX_CANDIDATE_LEN);
  if (!candidate) return false;
  currentCall.candidates.push({ seq: (candidateSeq += 1), from, candidate });
  if (currentCall.candidates.length > MAX_CANDIDATES) {
    currentCall.candidates.splice(0, currentCall.candidates.length - MAX_CANDIDATES);
  }
  currentCall.updatedAt = Date.now();
  return true;
}

/** 任一方挂断/拒绝/取消：reason: hangup | rejected | canceled | timeout | failed */
export function endCoupleCall(fromMember: unknown, reasonRaw: unknown): boolean {
  const from = String(fromMember || '').trim();
  if (!isFixedMember(from)) return false;
  sweep();
  if (!currentCall || !isLiveStatus(currentCall.status)) return false;
  if (from !== currentCall.caller && from !== partnerOf(currentCall.caller)) return false;
  const reason = typeof reasonRaw === 'string' ? reasonRaw.trim().slice(0, 40) : '';
  currentCall.status =
    reason === 'rejected' ? 'rejected' : reason === 'canceled' || reason === 'timeout' ? 'canceled' : 'ended';
  currentCall.endedBy = from;
  currentCall.endReason = reason || 'hangup';
  currentCall.updatedAt = Date.now();
  return true;
}

export type CoupleCallStateView = {
  callId: string;
  caller: string;
  withVideo: boolean;
  status: CoupleCallStatus;
  offer: string | null;
  offerVersion: number;
  answer: string | null;
  answerVersion: number;
  candidates: IceCandidateEntry[];
  lastSeq: number;
  createdAt: number;
  answeredAt: number;
  endedBy: string;
  endReason: string;
} | null;

/** 读取当前通话状态（可重复读）。offer 只给被叫，answer 只给主叫，候选只给对方的增量。 */
export function getCoupleCallState(memberNumber: unknown, afterSeqRaw: unknown): CoupleCallStateView {
  const mn = String(memberNumber || '').trim();
  if (!isFixedMember(mn)) return null;
  sweep();
  if (!currentCall) return null;
  const afterSeq = Number.isFinite(Number(afterSeqRaw)) ? Math.max(0, Math.floor(Number(afterSeqRaw))) : 0;
  const isCaller = currentCall.caller === mn;
  const fresh = currentCall.candidates.filter((c) => c.seq > afterSeq && c.from !== mn);
  return {
    callId: currentCall.callId,
    caller: currentCall.caller,
    withVideo: currentCall.withVideo,
    status: currentCall.status,
    offer: isCaller ? null : currentCall.offer,
    offerVersion: currentCall.offerVersion,
    answer: isCaller ? currentCall.answer : null,
    answerVersion: currentCall.answerVersion,
    candidates: fresh,
    lastSeq: currentCall.candidates.length ? currentCall.candidates[currentCall.candidates.length - 1].seq : afterSeq,
    createdAt: currentCall.createdAt,
    answeredAt: currentCall.answeredAt,
    endedBy: currentCall.endedBy,
    endReason: currentCall.endReason,
  };
}

/**
 * ICE 服务器：优先服务器环境配置（ICE_SERVERS_JSON / TURN_URLS 等，通讯中心共用），
 * 若没有任何 TURN，追加公开的免费 TURN 兜底（Metered Open Relay 公开演示凭据，
 * 非私密密钥），保证双方不在同一网络时也能中继接通。
 */
export function getCoupleCallIceServers(): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  const base = getWebRtcIceServers().map((s) => ({
    urls: s.urls as string | string[],
    ...(s.username ? { username: s.username } : {}),
    ...(s.credential ? { credential: s.credential } : {}),
  }));
  const hasTurn = base.some((s) => {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    return urls.some((u) => String(u || '').toLowerCase().startsWith('turn'));
  });
  if (!hasTurn) {
    base.push(
      { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turns:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
    );
  }
  return base;
}

export { FIXED_MEMBER_1, FIXED_MEMBER_2 };

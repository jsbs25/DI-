import crypto from 'crypto';
import type { CallRecord, CallInviteInput, CallKind, CallParticipantState, CallScope, CallCapabilitiesInfo } from './types.ts';

export function nowIso() { return new Date().toISOString(); }
export function makeCallId() { return `call_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`; }
export function makeRoomName(callId: string) { return `earthone_${callId}`; }

export function isActiveCallStatus(status: string) {
  return status === 'ringing' || status === 'connecting' || status === 'active' || status === 'reconnecting';
}

export function cleanupStaleCallsDetailed(
  calls: CallRecord[],
  opts?: { ringTimeoutMs?: number; staleConnectingMs?: number }
): { changed: boolean; newlyMissed: CallRecord[] } {
  if (!Array.isArray(calls) || calls.length === 0) return { changed: false, newlyMissed: [] };
  const ringTimeoutMs = opts?.ringTimeoutMs ?? 65_000;
  const staleConnectingMs = opts?.staleConnectingMs ?? 180_000;
  const nowMs = Date.now();
  const iso = nowIso();
  let changed = false;
  const newlyMissed: CallRecord[] = [];
  for (const c of calls) {
    if (!c || !isActiveCallStatus(c.status)) continue;
    const refTs = new Date(c.updatedAt || c.createdAt || 0).getTime();
    if (!Number.isFinite(refTs)) continue;
    if (c.status === 'ringing' && nowMs - refTs > ringTimeoutMs) {
      c.status = 'missed';
      c.endedAt = iso;
      c.endReason = 'timeout';
      c.updatedAt = iso;
      if (c.participants && typeof c.participants === 'object') {
        for (const p of Object.values(c.participants)) {
          if (p && p.userId !== c.initiatorId && (p.status === 'ringing' || p.status === 'invited')) {
            p.status = 'missed';
            p.leftAt = iso;
          }
        }
      }
      changed = true;
      newlyMissed.push(c);
    } else if (c.status === 'connecting' && !c.startedAt && nowMs - refTs > staleConnectingMs) {
      c.status = 'ended';
      c.endedAt = iso;
      c.endReason = 'timeout';
      c.updatedAt = iso;
      changed = true;
    }
  }
  return { changed, newlyMissed };
}

export function cleanupStaleCalls(calls: CallRecord[], opts?: { ringTimeoutMs?: number; staleConnectingMs?: number }): boolean {
  return cleanupStaleCallsDetailed(calls, opts).changed;
}

export function getActiveCallForUser(calls: CallRecord[], userId: string): CallRecord | null {
  cleanupStaleCalls(calls);
  return calls.find(c => isActiveCallStatus(c.status) && (c.participantIds || []).includes(userId)) || null;
}

export function canUserAccessConversation(store: any, userId: string, conversationId: string) {
  const conv = store.conversations.find((c: any) => c.id === conversationId);
  if (!conv) return { ok: false, error: 'Conversation not found', conv: null };
  if (!store.canAccessConversation(userId, conv)) return { ok: false, error: 'Forbidden', conv: null };
  return { ok: true, conv };
}

export function buildParticipants(participantIds: string[], initiatorId: string): Record<string, CallParticipantState> {
  const out: Record<string, CallParticipantState> = {};
  for (const uid of Array.from(new Set(participantIds))) {
    out[uid] = {
      userId: uid,
      status: uid === initiatorId ? 'joined' : 'ringing',
      joinedAt: uid === initiatorId ? nowIso() : undefined,
      micEnabled: true,
      cameraEnabled: true,
      screenSharing: false,
    };
  }
  return out;
}

export function validateInvite(store: any, actorId: string, input: CallInviteInput): { ok: true; scope: CallScope; kind: CallKind; conversationId?: string; participantIds: string[] } | { ok: false; error: string } {
  const scope = input.scope;
  const kind = input.kind;
  if (scope !== 'direct' && scope !== 'group') return { ok: false, error: 'Invalid call scope' };
  if (kind !== 'audio' && kind !== 'video') return { ok: false, error: 'Invalid call kind' };

  if (scope === 'direct') {
    const targetUserId = typeof input.targetUserId === 'string' ? input.targetUserId : '';
    if (!targetUserId) return { ok: false, error: 'targetUserId is required' };
    if (targetUserId === actorId) return { ok: false, error: 'Cannot call yourself' };
    const target = store.users.find((u: any) => u.id === targetUserId);
    if (!target) return { ok: false, error: 'Target user not found' };
    const perm = store.canSendDirectMessageBetween ? store.canSendDirectMessageBetween(actorId, targetUserId) : { ok: true };
    if (!perm.ok) return { ok: false, error: perm.error || 'Not allowed to call this user' };
    let conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
    if (conversationId) {
      const acc = canUserAccessConversation(store, actorId, conversationId);
      if (!acc.ok) return { ok: false, error: acc.error || 'Forbidden' };
      if (acc.conv?.type !== 'direct' || !(acc.conv.participantIds || []).includes(targetUserId)) return { ok: false, error: 'Conversation does not match direct call target' };
    } else if (Array.isArray(store.conversations)) {
      const existing = store.conversations.find((c: any) => c.type === 'direct' && Array.isArray(c.participantIds) && c.participantIds.includes(actorId) && c.participantIds.includes(targetUserId));
      if (existing?.id) conversationId = existing.id;
    }
    return { ok: true, scope, kind, conversationId: conversationId || undefined, participantIds: [actorId, targetUserId] };
  }

  const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
  if (!conversationId) return { ok: false, error: 'conversationId is required for group call' };
  const acc = canUserAccessConversation(store, actorId, conversationId);
  if (!acc.ok) return { ok: false, error: acc.error || 'Forbidden' };
  const conv = acc.conv;
  if (conv.type !== 'group') return { ok: false, error: 'Group calls require a group conversation' };
  const members: string[] = Array.isArray(conv.participantIds) ? conv.participantIds : [];
  if (!members.includes(actorId)) return { ok: false, error: 'Forbidden' };
  let requested = Array.isArray(input.participantIds) && input.participantIds.length ? input.participantIds.filter((x: any) => typeof x === 'string') : members;
  requested = Array.from(new Set(requested.filter(id => members.includes(id))));
  if (!requested.includes(actorId)) requested.unshift(actorId);
  if (requested.length < 2) return { ok: false, error: 'Group call requires at least 2 members' };
  const allowed = requested.filter(uid => uid === actorId || !(store.isBlockedEither && store.isBlockedEither(actorId, uid)))
    // 夫妻固定账号对无权查看者完全隐藏：普通会员发起群通话不得把 001/002 拉进通话名单
    .filter(uid => uid === actorId || !(typeof store.isHiddenFromViewer === 'function' && store.isHiddenFromViewer(actorId, uid)));
  if (!allowed.includes(actorId) || allowed.length < 2) return { ok: false, error: 'No eligible participants for this call' };
  return { ok: true, scope, kind, conversationId, participantIds: allowed };
}

export function createCallRecord(store: any, actorId: string, input: CallInviteInput): { ok: true; call: CallRecord } | { ok: false; error: string } {
  const v = validateInvite(store, actorId, input);
  if (!v.ok) return v;
  const active = getActiveCallForUser(store.calls || [], actorId);
  if (active) return { ok: false, error: 'BUSY' };
  if (v.scope === 'direct') {
    const targetId = v.participantIds.find(id => id !== actorId)!;
    const targetActive = getActiveCallForUser(store.calls || [], targetId);
    if (targetActive) return { ok: false, error: 'TARGET_BUSY' };
  }
  const id = makeCallId();
  const createdAt = nowIso();
  const call: CallRecord = {
    id,
    roomName: makeRoomName(id),
    scope: v.scope,
    kind: v.kind,
    conversationId: v.conversationId,
    initiatorId: actorId,
    participantIds: v.participantIds,
    participants: buildParticipants(v.participantIds, actorId),
    status: 'ringing',
    createdAt,
    updatedAt: createdAt,
    mediaProvider: 'none',
    capabilities: { audio: true, video: v.kind === 'video', screenShare: true, multiParty: v.scope === 'group', switchCamera: true },
    metadata: {},
  };
  return { ok: true, call };
}

export function acceptCall(call: CallRecord, userId: string): { ok: true; call: CallRecord } | { ok: false; error: string } {
  if (!call.participantIds.includes(userId)) return { ok: false, error: 'Forbidden' };
  if (call.status !== 'ringing') return { ok: false, error: 'Call is not ringing' };
  const p = call.participants[userId] || { userId, status: 'invited' as const };
  call.participants[userId] = { ...p, userId, status: 'joined', joinedAt: nowIso() };
  call.status = 'connecting';
  call.updatedAt = nowIso();
  if (!call.startedAt) call.startedAt = call.updatedAt;
  return { ok: true, call };
}

export function rejectCall(call: CallRecord, userId: string): { ok: true; call: CallRecord } | { ok: false; error: string } {
  if (!call.participantIds.includes(userId)) return { ok: false, error: 'Forbidden' };
  if (call.status !== 'ringing') return { ok: false, error: 'Call is not ringing' };
  const p = call.participants[userId] || { userId, status: 'invited' as const };
  call.participants[userId] = { ...p, userId, status: 'rejected', leftAt: nowIso() };
  if (call.scope === 'direct') {
    call.status = 'rejected';
    call.endedAt = nowIso();
    call.endedBy = userId;
    call.endReason = 'rejected';
  }
  call.updatedAt = nowIso();
  return { ok: true, call };
}

export function cancelCall(call: CallRecord, userId: string): { ok: true; call: CallRecord } | { ok: false; error: string } {
  if (call.initiatorId !== userId) return { ok: false, error: 'Forbidden' };
  if (!(call.status === 'ringing' || call.status === 'connecting' || call.status === 'active' || call.status === 'reconnecting')) return { ok: false, error: 'Call cannot be canceled' };
  call.status = call.startedAt ? 'ended' : 'canceled';
  call.endedAt = nowIso();
  call.endedBy = userId;
  call.endReason = call.startedAt ? 'hangup' : 'canceled';
  call.updatedAt = call.endedAt;
  return { ok: true, call };
}

export function endCall(call: CallRecord, userId: string, reason = 'hangup'): { ok: true; call: CallRecord } | { ok: false; error: string } {
  if (!call.participantIds.includes(userId)) return { ok: false, error: 'Forbidden' };
  if (!(call.status === 'ringing' || call.status === 'connecting' || call.status === 'active' || call.status === 'reconnecting')) return { ok: false, error: 'Call not active' };
  const p = call.participants[userId] || { userId, status: 'joined' as const };
  call.participants[userId] = { ...p, userId, status: 'left', leftAt: nowIso() };
  call.status = 'ended';
  call.endedAt = nowIso();
  call.endedBy = userId;
  call.endReason = reason;
  call.updatedAt = call.endedAt;
  return { ok: true, call };
}

export function leaveCall(call: CallRecord, userId: string): { ok: true; call: CallRecord } | { ok: false; error: string } {
  if (!call.participantIds.includes(userId)) return { ok: false, error: 'Forbidden' };
  const p = call.participants[userId] || { userId, status: 'joined' as const };
  call.participants[userId] = { ...p, userId, status: 'left', leftAt: nowIso() };
  const joined = Object.values(call.participants).filter(x => x.status === 'joined' || x.status === 'ringing');
  if (joined.length === 0 || (call.scope === 'direct' && joined.length < 2)) {
    call.status = 'ended';
    call.endedAt = nowIso();
    call.endedBy = userId;
    call.endReason = 'left';
  }
  call.updatedAt = nowIso();
  return { ok: true, call };
}

export function markActive(call: CallRecord) {
  if (call.status === 'connecting' || call.status === 'reconnecting') {
    call.status = 'active';
    if (!call.startedAt) call.startedAt = nowIso();
    call.updatedAt = nowIso();
  }
}

export function markReconnecting(call: CallRecord) {
  if (call.status === 'active' || call.status === 'connecting') {
    call.status = 'reconnecting';
    call.updatedAt = nowIso();
  }
}

export function canIssueMediaToken(call: CallRecord, userId: string, store?: any): { ok: true } | { ok: false; error: string } {
  if (!call.participantIds.includes(userId)) return { ok: false, error: 'Forbidden' };
  if (!(call.status === 'ringing' || call.status === 'connecting' || call.status === 'active' || call.status === 'reconnecting')) return { ok: false, error: 'Call not joinable' };
  const p = call.participants[userId];
  if (p && (p.status === 'rejected' || p.status === 'left' || p.status === 'missed' || p.status === 'busy')) return { ok: false, error: 'Participant not eligible' };

  // Re-validate EARTH ONE permissions at token time (prevents stale/removed participants from joining media).
  if (store) {
    const user = store.users?.find((u: any) => u.id === userId);
    if (!user) return { ok: false, error: 'Forbidden' };
    const st = typeof store.getAccountStatus === 'function' ? store.getAccountStatus(user) : (user.accountStatus || 'active');
    if (st === 'suspended' || st === 'deleted' || st === 'banned' || st === 'deactivated') return { ok: false, error: 'Forbidden' };

    if (call.scope === 'group' && call.conversationId) {
      const conv = store.conversations?.find((c: any) => c.id === call.conversationId);
      if (!conv) return { ok: false, error: 'Forbidden' };
      if (!(conv.participantIds || []).includes(userId)) return { ok: false, error: 'Forbidden' };
      if (typeof store.canAccessConversation === 'function' && !store.canAccessConversation(userId, conv)) return { ok: false, error: 'Forbidden' };
    } else if (call.scope === 'direct') {
      const otherId = (call.participantIds || []).find((id: string) => id !== userId);
      if (otherId) {
        if (typeof store.isBlockedEither === 'function' && store.isBlockedEither(userId, otherId)) return { ok: false, error: 'Forbidden' };
        if (call.conversationId) {
          const conv = store.conversations?.find((c: any) => c.id === call.conversationId);
          if (conv && typeof store.canAccessConversation === 'function' && !store.canAccessConversation(userId, conv)) return { ok: false, error: 'Forbidden' };
        }
      }
    }
  }

  return { ok: true };
}

export function getWebRtcIceServers(): RTCIceServer[] {
  try {
    const raw = process.env.ICE_SERVERS_JSON;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  const list: RTCIceServer[] = [
    { urls: 'stun:stun.qq.com:3478' },
    { urls: 'stun:stun.miwifi.com:3478' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  const turnUrlsRaw = [process.env.TURN_URLS || '', process.env.TURN_URL || '']
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const uniqueTurnUrls = Array.from(new Set(turnUrlsRaw));
  if (uniqueTurnUrls.length > 0) {
    list.push({
      urls: uniqueTurnUrls.length === 1 ? uniqueTurnUrls[0] : uniqueTurnUrls,
      ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
      ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
    });
  }
  // 无自有 TURN 配置时追加公开免费 TURN 兜底（Metered Open Relay 公开演示凭据，非私密密钥），
  // 保证严格 NAT / 运营商网络下普通通话也能中继接通，而不是只能走纯音频兜底或直接失败。
  // 环境变量配置了 TURN 时优先用自有 TURN，不追加。夫妻通话侧有 hasTurn 去重，不会重复。
  const hasTurn = list.some((s) => {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    return urls.some((u) => String(u || '').toLowerCase().startsWith('turn'));
  });
  if (!hasTurn) {
    list.push(
      { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turns:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
    );
  }
  return list;
}

// Boss 后台保存的 LiveKit 连接配置（存服务器数据文件）；表单优先，表单为空时用环境变量。
// 密钥只在服务端内存里使用，绝不下发前端、绝不写日志。
let livekitConfigOverride: { url: string; apiKey: string; apiSecret: string } | null = null;

export function setLivekitConfigOverride(cfg: { url?: string; apiKey?: string; apiSecret?: string } | null): void {
  const url = String(cfg?.url || '').trim();
  const apiKey = String(cfg?.apiKey || '').trim();
  const apiSecret = String(cfg?.apiSecret || '').trim();
  livekitConfigOverride = url || apiKey || apiSecret ? { url, apiKey, apiSecret } : null;
}

export interface ResolvedLivekitConfig {
  apiKey: string;
  apiSecret: string;
  publicUrl: string;
  internalUrl: string;
}

// 统一解析 LiveKit 配置：Boss 后台表单保存的值优先，表单为空时用环境变量；两者皆空时行为与旧版一致。
export function resolveLivekitConfig(): ResolvedLivekitConfig {
  const apiKey = (livekitConfigOverride?.apiKey || '') || (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (livekitConfigOverride?.apiSecret || '') || (process.env.LIVEKIT_API_SECRET || '').trim();
  const formUrl = (livekitConfigOverride?.url || '');
  const publicUrl = formUrl
    || (process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || process.env.LIVEKIT_WS_URL || '').trim();
  const internalUrl = formUrl || (process.env.LIVEKIT_URL || process.env.LIVEKIT_WS_URL || '').trim() || publicUrl;
  return { apiKey, apiSecret, publicUrl, internalUrl };
}

let cachedLivekitProbe: { url: string; healthy: boolean; checkedAt: number } | null = null;

async function probeLiveKitHealth(rawUrl: string): Promise<boolean> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  const now = Date.now();
  if (cachedLivekitProbe && cachedLivekitProbe.url === trimmed && now - cachedLivekitProbe.checkedAt < 15_000) {
    return cachedLivekitProbe.healthy;
  }
  const httpUrl = trimmed
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/+$/, '');
  let healthy = false;
  try {
    const res = await fetch(`${httpUrl}/`, { method: 'GET', signal: AbortSignal.timeout(2500) });
    healthy = res.status < 500;
  } catch {
    healthy = false;
  }
  cachedLivekitProbe = { url: trimmed, healthy, checkedAt: now };
  return healthy;
}

export async function getCommunicationCapabilities(): Promise<CallCapabilitiesInfo> {
  const { apiKey, apiSecret, publicUrl, internalUrl } = resolveLivekitConfig();
  const livekitUrlPresent = !!publicUrl;
  const livekitConfigured = !!(apiKey && apiSecret && publicUrl);
  const livekitHealthy = livekitConfigured ? await probeLiveKitHealth(internalUrl) : false;

  const iceServers = getWebRtcIceServers();
  let turnConfigured = false;
  let turnTcpConfigured = false;
  let turnTlsConfigured = false;
  let stunCount = 0;
  for (const s of iceServers) {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
    for (const u of urls) {
      const lower = String(u || '').toLowerCase();
      if (lower.startsWith('stun:')) stunCount++;
      if (lower.startsWith('turn:') || lower.startsWith('turns:')) {
        turnConfigured = true;
        if (lower.startsWith('turns:')) {
          turnTlsConfigured = true;
          turnTcpConfigured = true;
        } else if (lower.includes('transport=tcp')) {
          turnTcpConfigured = true;
        }
      }
    }
  }

  return {
    mode: livekitConfigured && livekitHealthy ? 'livekit' : 'webrtc-p2p',
    livekitConfigured,
    livekitHealthy,
    livekitUrlPresent,
    turnConfigured,
    turnTcpConfigured,
    turnTlsConfigured,
    stunCount,
    iceServersCount: iceServers.length,
    features: {
      audio: true,
      video: true,
      screenShare: true,
      multiParty: true,
      switchCamera: true,
      outputSelection: true,
      wsAudioRelayFallback: true,
      hdVideo1080p: true,
      uhd2k: true,
      uhd4k: true,
      screenShareHd: true,
      deviceSelection: true,
    },
    backgroundCapabilities: {
      web: {
        reliableInBackground: false,
        reason: '普通网页关闭或浏览器后台挂起后会中断 WebSocket，无法稳定唤醒来电。',
      },
      pwa: {
        reliableInBackground: false,
        reason: 'PWA 仅支持在页面打开或 Web Push 下弹出普通通知，受限于浏览器沙盒，无法替代系统电话接听界面。',
      },
      nativeIos: {
        supported: false,
        mechanism: 'APNs VoIP + CallKit（规划于原生阶段接入）',
        status: '待集成（需 iOS 原生工程）',
      },
      nativeAndroid: {
        supported: false,
        mechanism: 'FCM 高优先级推送 + Foreground Service（规划于原生阶段接入）',
        status: '待集成（需 Android 原生工程）',
      },
    },
    checkedAt: nowIso(),
  };
}

export async function issueMediaToken(
  call: CallRecord,
  userId: string,
  opts?: { canPublish?: boolean; canSubscribe?: boolean; store?: any; allowWebRtcFallback?: boolean; forceProvider?: 'livekit' | 'webrtc' }
): Promise<import('./types.ts').CallTokenResponse> {
  const perm = canIssueMediaToken(call, userId, opts?.store);
  if (!perm.ok) return { ok: false, reason: perm.error, provider: 'none' };
  // 客户端弱网看门狗触发引擎切换时强制指定引擎（LiveKit 卡死 → 切 P2P，反之亦然）
  if (opts?.forceProvider === 'webrtc') {
    call.mediaProvider = 'webrtc';
    return {
      ok: true,
      callId: call.id,
      roomName: call.roomName,
      provider: 'webrtc',
      expiresInSec: 3600,
      iceServers: getWebRtcIceServers(),
    };
  }
  const { apiKey, apiSecret, publicUrl: url } = resolveLivekitConfig();
  if (!apiKey || !apiSecret || !url) {
    if (opts?.allowWebRtcFallback) {
      call.mediaProvider = 'webrtc';
      return {
        ok: true,
        callId: call.id,
        roomName: call.roomName,
        provider: 'webrtc',
        expiresInSec: 3600,
        iceServers: getWebRtcIceServers(),
      };
    }
    return { ok: false, blocked: true, reason: 'MEDIA_NOT_CONFIGURED', callId: call.id, roomName: call.roomName, provider: 'none' };
  }
  try {
    // @ts-ignore - optional dependency
    const mod: any = await import('livekit-server-sdk');
    const AccessToken = mod.AccessToken || mod.default?.AccessToken;
    if (!AccessToken) throw new Error('livekit-server-sdk AccessToken unavailable');
    // 审查第 5 批⑥：TTL 10 分钟 → 2 小时。此前长通话/弱网重连时 token 已过期，
    // SDK 重连被拒导致通话掉线；连接中 LiveKit 服务端会自动续发 token，
    // 客户端另有到期前主动刷新 + 意外断开后换新 token 重连（见 media.ts）。
    const at = new AccessToken(apiKey, apiSecret, { identity: String(userId), ttl: '2h' });
    // Grant is bound to this EARTH ONE user identity and this specific call room.
    at.addGrant({ roomJoin: true, room: call.roomName, canPublish: opts?.canPublish ?? true, canSubscribe: opts?.canSubscribe ?? true });
    const token = await at.toJwt();
    call.mediaProvider = 'livekit';
    // 随 LiveKit token 一起下发 ICE 列表（含免费 TURN 兜底），客户端 room.connect 时传 rtcConfig，
    // 保证 SFU 内置 TURN 未开/UDP 被挡时媒体通道仍可走中继建连，而不是无限「媒体重连中」
    return { ok: true, callId: call.id, roomName: call.roomName, token, url, expiresInSec: 7200, provider: 'livekit', iceServers: getWebRtcIceServers() };
  } catch {
    if (opts?.allowWebRtcFallback) {
      call.mediaProvider = 'webrtc';
      return {
        ok: true,
        callId: call.id,
        roomName: call.roomName,
        provider: 'webrtc',
        expiresInSec: 3600,
        iceServers: getWebRtcIceServers(),
      };
    }
    return { ok: false, blocked: true, reason: 'MEDIA_SDK_UNAVAILABLE', callId: call.id, roomName: call.roomName, provider: 'none' };
  }
}

// 审查第 5 批⑥：LiveKit Cloud 免费 Build 计划每月 5000 WebRTC 分钟硬上限、无官方用量提醒。
// 这里按本地通话记录估算本月用量（通话时长 × 参与人数，参与者分钟口径），供 Boss 后台预警。
// 注意：这是本地估算，不是 LiveKit Cloud 官方账单；实际以 LiveKit 后台为准。
export const LIVEKIT_MONTHLY_LIMIT_MINUTES = 5000;

export interface LivekitUsageEstimate {
  month: string; // YYYY-MM (UTC)
  estimatedMinutes: number;
  limitMinutes: number;
  percentUsed: number;
  level: 'ok' | 'warn' | 'critical';
  callCount: number;
  note: string;
}

export function estimateLivekitUsageThisMonth(calls: any[], now = new Date()): LivekitUsageEstimate {
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  let totalMinutes = 0;
  let callCount = 0;
  for (const call of calls || []) {
    if (!call || call.mediaProvider !== 'livekit') continue;
    const started = call.startedAt ? Date.parse(call.startedAt) : NaN;
    if (!Number.isFinite(started) || started < monthStart) continue;
    const ended = call.endedAt ? Date.parse(call.endedAt) : now.getTime();
    if (!Number.isFinite(ended) || ended <= started) continue;
    const participants = Math.max(1, Array.isArray(call.participantIds) ? call.participantIds.length : 1);
    totalMinutes += ((ended - started) / 60000) * participants;
    callCount += 1;
  }
  const estimatedMinutes = Math.round(totalMinutes * 10) / 10;
  const percentUsed = Math.round((estimatedMinutes / LIVEKIT_MONTHLY_LIMIT_MINUTES) * 1000) / 10;
  return {
    month,
    estimatedMinutes,
    limitMinutes: LIVEKIT_MONTHLY_LIMIT_MINUTES,
    percentUsed,
    level: percentUsed >= 95 ? 'critical' : percentUsed >= 80 ? 'warn' : 'ok',
    callCount,
    note: '本地通话记录估算（时长×参与人数），非 LiveKit Cloud 官方账单，实际以 LiveKit 后台为准。',
  };
}

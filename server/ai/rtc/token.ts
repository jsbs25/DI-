import { createHmac, randomBytes } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import { safeConstantTimeEqual } from '../gateway/auth.ts';

export interface RtcTokenRequest {
  userId: string;
  identity: string;
  room: string;
  isTemporary: boolean;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  ttlSec?: number;
}

export interface CoturnCredential {
  urls: string[];
  username: string;
  credential: string;
  expiresAt: number;
}

export interface IssuedRtcToken {
  transport: 'livekit' | 'builtin_ws';
  url: string;
  room: string;
  identity: string;
  token: string;
  expiresAt: number;
  grants: {
    roomJoin: true;
    room: string;
    canPublish: boolean;
    canSubscribe: boolean;
    canPublishData: boolean;
  };
  agentMetadata: {
    userId: string;
    isTemporary: boolean;
    protocolVersion: '1.0';
  };
  turn?: CoturnCredential;
}

const BUILTIN_RTC_SIGNING_SECRET =
  process.env['LIVEKIT_API_SECRET'] ||
  process.env['TURN_SHARED_SECRET'] ||
  randomBytes(32).toString('hex');

const DEFAULT_RTC_TTL_SEC = 600; // 10-minute short-lived token
const MAX_RTC_TTL_SEC = 900;

/**
 * Generates RFC-style coturn REST ephemeral HMAC credentials (zero static passwords, zero anonymous relay).
 */
export function mintTemporaryCoturnCredentials(identity: string, ttlSec = 600): CoturnCredential | undefined {
  const sharedSecret = String(process.env['TURN_SHARED_SECRET'] || '').trim();
  const urlsRaw = String(process.env['TURN_URLS'] || process.env['TURN_URL'] || '').trim();
  if (!sharedSecret || !urlsRaw) return undefined;

  const urls = urlsRaw
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:\/\//i.test(u));
  if (urls.length === 0) return undefined;

  const safeIdentity = identity.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'user';
  const expiresAt = Math.floor(Date.now() / 1000) + Math.min(MAX_RTC_TTL_SEC, Math.max(60, ttlSec));
  const username = `${expiresAt}:${safeIdentity}`;
  const credential = createHmac('sha1', sharedSecret).update(username).digest('base64');

  return { urls, username, credential, expiresAt };
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function decodeBase64Url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signBuiltinRtcJwt(
  payload: Record<string, unknown>,
  secret = BUILTIN_RTC_SIGNING_SECRET,
): string {
  const header = encodeBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = encodeBase64Url(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyRtcTokenStrict(
  token: string,
  expectedRoom?: string,
  secretOverride?: string,
  nowMs = Date.now(),
): { ok: true; payload: Record<string, any> } | { ok: false; status: 401 | 403; error: string } {
  const raw = String(token || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Malformed RTC token.' };
  }

  const [headerB64, bodyB64, sigB64] = parts;
  const candidateSecrets = secretOverride
    ? [secretOverride]
    : Array.from(new Set([process.env['LIVEKIT_API_SECRET'] || '', BUILTIN_RTC_SIGNING_SECRET].filter(Boolean)));

  const sigMatched = candidateSecrets.some((sec) => {
    const expectedSig = createHmac('sha256', sec).update(`${headerB64}.${bodyB64}`).digest('base64url');
    return safeConstantTimeEqual(expectedSig, sigB64);
  });

  if (!sigMatched) {
    return { ok: false, status: 401, error: 'Forged or invalid RTC token signature.' };
  }

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(decodeBase64Url(bodyB64));
  } catch {
    return { ok: false, status: 401, error: 'Corrupted RTC token payload.' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, status: 401, error: 'RTC token expired.' };
  }

  const tokenRoom = String(payload?.video?.room || payload?.room || '');
  if (expectedRoom && tokenRoom !== expectedRoom) {
    return { ok: false, status: 403, error: 'RTC token room scope mismatch.' };
  }

  return { ok: true, payload };
}

export async function issueRtcSessionToken(req: RtcTokenRequest): Promise<IssuedRtcToken> {
  const ttlSec = Math.min(MAX_RTC_TTL_SEC, Math.max(60, req.ttlSec ?? DEFAULT_RTC_TTL_SEC));
  const safeRoom = String(req.room || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `ai-room-${req.userId.slice(0, 8)}`;
  const safeIdentity = String(req.identity || req.userId).replace(/[^a-zA-Z0-9_:@-]/g, '').slice(0, 64);
  const canPublish = req.canPublish ?? true;
  const canSubscribe = req.canSubscribe ?? true;
  const canPublishData = req.canPublishData ?? true;
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;

  const agentMetadata = {
    userId: req.userId,
    isTemporary: Boolean(req.isTemporary),
    protocolVersion: '1.0' as const,
  };

  const turn = mintTemporaryCoturnCredentials(safeIdentity, ttlSec);

  const lkUrl = String(process.env['LIVEKIT_PUBLIC_URL'] || process.env['LIVEKIT_URL'] || '').trim();
  const lkKey = String(process.env['LIVEKIT_API_KEY'] || '').trim();
  const lkSecret = String(process.env['LIVEKIT_API_SECRET'] || '').trim();

  if (lkUrl && lkKey && lkSecret) {
    const at = new AccessToken(lkKey, lkSecret, {
      identity: safeIdentity,
      ttl: `${ttlSec}s`,
      metadata: JSON.stringify(agentMetadata),
    });
    at.addGrant({
      roomJoin: true,
      room: safeRoom,
      canPublish,
      canSubscribe,
      canPublishData,
    });
    const jwt = await at.toJwt();
    return {
      transport: 'livekit',
      url: lkUrl,
      room: safeRoom,
      identity: safeIdentity,
      token: jwt,
      expiresAt,
      grants: {
        roomJoin: true,
        room: safeRoom,
        canPublish,
        canSubscribe,
        canPublishData,
      },
      agentMetadata,
      ...(turn ? { turn } : {}),
    };
  }

  // Seamless built-in real-time channel fallback when external LiveKit server keys are not configured
  const fallbackToken = signBuiltinRtcJwt({
    iss: 'earth-one-rtc',
    sub: safeIdentity,
    userId: req.userId,
    room: safeRoom,
    video: {
      roomJoin: true,
      room: safeRoom,
      canPublish,
      canSubscribe,
      canPublishData,
    },
    metadata: agentMetadata,
    iat: Math.floor(Date.now() / 1000),
    exp: expiresAt,
  });

  return {
    transport: 'builtin_ws',
    url: '/ws/ai-companion',
    room: safeRoom,
    identity: safeIdentity,
    token: fallbackToken,
    expiresAt,
    grants: {
      roomJoin: true,
      room: safeRoom,
      canPublish,
      canSubscribe,
      canPublishData,
    },
    agentMetadata,
    ...(turn ? { turn } : {}),
  };
}

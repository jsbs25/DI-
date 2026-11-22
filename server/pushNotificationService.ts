import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebPushPayload {
  type: 'call_invite' | 'call_missed' | 'message_new' | 'notification' | 'test';
  title: string;
  body: string;
  tag?: string;
  url?: string;
  icon?: string;
  badge?: string;
  unreadCount?: number;
  conversationId?: string;
  callId?: string;
  callKind?: 'audio' | 'video';
  actorName?: string;
  actorAvatar?: string;
  requireInteraction?: boolean;
}

const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const VAPID_FILE = path.join(DATA_DIR, 'vapid_keys.json');
const SUBS_FILE = path.join(DATA_DIR, 'push_subscriptions.json');

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: VapidKeyPair | null = null;
let subsByUser = new Map<string, StoredPushSubscription[]>();
let subsLoaded = false;

function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {}
}

function loadOrCreateVapidKeys(): VapidKeyPair {
  if (cachedVapid) return cachedVapid;

  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:notifications@earthone.app').trim();

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject };
    webpush.setVapidDetails(subject, envPub, envPriv);
    return cachedVapid;
  }

  ensureDataDir();
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
      if (parsed?.publicKey && parsed?.privateKey) {
        cachedVapid = {
          publicKey: String(parsed.publicKey),
          privateKey: String(parsed.privateKey),
          subject: String(parsed.subject || subject),
        };
        webpush.setVapidDetails(cachedVapid.subject, cachedVapid.publicKey, cachedVapid.privateKey);
        return cachedVapid;
      }
    }
  } catch {}

  const generated = webpush.generateVAPIDKeys();
  cachedVapid = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  try {
    fs.writeFileSync(VAPID_FILE, JSON.stringify(cachedVapid, null, 2), { mode: 0o600 });
  } catch {}
  webpush.setVapidDetails(cachedVapid.subject, cachedVapid.publicKey, cachedVapid.privateKey);
  return cachedVapid;
}

function loadSubscriptions() {
  if (subsLoaded) return;
  subsLoaded = true;
  try {
    if (!fs.existsSync(SUBS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [uid, list] of Object.entries(raw)) {
        if (Array.isArray(list)) {
          subsByUser.set(
            uid,
            list.filter(
              (item: any) =>
                item &&
                typeof item.endpoint === 'string' &&
                item.keys &&
                typeof item.keys.p256dh === 'string' &&
                typeof item.keys.auth === 'string'
            )
          );
        }
      }
    }
  } catch {}
}

function persistSubscriptions() {
  ensureDataDir();
  try {
    const out: Record<string, StoredPushSubscription[]> = {};
    for (const [uid, list] of subsByUser.entries()) {
      if (list.length > 0) out[uid] = list;
    }
    fs.writeFileSync(SUBS_FILE, JSON.stringify(out, null, 2), { mode: 0o600 });
  } catch {}
}

export function getVapidPublicKey(): string {
  return loadOrCreateVapidKeys().publicKey;
}

export function validatePushSubscriptionInput(sub: any): { ok: true; value: Omit<StoredPushSubscription, 'createdAt' | 'updatedAt'> } | { ok: false; error: string } {
  if (!sub || typeof sub !== 'object') {
    return { ok: false, error: 'Missing push subscription object.' };
  }
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  if (!endpoint || endpoint.length > 2048) {
    return { ok: false, error: 'Invalid push endpoint.' };
  }
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') {
      return { ok: false, error: 'Push endpoint must use HTTPS.' };
    }
  } catch {
    return { ok: false, error: 'Malformed push endpoint URL.' };
  }
  const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
  if (!p256dh || !auth || p256dh.length > 512 || auth.length > 256) {
    return { ok: false, error: 'Missing push encryption keys.' };
  }
  return {
    ok: true,
    value: {
      endpoint,
      expirationTime: typeof sub.expirationTime === 'number' ? sub.expirationTime : null,
      keys: { p256dh, auth },
    },
  };
}

export function savePushSubscription(userId: string, sub: Omit<StoredPushSubscription, 'createdAt' | 'updatedAt'>, userAgent?: string): number {
  loadSubscriptions();
  const now = new Date().toISOString();
  const existing = subsByUser.get(userId) || [];
  const filtered = existing.filter((s) => s.endpoint !== sub.endpoint);
  const next: StoredPushSubscription[] = [
    ...filtered.slice(-9),
    {
      ...sub,
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 220) : undefined,
      createdAt: existing.find((s) => s.endpoint === sub.endpoint)?.createdAt || now,
      updatedAt: now,
    },
  ];
  subsByUser.set(userId, next);
  persistSubscriptions();
  return next.length;
}

export function removePushSubscription(userId: string, endpoint?: string): number {
  loadSubscriptions();
  if (!endpoint) {
    subsByUser.delete(userId);
    persistSubscriptions();
    return 0;
  }
  const existing = subsByUser.get(userId) || [];
  const next = existing.filter((s) => s.endpoint !== endpoint);
  if (next.length > 0) subsByUser.set(userId, next);
  else subsByUser.delete(userId);
  persistSubscriptions();
  return next.length;
}

export function getUserPushSubscriptionCount(userId: string): number {
  loadSubscriptions();
  return (subsByUser.get(userId) || []).length;
}

export async function sendWebPushToUser(userId: string, payload: WebPushPayload): Promise<{ sent: number; failed: number }> {
  loadSubscriptions();
  const list = subsByUser.get(userId);
  if (!list || list.length === 0) return { sent: 0, failed: 0 };

  loadOrCreateVapidKeys();
  const bodyStr = JSON.stringify({
    ...payload,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    timestamp: Date.now(),
  });

  const isCall = payload.type === 'call_invite';
  let sent = 0;
  let failed = 0;
  const expiredEndpoints = new Set<string>();

  await Promise.all(
    list.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            expirationTime: sub.expirationTime ?? null,
            keys: sub.keys,
          },
          bodyStr,
          {
            TTL: isCall ? 60 : 86400,
            urgency: isCall ? 'high' : 'normal',
            topic: payload.tag ? payload.tag.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : undefined,
          }
        );
        sent += 1;
      } catch (err: any) {
        failed += 1;
        const statusCode = Number(err?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (expiredEndpoints.size > 0) {
    const remaining = (subsByUser.get(userId) || []).filter((s) => !expiredEndpoints.has(s.endpoint));
    if (remaining.length > 0) subsByUser.set(userId, remaining);
    else subsByUser.delete(userId);
    persistSubscriptions();
  }

  return { sent, failed };
}

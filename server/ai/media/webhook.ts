import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { safeConstantTimeEqual } from '../gateway/auth.ts';
import { assertSafePublicUrl } from '../../urlSafety.ts';
import { applyWebhookMediaUpdate, saveHostedMediaAsset } from './queue.ts';

const WEBHOOK_MAX_SKEW_SEC = 300;
const processedWebhookNonces = new Map<string, number>();

const webhookPayloadSchema = z.object({
  jobId: z.string().uuid(),
  status: z.enum(['succeeded', 'failed']),
  provider: z.string().min(1).max(80).optional(),
  remoteAssetUrl: z.string().url().optional(),
  assetBase64: z.string().max(4_000_000).optional(),
  assetExt: z.enum(['png', 'jpg', 'webp', 'svg', 'mp3', 'wav', 'mp4', 'gif']).optional(),
  errorCode: z.string().max(120).optional(),
});

export function signMediaWebhookPayload(rawBody: string, timestampSec: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
}

export function verifyMediaWebhookSignature(params: {
  rawBody: string;
  signatureHeader?: string;
  timestampHeader?: string;
  secretOverride?: string;
  nowMs?: number;
}): { ok: true } | { ok: false; status: 401 | 403; error: string } {
  const secret = params.secretOverride ?? process.env['MEDIA_WEBHOOK_SECRET'] ?? '';
  if (!secret) {
    return { ok: false, status: 403, error: 'MEDIA_WEBHOOK_SECRET is not configured on server.' };
  }

  const sig = String(params.signatureHeader || '').replace(/^sha256=/i, '').trim();
  const ts = Number(params.timestampHeader || '');
  if (!sig || !Number.isFinite(ts)) {
    return { ok: false, status: 401, error: 'Missing webhook signature or timestamp header.' };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - ts) > WEBHOOK_MAX_SKEW_SEC) {
    return { ok: false, status: 401, error: 'Webhook timestamp outside replay window.' };
  }

  const expected = signMediaWebhookPayload(params.rawBody, ts, secret);
  if (!safeConstantTimeEqual(expected, sig)) {
    return { ok: false, status: 403, error: 'Invalid webhook HMAC signature.' };
  }

  // Anti-replay nonce check
  const replayKey = `${ts}:${sig.slice(0, 24)}`;
  for (const [k, exp] of processedWebhookNonces) {
    if (exp <= nowSec) processedWebhookNonces.delete(k);
  }
  if (processedWebhookNonces.has(replayKey)) {
    return { ok: false, status: 403, error: 'Duplicate replayed webhook rejected.' };
  }
  processedWebhookNonces.set(replayKey, nowSec + WEBHOOK_MAX_SKEW_SEC);

  return { ok: true };
}

export async function handleMediaWebhookEvent(params: {
  rawBody: string;
  signatureHeader?: string;
  timestampHeader?: string;
  secretOverride?: string;
}): Promise<{ ok: boolean; status: number; job?: unknown; error?: string }> {
  const verified = verifyMediaWebhookSignature(params);
  if (!verified.ok) {
    return { ok: false, status: verified.status, error: verified.error };
  }

  let json: unknown;
  try {
    json = JSON.parse(params.rawBody);
  } catch {
    return { ok: false, status: 422, error: 'Malformed webhook JSON payload.' };
  }

  const parsed = webhookPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, status: 422, error: 'Invalid webhook payload schema.' };
  }

  const data = parsed.data;
  let hostedUrl: string | null = null;

  if (data.status === 'succeeded') {
    if (data.assetBase64) {
      const buf = Buffer.from(data.assetBase64, 'base64');
      hostedUrl = saveHostedMediaAsset(`${data.jobId}.${data.assetExt || 'png'}`, buf);
    } else if (data.remoteAssetUrl) {
      // Strict SSRF check before accepting/proxying remote provider URL
      try {
        await assertSafePublicUrl(data.remoteAssetUrl);
        hostedUrl = data.remoteAssetUrl;
      } catch {
        return { ok: false, status: 422, error: 'Blocked unsafe remote asset URL.' };
      }
    }
  }

  const updated = await applyWebhookMediaUpdate({
    jobId: data.jobId,
    status: data.status,
    assetUrl: hostedUrl,
    errorCode: data.errorCode ?? null,
    provider: data.provider,
  });

  if (!updated) {
    return { ok: false, status: 404, error: 'Media job not found.' };
  }

  return { ok: true, status: 200, job: updated };
}

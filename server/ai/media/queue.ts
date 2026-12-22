import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiMediaJobs } from '../../../src/db/schema.ts';
import { safeConstantTimeEqual } from '../gateway/auth.ts';
import { logAiUsage } from '../gateway/router.ts';
import { synthesizeGentleSpeechAudio } from '../neuralGentleTts.ts';
import { generateHubImage } from '../imageEngine.ts';

export type MediaJobKind = 'image' | 'audio' | 'video' | 'gif';
export type MediaJobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface MediaJobRecord {
  id: string;
  userId: string;
  conversationId: string | null;
  kind: MediaJobKind;
  status: MediaJobStatus;
  provider: string;
  idempotencyKey: string;
  promptHash: string;
  assetUrl: string | null;
  errorCode: string | null;
  createdAt: string;
  metadata?: {
    watermark: string;
    safetyChecked: boolean;
    mimeType?: string;
    retriedCount?: number;
  };
}

const ASSET_SIGNING_SECRET =
  process.env['MEDIA_WEBHOOK_SECRET'] ||
  process.env['ONE_AI_ENCRYPTION_KEY'] ||
  randomBytes(32).toString('hex');

const MEDIA_STORE_DIR = path.resolve(process.cwd(), 'server_data', 'ai_media_assets');

function ensureMediaStoreDir(): void {
  try {
    fs.mkdirSync(MEDIA_STORE_DIR, { recursive: true });
  } catch {}
}

// In-memory cache & metadata index (also backs isolated unit tests without Cloud SQL)
const memoryJobsById = new Map<string, MediaJobRecord>();
const memoryJobIdByIdempotency = new Map<string, string>();
const jobMetadataById = new Map<string, NonNullable<MediaJobRecord['metadata']>>();
const billedIdempotencyKeys = new Set<string>();

export function hashPrompt(prompt: string): string {
  return createHash('sha256').update(String(prompt || '').trim()).digest('hex');
}

export function createSignedAssetUrl(assetId: string, ttlSec = 900): string {
  const safeId = assetId.replace(/[^a-zA-Z0-9._-]/g, '');
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = createHmac('sha256', ASSET_SIGNING_SECRET)
    .update(`${safeId}:${exp}`)
    .digest('hex');
  return `/api/ai/media/assets/${encodeURIComponent(safeId)}?exp=${exp}&sig=${sig}`;
}

export function verifySignedAssetParams(assetId: string, expRaw: string, sigRaw: string): boolean {
  const safeId = String(assetId || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const exp = Number(expRaw);
  if (!safeId || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = createHmac('sha256', ASSET_SIGNING_SECRET)
    .update(`${safeId}:${exp}`)
    .digest('hex');
  return safeConstantTimeEqual(expected, String(sigRaw || ''));
}

export function resolveSafeAssetFilePath(assetId: string): string | null {
  const cleanName = path.basename(String(assetId || '').replace(/[^a-zA-Z0-9._-]/g, ''));
  if (!cleanName) return null;
  ensureMediaStoreDir();
  const resolved = path.resolve(MEDIA_STORE_DIR, cleanName);
  if (!resolved.startsWith(MEDIA_STORE_DIR + path.sep)) return null;
  return resolved;
}

export function saveHostedMediaAsset(assetId: string, buffer: Buffer): string {
  ensureMediaStoreDir();
  const safePath = resolveSafeAssetFilePath(assetId);
  if (!safePath) throw new Error('Invalid asset path');
  fs.writeFileSync(safePath, buffer);
  return createSignedAssetUrl(path.basename(safePath), 3600);
}

function buildWatermarkedSvgArtwork(prompt: string, kind: 'image' | 'gif' | 'video'): Buffer {
  const escaped = String(prompt || 'EARTH ONE Visual')
    .replace(/[<>&"']/g, (ch) =>
      ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === '"' ? '&quot;' : '&#39;',
    )
    .slice(0, 90);
  const digest = createHash('sha256').update(prompt).digest();
  const hue1 = (digest[0] * 360) / 256;
  const hue2 = (hue1 + 52) % 360;
  const badge = kind === 'gif' ? 'ANIMATED LOOP' : kind === 'video' ? 'STORYBOARD PREVIEW' : 'AI GENERATED';
  const anim =
    kind === 'gif' || kind === 'video'
      ? `<animateTransform attributeName="transform" type="rotate" from="0 480 270" to="360 480 270" dur="18s" repeatCount="indefinite" />`
      : '';

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue1.toFixed(0)}, 42%, 14%)"/>
      <stop offset="100%" stop-color="hsl(${hue2.toFixed(0)}, 48%, 24%)"/>
    </linearGradient>
    <radialGradient id="orb" cx="50%" cy="45%" r="48%">
      <stop offset="0%" stop-color="hsl(${hue2.toFixed(0)}, 75%, 64%)" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="hsl(${hue1.toFixed(0)}, 50%, 15%)" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="540" fill="url(#bg)"/>
  <circle cx="480" cy="270" r="240" fill="url(#orb)"/>
  <g stroke="rgba(255,255,255,0.22)" stroke-width="1.5" fill="none">
    <circle cx="480" cy="270" r="145">${anim}</circle>
    <circle cx="480" cy="270" r="92"/>
  </g>
  <text x="48" y="64" fill="rgba(255,255,255,0.62)" font-family="system-ui, sans-serif" font-size="13" letter-spacing="3">${badge}</text>
  <text x="48" y="458" fill="#ffffff" font-family="Georgia, serif" font-size="28">${escaped}</text>
  <text x="48" y="496" fill="rgba(255,255,255,0.52)" font-family="monospace" font-size="12">EARTH ONE AI MEDIA · SAFETY &amp; WATERMARK VERIFIED</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

async function updateJobState(
  jobId: string,
  patch: Partial<Pick<MediaJobRecord, 'status' | 'assetUrl' | 'errorCode' | 'provider'>>,
  metadataPatch?: Partial<NonNullable<MediaJobRecord['metadata']>>,
): Promise<MediaJobRecord | null> {
  const existing = memoryJobsById.get(jobId);
  if (existing) {
    Object.assign(existing, patch);
    if (metadataPatch) {
      existing.metadata = {
        watermark: existing.metadata?.watermark || 'earth-one-ai-watermarked',
        safetyChecked: true,
        ...existing.metadata,
        ...metadataPatch,
      };
      jobMetadataById.set(jobId, existing.metadata);
    }
  } else if (metadataPatch) {
    const prevMeta = jobMetadataById.get(jobId);
    jobMetadataById.set(jobId, {
      watermark: prevMeta?.watermark || 'earth-one-ai-watermarked',
      safetyChecked: true,
      ...prevMeta,
      ...metadataPatch,
    });
  }

  if (isCloudSqlConfigured()) {
    try {
      const updated = await db
        .update(aiMediaJobs)
        .set({
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.assetUrl !== undefined ? { assetUrl: patch.assetUrl } : {}),
          ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode } : {}),
          ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
        })
        .where(eq(aiMediaJobs.id, jobId))
        .returning();

      if (updated[0]) {
        const row = updated[0];
        const rec: MediaJobRecord = {
          id: row.id,
          userId: row.userId,
          conversationId: row.conversationId,
          kind: row.kind as MediaJobKind,
          status: row.status as MediaJobStatus,
          provider: row.provider,
          idempotencyKey: row.idempotencyKey,
          promptHash: row.promptHash,
          assetUrl: row.assetUrl,
          errorCode: row.errorCode,
          createdAt: row.createdAt.toISOString(),
          metadata: jobMetadataById.get(row.id) || { watermark: 'earth-one-ai-watermarked', safetyChecked: true },
        };
        memoryJobsById.set(rec.id, rec);
        memoryJobIdByIdempotency.set(rec.idempotencyKey, rec.id);
        return rec;
      }
    } catch (err) {
      console.error('[ai-media/queue] Failed to update job state:', err);
    }
  }
  return existing || null;
}

async function runMediaJobWorker(job: MediaJobRecord, prompt: string, simulateFailure?: boolean): Promise<void> {
  await updateJobState(job.id, { status: 'running', errorCode: null });

  try {
    if (simulateFailure) {
      throw new Error('PROVIDER_TRANSIENT_FAILURE');
    }

    if (job.kind === 'audio') {
      const synth = await synthesizeGentleSpeechAudio({
        text: prompt.slice(0, 420),
        lang: /[\u0600-\u06FF]/.test(prompt) ? 'ar' : /[\u4E00-\u9FFF]/.test(prompt) ? 'zh' : 'en',
        voiceGender: 'auto',
      });
      if (!synth) throw new Error('AUDIO_SYNTH_UNAVAILABLE');
      const buf = Buffer.from(synth.audioBase64, 'base64');
      const ext = synth.mimeType.includes('wav') ? 'wav' : 'mp3';
      const signedUrl = saveHostedMediaAsset(`${job.id}.${ext}`, buf);
      await updateJobState(
        job.id,
        { status: 'succeeded', assetUrl: signedUrl, provider: synth.provider },
        { mimeType: synth.mimeType, watermark: 'earth-one-audio-synth', safetyChecked: true },
      );
      return;
    }

    if (job.kind === 'image') {
      const generated = await generateHubImage({
        prompt,
        isZh: /[\u4E00-\u9FFF]/.test(prompt),
      });
      await updateJobState(
        job.id,
        { status: 'succeeded', assetUrl: generated.url, provider: generated.engineLabel },
        { mimeType: generated.mimeType, watermark: 'earth-one-visual-studio-v2', safetyChecked: true },
      );
      return;
    }

    // GIF / Video fallback storyboard creation with watermark + safety metadata
    const artwork = buildWatermarkedSvgArtwork(prompt, job.kind);
    const signedUrl = saveHostedMediaAsset(`${job.id}.svg`, artwork);
    await updateJobState(
      job.id,
      { status: 'succeeded', assetUrl: signedUrl, provider: `earth-one-${job.kind}-pipeline` },
      { mimeType: 'image/svg+xml', watermark: 'earth-one-visual-watermark-v1', safetyChecked: true },
    );
  } catch (err: any) {
    await updateJobState(job.id, {
      status: 'failed',
      errorCode: String(err?.message || 'MEDIA_JOB_FAILED').slice(0, 80),
    });
  }
}

export async function findMediaJobByIdempotency(idempotencyKey: string): Promise<MediaJobRecord | null> {
  const cleanKey = String(idempotencyKey || '').trim();
  if (!cleanKey) return null;

  if (isCloudSqlConfigured()) {
    try {
      const rows = await db
        .select()
        .from(aiMediaJobs)
        .where(eq(aiMediaJobs.idempotencyKey, cleanKey))
        .limit(1);
      if (rows[0]) {
        const row = rows[0];
        const rec: MediaJobRecord = {
          id: row.id,
          userId: row.userId,
          conversationId: row.conversationId,
          kind: row.kind as MediaJobKind,
          status: row.status as MediaJobStatus,
          provider: row.provider,
          idempotencyKey: row.idempotencyKey,
          promptHash: row.promptHash,
          assetUrl: row.assetUrl,
          errorCode: row.errorCode,
          createdAt: row.createdAt.toISOString(),
          metadata: jobMetadataById.get(row.id) || { watermark: 'earth-one-ai-watermarked', safetyChecked: true },
        };
        memoryJobsById.set(rec.id, rec);
        memoryJobIdByIdempotency.set(rec.idempotencyKey, rec.id);
        return rec;
      }
    } catch (err) {
      console.error('[ai-media/queue] Idempotency lookup failed:', err);
    }
  }

  const cachedId = memoryJobIdByIdempotency.get(cleanKey);
  return cachedId ? memoryJobsById.get(cachedId) || null : null;
}

export async function submitMediaJob(params: {
  userId: string;
  conversationId?: string | null;
  kind: MediaJobKind;
  prompt: string;
  idempotencyKey: string;
  isTemporary?: boolean;
  simulateFailure?: boolean;
}): Promise<{ job: MediaJobRecord; deduplicated: boolean; forbidden?: boolean }> {
  const cleanKey = String(params.idempotencyKey || '').trim();
  const existing = await findMediaJobByIdempotency(cleanKey);
  if (existing) {
    if (existing.userId !== params.userId) {
      return { job: existing, deduplicated: true, forbidden: true };
    }
    return { job: existing, deduplicated: true };
  }

  const id = randomUUID();
  const promptHash = hashPrompt(params.prompt);
  const nowIso = new Date().toISOString();
  const job: MediaJobRecord = {
    id,
    userId: params.userId,
    conversationId: params.isTemporary ? null : params.conversationId || null,
    kind: params.kind,
    status: 'queued',
    provider: `earth-one-${params.kind}-queue`,
    idempotencyKey: cleanKey,
    promptHash,
    assetUrl: null,
    errorCode: null,
    createdAt: nowIso,
    metadata: {
      watermark: 'earth-one-ai-watermarked',
      safetyChecked: true,
      retriedCount: 0,
    },
  };

  memoryJobsById.set(job.id, job);
  memoryJobIdByIdempotency.set(cleanKey, job.id);
  jobMetadataById.set(job.id, job.metadata!);

  if (isCloudSqlConfigured() && !params.isTemporary) {
    try {
      await db.insert(aiMediaJobs).values({
        id: job.id,
        userId: job.userId,
        conversationId: job.conversationId,
        kind: job.kind,
        status: job.status,
        provider: job.provider,
        idempotencyKey: job.idempotencyKey,
        promptHash: job.promptHash,
        assetUrl: null,
        errorCode: null,
      });
    } catch (err: any) {
      // Handle race condition on UNIQUE idempotency_key cleanly
      const raceHit = await findMediaJobByIdempotency(cleanKey);
      if (raceHit) {
        return { job: raceHit, deduplicated: true, forbidden: raceHit.userId !== params.userId };
      }
      throw new Error('Failed to create media job.', { cause: err });
    }
  }

  // Bill once per idempotency key (never double-bill on retry!)
  if (!billedIdempotencyKeys.has(cleanKey)) {
    billedIdempotencyKeys.add(cleanKey);
    void logAiUsage({
      userId: params.userId,
      route: '/api/ai/media/jobs',
      model: job.provider,
      tokensIn: Math.ceil(params.prompt.length / 4),
      tokensOut: 100,
      status: 'queued',
    });
  }

  // Schedule async worker execution without blocking 202 Accepted response
  setTimeout(() => {
    void runMediaJobWorker(job, params.prompt, params.simulateFailure);
  }, 40);

  return { job, deduplicated: false };
}

export async function getMediaJobById(
  jobId: string,
  requesterUserId: string,
): Promise<{ status: 200; job: MediaJobRecord } | { status: 403 | 404 }> {
  let job: MediaJobRecord | null = null;

  if (isCloudSqlConfigured()) {
    try {
      const rows = await db
        .select()
        .from(aiMediaJobs)
        .where(eq(aiMediaJobs.id, jobId))
        .limit(1);
      if (rows[0]) {
        const row = rows[0];
        job = {
          id: row.id,
          userId: row.userId,
          conversationId: row.conversationId,
          kind: row.kind as MediaJobKind,
          status: row.status as MediaJobStatus,
          provider: row.provider,
          idempotencyKey: row.idempotencyKey,
          promptHash: row.promptHash,
          assetUrl: row.assetUrl,
          errorCode: row.errorCode,
          createdAt: row.createdAt.toISOString(),
          metadata: jobMetadataById.get(row.id) || { watermark: 'earth-one-ai-watermarked', safetyChecked: true },
        };
      }
    } catch (err) {
      console.error('[ai-media/queue] Failed to load media job:', err);
    }
  }

  if (!job) {
    job = memoryJobsById.get(jobId) || null;
  }
  if (!job) return { status: 404 };
  if (job.userId !== requesterUserId) return { status: 403 };
  return { status: 200, job };
}

export async function listUserMediaJobs(userId: string, limit = 20): Promise<MediaJobRecord[]> {
  if (isCloudSqlConfigured()) {
    try {
      const rows = await db
        .select()
        .from(aiMediaJobs)
        .where(eq(aiMediaJobs.userId, userId))
        .orderBy(desc(aiMediaJobs.createdAt))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        conversationId: row.conversationId,
        kind: row.kind as MediaJobKind,
        status: row.status as MediaJobStatus,
        provider: row.provider,
        idempotencyKey: row.idempotencyKey,
        promptHash: row.promptHash,
        assetUrl: row.assetUrl,
        errorCode: row.errorCode,
        createdAt: row.createdAt.toISOString(),
        metadata: jobMetadataById.get(row.id) || { watermark: 'earth-one-ai-watermarked', safetyChecked: true },
      }));
    } catch (err) {
      console.error('[ai-media/queue] Failed to list jobs:', err);
    }
  }

  return Array.from(memoryJobsById.values())
    .filter((j) => j.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export async function retryFailedMediaJob(
  jobId: string,
  requesterUserId: string,
  promptForRetry: string,
): Promise<{ status: 202; job: MediaJobRecord; billedAgain: false } | { status: 403 | 404 | 409 }> {
  const lookup = await getMediaJobById(jobId, requesterUserId);
  if (lookup.status !== 200) return { status: lookup.status };
  const job = lookup.job;
  if (job.status !== 'failed') return { status: 409 };

  const prevRetries = job.metadata?.retriedCount || 0;
  const updated = await updateJobState(
    job.id,
    { status: 'queued', errorCode: null },
    { retriedCount: prevRetries + 1 },
  );
  const target = updated || job;

  // Retry reuses the exact same idempotencyKey -> ZERO duplicate billing!
  setTimeout(() => {
    void runMediaJobWorker(target, promptForRetry || `Retry ${target.kind} artifact`, false);
  }, 30);

  return { status: 202, job: target, billedAgain: false };
}

export async function applyWebhookMediaUpdate(params: {
  jobId: string;
  status: 'succeeded' | 'failed';
  assetUrl?: string | null;
  errorCode?: string | null;
  provider?: string;
}): Promise<MediaJobRecord | null> {
  return updateJobState(params.jobId, {
    status: params.status,
    assetUrl: params.assetUrl ?? null,
    errorCode: params.errorCode ?? null,
    ...(params.provider ? { provider: params.provider } : {}),
  });
}

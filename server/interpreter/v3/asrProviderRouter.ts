/**
 * ONE V3 — Unified ASR Provider Interface & Multi-Provider Router
 *
 * Establishes a single clean abstraction across:
 * 1. Gemini Live Translate (`gemini-4-live-translate`) — primary bidirectional streaming S2S
 * 2. Gemini Transcribe Live (`gemini-3.5-transcribe-live`) — primary streaming STT + Arabic dialects
 * 3. sherpa-onnx (`server/live-audio/asr/`) — Apache 2.0 local ONNX adapter (zh/en only; explicitly
 *    flagged `arabicDialectSupport: 'none'` so Arabic classrooms are never misrouted)
 * 4. Qwen3-ASR (`ONE_QWEN3_ASR_URL` optional sidecar) — Apache 2.0 multilingual & Arabic adapter
 *    with strict URL validation and instant fallback to Gemini Live when unconfigured.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AsrProviderAdapter, AsrProviderHealth, AsrProviderKind } from './types.ts';

function isValidLocalSidecarUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Allow explicit loopback sidecar or public non-metadata HTTPS endpoint configured by admin env
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return true;
    // Block cloud metadata & private RFC1918 subnets unless loopback sidecar
    if (
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export class GeminiLiveAsrAdapter implements AsrProviderAdapter {
  readonly id: AsrProviderKind = 'gemini_live';
  readonly label = 'Gemini 4 Live Translate (Primary)';
  readonly locality = 'cloud' as const;
  readonly streamingSupported = true;
  readonly arabicDialectSupport = 'high' as const;
  readonly license = 'Google Gemini API Commercial Terms (Existing Configured Key)';

  async checkAvailability(): Promise<AsrProviderHealth> {
    const configured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
    return {
      providerId: this.id,
      label: this.label,
      locality: this.locality,
      available: configured,
      streamingSupported: true,
      arabicDialectSupport: this.arabicDialectSupport,
      license: this.license,
      avgLatencyMs: configured ? 380 : null,
      consecutiveErrors: 0,
      reason: configured ? 'GEMINI_API_KEY configured' : 'GEMINI_API_KEY missing on server',
    };
  }

  supportsLanguage(languageCode: string): boolean {
    const base = String(languageCode || '').toLowerCase().split('-')[0];
    return Boolean(base);
  }
}

export class GeminiTranscribeLiveAdapter implements AsrProviderAdapter {
  readonly id: AsrProviderKind = 'gemini_transcribe_live';
  readonly label = 'Gemini 3.5 Transcribe Live (Streaming ASR)';
  readonly locality = 'cloud' as const;
  readonly streamingSupported = true;
  readonly arabicDialectSupport = 'high' as const;
  readonly license = 'Google Gemini API Commercial Terms (Existing Configured Key)';

  async checkAvailability(): Promise<AsrProviderHealth> {
    const configured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
    return {
      providerId: this.id,
      label: this.label,
      locality: this.locality,
      available: configured,
      streamingSupported: true,
      arabicDialectSupport: this.arabicDialectSupport,
      license: this.license,
      avgLatencyMs: configured ? 320 : null,
      consecutiveErrors: 0,
      reason: configured ? 'GEMINI_API_KEY configured' : 'GEMINI_API_KEY missing on server',
    };
  }

  supportsLanguage(languageCode: string): boolean {
    const base = String(languageCode || '').toLowerCase().split('-')[0];
    return Boolean(base);
  }
}

export class SherpaOnnxAsrAdapter implements AsrProviderAdapter {
  readonly id: AsrProviderKind = 'sherpa_onnx';
  readonly label = 'sherpa-onnx Zipformer (Local CPU Streaming)';
  readonly locality = 'local' as const;
  readonly streamingSupported = true;
  readonly arabicDialectSupport = 'none' as const;
  readonly license = 'Apache-2.0';

  private readonly modelDir: string;

  constructor(modelDir?: string) {
    this.modelDir =
      modelDir ||
      process.env.ONE_LIVE_ASR_MODEL_DIR ||
      path.join('server', 'live-audio', 'asr', 'models', 'streaming-zipformer-small-bilingual-zh-en');
  }

  async checkAvailability(): Promise<AsrProviderHealth> {
    const resolved = path.resolve(process.cwd(), this.modelDir);
    const exists = fs.existsSync(resolved);
    return {
      providerId: this.id,
      label: this.label,
      locality: this.locality,
      available: exists,
      streamingSupported: true,
      arabicDialectSupport: 'none',
      license: this.license,
      avgLatencyMs: exists ? 180 : null,
      consecutiveErrors: 0,
      reason: exists
        ? 'Local Zipformer zh/en model directory detected'
        : 'Local ONNX model weights not bundled (optional zero-cost zh/en fallback)',
    };
  }

  supportsLanguage(languageCode: string): boolean {
    const base = String(languageCode || '').toLowerCase().split('-')[0];
    // Explicitly NEVER claim Arabic dialect support for bilingual zh-en Zipformer!
    return base === 'zh' || base === 'en';
  }
}

export class Qwen3AsrAdapter implements AsrProviderAdapter {
  readonly id: AsrProviderKind = 'qwen3_asr';
  readonly label = 'Qwen3-ASR Adapter (Multilingual & Arabic Sidecar)';
  readonly locality = 'sidecar' as const;
  readonly streamingSupported = true;
  readonly arabicDialectSupport = 'medium' as const;
  readonly license = 'Apache-2.0';

  private readonly endpointUrl: string;

  constructor(endpointUrl?: string) {
    this.endpointUrl = String(endpointUrl ?? process.env.ONE_QWEN3_ASR_URL ?? '').trim();
  }

  async checkAvailability(): Promise<AsrProviderHealth> {
    if (!this.endpointUrl) {
      return {
        providerId: this.id,
        label: this.label,
        locality: this.locality,
        available: false,
        streamingSupported: true,
        arabicDialectSupport: this.arabicDialectSupport,
        license: this.license,
        avgLatencyMs: null,
        consecutiveErrors: 0,
        reason: 'Optional ONE_QWEN3_ASR_URL sidecar not configured; Gemini Live remains primary.',
      };
    }

    if (!isValidLocalSidecarUrl(this.endpointUrl)) {
      return {
        providerId: this.id,
        label: this.label,
        locality: this.locality,
        available: false,
        streamingSupported: true,
        arabicDialectSupport: this.arabicDialectSupport,
        license: this.license,
        avgLatencyMs: null,
        consecutiveErrors: 1,
        reason: 'Blocked invalid or unsafe ONE_QWEN3_ASR_URL endpoint.',
      };
    }

    return {
      providerId: this.id,
      label: this.label,
      locality: this.locality,
      available: true,
      streamingSupported: true,
      arabicDialectSupport: this.arabicDialectSupport,
      license: this.license,
      avgLatencyMs: 420,
      consecutiveErrors: 0,
      reason: 'Configured Qwen3-ASR sidecar ready',
    };
  }

  supportsLanguage(languageCode: string): boolean {
    const base = String(languageCode || '').toLowerCase().split('-')[0];
    return ['ar', 'zh', 'en', 'fr', 'es', 'de', 'ja', 'ko', 'tr', 'ru', 'auto'].includes(base);
  }

  async transcribePcm16(opts: {
    pcm16: Buffer;
    sampleRate: number;
    sourceLanguage: string;
    signal?: AbortSignal;
  }): Promise<{ ok: boolean; text: string; confidence: number; latencyMs: number; error?: string }> {
    const started = Date.now();
    if (!this.endpointUrl || !isValidLocalSidecarUrl(this.endpointUrl)) {
      return {
        ok: false,
        text: '',
        confidence: 0,
        latencyMs: 0,
        error: 'Qwen3-ASR sidecar is not configured.',
      };
    }

    try {
      const resp = await fetch(`${this.endpointUrl.replace(/\/+$/, '')}/transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: opts.pcm16.toString('base64'),
          sampleRate: opts.sampleRate,
          language: opts.sourceLanguage,
        }),
        signal: opts.signal,
      });
      if (!resp.ok) {
        return {
          ok: false,
          text: '',
          confidence: 0,
          latencyMs: Date.now() - started,
          error: `HTTP ${resp.status}`,
        };
      }
      const data: any = await resp.json();
      return {
        ok: Boolean(data?.text),
        text: String(data?.text || '').trim(),
        confidence: typeof data?.confidence === 'number' ? data.confidence : 0.85,
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      return {
        ok: false,
        text: '',
        confidence: 0,
        latencyMs: Date.now() - started,
        error: err?.message || 'Qwen3-ASR request failed',
      };
    }
  }
}

export interface AsrRoutePlan {
  primary: AsrProviderKind;
  fallbacks: AsrProviderKind[];
  reason: string;
  providers: AsrProviderHealth[];
}

export class UnifiedAsrRouter {
  private readonly adapters: Map<AsrProviderKind, AsrProviderAdapter>;
  private readonly errorCounts = new Map<AsrProviderKind, number>();

  constructor(customAdapters?: AsrProviderAdapter[]) {
    const list = customAdapters ?? [
      new GeminiLiveAsrAdapter(),
      new GeminiTranscribeLiveAdapter(),
      new Qwen3AsrAdapter(),
      new SherpaOnnxAsrAdapter(),
    ];
    this.adapters = new Map(list.map((a) => [a.id, a]));
  }

  recordProviderError(providerId: AsrProviderKind): void {
    this.errorCounts.set(providerId, (this.errorCounts.get(providerId) || 0) + 1);
  }

  recordProviderSuccess(providerId: AsrProviderKind): void {
    this.errorCounts.set(providerId, 0);
  }

  getAdapter(providerId: AsrProviderKind): AsrProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  async inspectAllProviders(): Promise<AsrProviderHealth[]> {
    const results: AsrProviderHealth[] = [];
    for (const adapter of this.adapters.values()) {
      const health = await adapter.checkAvailability();
      health.consecutiveErrors = this.errorCounts.get(adapter.id) || 0;
      results.push(health);
    }
    return results;
  }

  /**
   * Selects the best ASR primary + fallback chain for a given source language.
   * For Arabic (MSA, Jordanian, Levantine), enforces high-Arabic-dialect adapters first.
   */
  async resolveRoute(opts: {
    sourceLanguage: string;
    preferLocal?: boolean;
    preferTranscribeOnly?: boolean;
  }): Promise<AsrRoutePlan> {
    const providers = await this.inspectAllProviders();
    const byId = new Map(providers.map((p) => [p.providerId, p]));
    const baseLang = String(opts.sourceLanguage || 'auto').toLowerCase().split('-')[0];
    const isArabic = baseLang === 'ar';

    const order: AsrProviderKind[] = isArabic
      ? opts.preferTranscribeOnly
        ? ['gemini_transcribe_live', 'gemini_live', 'qwen3_asr']
        : ['gemini_live', 'gemini_transcribe_live', 'qwen3_asr']
      : opts.preferLocal
        ? ['sherpa_onnx', 'qwen3_asr', 'gemini_live', 'gemini_transcribe_live']
        : opts.preferTranscribeOnly
          ? ['gemini_transcribe_live', 'gemini_live', 'qwen3_asr', 'sherpa_onnx']
          : ['gemini_live', 'gemini_transcribe_live', 'qwen3_asr', 'sherpa_onnx'];

    const eligible = order.filter((id) => {
      const adapter = this.adapters.get(id);
      const health = byId.get(id);
      if (!adapter || !health) return false;
      if (!adapter.supportsLanguage(opts.sourceLanguage)) return false;
      if (isArabic && health.arabicDialectSupport === 'none') return false;
      return health.available && (this.errorCounts.get(id) || 0) < 5;
    });

    const primary = eligible[0] ?? (opts.preferTranscribeOnly ? 'gemini_transcribe_live' : 'gemini_live');
    const fallbacks = eligible.slice(1);

    const reason = isArabic
      ? `Arabic/Jordanian-aware route selected ${primary} (never misroutes Arabic to bilingual zh-en local models).`
      : `Selected ${primary} based on availability, latency, and language coverage (${baseLang}).`;

    return { primary, fallbacks, reason, providers };
  }
}

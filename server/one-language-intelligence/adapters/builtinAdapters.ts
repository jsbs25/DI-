/**
 * ONE-ULI Built-in Pluggable Adapters
 *
 * Demonstrates zero vendor lock-in across:
 * 1. `OfflineContrastiveLexicalAdapter` — 100% offline deterministic Arabic->MSA->Chinese gloss &
 *    glossary adapter (honestly marked as lexical/structural offline fallback, never claiming neural fluency).
 * 2. `OllamaLocalTranslationAdapter` — 100% offline open-source Apache-2.0 local LLM (e.g. qwen3:8b) via loopback.
 * 3. `ExistingOneUniversalTranslationAdapter` — non-breaking adapter wrapping ONE's existing `translateTextUniversal`.
 * 4. `SelfHostedHttpAsrAdapter` — open-source self-hosted Whisper.cpp / Faster-Whisper / Qwen3-ASR HTTP sidecar.
 * 5. `RESEARCH_ONLY_NLLB_DESCRIPTOR` — non-commercial CC-BY-NC-4.0 reference descriptor blocked in production by license gate.
 */
import type {
  AdapterDescriptor,
  AdapterHealthStatus,
  SpeechRecognitionAdapter,
  SpeechRecognitionRequest,
  SpeechRecognitionResponse,
  TranslationAdapter,
  TranslationAdapterRequest,
  TranslationAdapterResponse,
} from './contracts.ts';
import { translateTextUniversal } from '../../interpreter/translationEngine.ts';
import {
  ARABIC_CHINESE_CLASSROOM_GLOSSARY,
  normalizeJordanianLevantineToMsa,
} from '../arabic-lab/jordanianNormalizer.ts';
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';
import { UliError, withTimeoutAndAbort } from '../types.ts';

/**
 * 1. Offline Deterministic Structural/Lexical Fallback Adapter (Zero Network).
 * Useful for unit/offline verification, glossary enforcement, and catastrophic zero-connectivity fallback.
 */
export class OfflineContrastiveLexicalAdapter implements TranslationAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'one-uli-offline-lexical-v1',
    name: 'ONE-ULI Offline Dialect & Glossary Structural Fallback',
    kind: 'translation',
    provider: 'one-uli-native-offline',
    version: '1.0.0',
    connectivityTier: 'full_offline',
    supportedLanguages: ['ar', 'zh', 'en'],
    supportedDialects: ['ar-MSA', 'ar-JO-urban', 'ar-JO-rural', 'ar-PS', 'ar-LEV'],
    license: {
      spdxId: 'ONE-INTERNAL',
      commercialAllowed: true,
      modificationAllowed: true,
      attributionRequired: false,
    },
    estimatedCostUsdPer1kUnits: 0,
    maxConcurrency: 512,
  };

  async checkHealth(): Promise<AdapterHealthStatus> {
    return {
      adapterId: this.descriptor.id,
      healthy: true,
      connectivityTier: 'full_offline',
      checkedAtMs: Date.now(),
      latencyMs: 1,
      consecutiveFailures: 0,
      reason: 'Always-available zero-network structural fallback',
    };
  }

  async translate(req: TranslationAdapterRequest): Promise<TranslationAdapterResponse> {
    const started = performance.now();
    const src = String(req.sourceText || '').trim();
    const tgtBase = String(req.targetLanguage || 'zh').toLowerCase().split('-')[0];
    const msaNorm = normalizeJordanianLevantineToMsa(src);
    const appliedGlossaryTerms: string[] = [];

    const combinedGlossary = [...(req.glossary || []), ...ARABIC_CHINESE_CLASSROOM_GLOSSARY];
    const normSrc = normalizeArabicScriptForMatch(src);
    const termPairs: string[] = [];
    const seen = new Set<string>();

    for (const g of combinedGlossary) {
      const nTerm = normalizeArabicScriptForMatch(g.source);
      if (
        !seen.has(g.source) &&
        (src.toLowerCase().includes(g.source.toLowerCase()) ||
          (nTerm.length >= 2 && normSrc.includes(nTerm)))
      ) {
        seen.add(g.source);
        appliedGlossaryTerms.push(g.source);
        termPairs.push(`${g.target}`);
      }
    }

    let translatedText: string;
    if (tgtBase === 'zh') {
      const cues = msaNorm.replacements.map((r) => r.chineseGloss.split('/')[0].trim());
      const prefixNeg =
        req.usir?.negation.isDoubleNegation
          ? '并非不可能/可以：'
          : req.usir?.negation.effectivePolarity === 'negative'
            ? '不/没有：'
            : '';
      const nums = (src.match(/\d+(?:[.,]\d+)*/g) || []).join(' ');
      const parts = Array.from(new Set([...cues, ...termPairs])).filter(Boolean);
      if (parts.length > 0) {
        translatedText = `${prefixNeg}${parts.join('，')}${nums ? ` (${nums})` : ''}`;
      } else {
        translatedText = `${prefixNeg}[离线词法兜底] ${msaNorm.msaNormalizedText}`;
      }
    } else if (tgtBase === 'ar') {
      const negPrefix = req.usir?.negation.effectivePolarity === 'negative' ? 'لا ' : '';
      translatedText = termPairs.length > 0 ? `${negPrefix}${termPairs.join(' ')}` : `${negPrefix}${src}`;
    } else {
      translatedText = msaNorm.msaNormalizedText || src;
    }

    return {
      translatedText,
      detectedSourceLanguage: req.usir?.sourceLanguage || req.sourceLanguage || 'auto',
      msaEquivalent: msaNorm.changed ? msaNorm.msaNormalizedText : undefined,
      adapterId: this.descriptor.id,
      modelName: 'one-uli-offline-lexical-v1',
      inferenceMs: Number((performance.now() - started).toFixed(3)),
      estimatedCostUsd: 0,
      confidence: 0.58,
      appliedGlossaryTerms,
    };
  }
}

/**
 * 2. Local Open-Source Ollama Translation Adapter (e.g. qwen3:8b, Apache-2.0, 100% offline on loopback).
 */
export class OllamaLocalTranslationAdapter implements TranslationAdapter {
  private readonly baseUrl: string;
  private readonly modelName: string;
  readonly descriptor: AdapterDescriptor;

  constructor(opts?: { baseUrl?: string; modelName?: string }) {
    this.baseUrl = String(opts?.baseUrl || process.env.AI_LOCAL_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    this.modelName = opts?.modelName || process.env.ONE_ULI_OLLAMA_MODEL || 'qwen3:8b';
    this.descriptor = {
      id: `ollama-local:${this.modelName}`,
      name: `Local Ollama (${this.modelName})`,
      kind: 'translation',
      provider: 'ollama-local',
      version: '1.0.0',
      connectivityTier: 'full_offline',
      supportedLanguages: ['ar', 'zh', 'en', 'fr', 'es', 'de', 'ja', 'ko', 'ru', 'tr'],
      supportedDialects: ['ar-MSA', 'ar-JO-urban', 'ar-JO-rural', 'ar-PS', 'ar-LEV', 'ar-EG', 'ar-GULF'],
      license: {
        spdxId: 'Apache-2.0',
        commercialAllowed: true,
        modificationAllowed: true,
        attributionRequired: true,
        notes: 'Local open-weight Qwen3 served on loopback Ollama',
      },
      estimatedCostUsdPer1kUnits: 0,
      maxConcurrency: 2,
    };
  }

  async checkHealth(): Promise<AdapterHealthStatus> {
    const started = Date.now();
    try {
      const resp = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(1200) });
      if (!resp.ok) {
        return {
          adapterId: this.descriptor.id,
          healthy: false,
          connectivityTier: 'full_offline',
          checkedAtMs: Date.now(),
          latencyMs: Date.now() - started,
          consecutiveFailures: 1,
          reason: `HTTP ${resp.status}`,
        };
      }
      const data: any = await resp.json();
      const models: string[] = Array.isArray(data?.models) ? data.models.map((m: any) => String(m?.name || '')) : [];
      const found = models.some((m) => m === this.modelName || m.startsWith(`${this.modelName}:`));
      return {
        adapterId: this.descriptor.id,
        healthy: found,
        connectivityTier: 'full_offline',
        checkedAtMs: Date.now(),
        latencyMs: Date.now() - started,
        consecutiveFailures: found ? 0 : 1,
        reason: found ? `Local model ${this.modelName} ready` : `Model ${this.modelName} not pulled in Ollama`,
      };
    } catch (err: any) {
      return {
        adapterId: this.descriptor.id,
        healthy: false,
        connectivityTier: 'full_offline',
        checkedAtMs: Date.now(),
        latencyMs: null,
        consecutiveFailures: 1,
        reason: String(err?.message || 'Ollama loopback unreachable'),
      };
    }
  }

  async translate(req: TranslationAdapterRequest): Promise<TranslationAdapterResponse> {
    const started = performance.now();
    const glossaryLines = (req.glossary || [])
      .slice(0, 20)
      .map((g) => `"${g.source}" => "${g.target}"`)
      .join('; ');
    const usirHints = req.usir
      ? [
          `Detected dialect: ${req.usir.detectedDialect}`,
          req.usir.msaNormalizedText ? `MSA equivalent: ${req.usir.msaNormalizedText}` : '',
          req.usir.negation.isDoubleNegation
            ? 'CRITICAL: Double negation detected (affirmative effective polarity). Preserve exact logical polarity.'
            : req.usir.negation.hasNegation
              ? `CRITICAL: Negation detected (${req.usir.negation.markers.join(', ')}). Never drop negation.`
              : '',
          req.usir.uncertaintyMarkers.length > 0 && req.avoidHallucinationFiller
            ? 'CRITICAL: Source has ambiguity/uncertainty; do NOT invent facts or filler not present in source.'
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const prompt = [
      `Translate the following utterance into ${req.targetLanguage}. Output ONLY the final translation without commentary or <think> tags.`,
      glossaryLines ? `Mandatory Glossary: ${glossaryLines}` : '',
      req.multimodalContext ? `Classroom Visual/Slide Context:\n${req.multimodalContext.slice(0, 400)}` : '',
      usirHints,
      `Source: ${req.sourceText}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await withTimeoutAndAbort(
      async (signal) => {
        const resp = await fetch(`${this.baseUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.modelName,
            prompt,
            stream: false,
            think: false,
            options: { temperature: 0.1, num_predict: 256 },
          }),
          signal,
        });
        if (!resp.ok) {
          throw new UliError('UPSTREAM_ERROR', `Ollama HTTP ${resp.status}`, { retryable: true });
        }
        return (await resp.json()) as { response?: string };
      },
      { timeoutMs: req.context.timeoutMs ?? 20_000, parentSignal: req.context.signal, label: 'ollama.translate' },
    );

    const cleaned = String(res.response || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();

    if (!cleaned) {
      throw new UliError('UPSTREAM_ERROR', 'Ollama returned empty translation', { retryable: true });
    }

    const appliedGlossaryTerms = (req.glossary || [])
      .filter((g) => cleaned.toLowerCase().includes(g.target.split('/')[0].trim().toLowerCase()))
      .map((g) => g.source);

    return {
      translatedText: cleaned,
      detectedSourceLanguage: req.usir?.sourceLanguage || req.sourceLanguage || 'auto',
      msaEquivalent: req.usir?.msaNormalizedText,
      adapterId: this.descriptor.id,
      modelName: this.modelName,
      inferenceMs: Number((performance.now() - started).toFixed(3)),
      estimatedCostUsd: 0,
      confidence: 0.86,
      appliedGlossaryTerms,
    };
  }
}

/**
 * 3. Non-Breaking Adapter wrapping ONE's existing `translateTextUniversal` cloud/fallback chain.
 */
export class ExistingOneUniversalTranslationAdapter implements TranslationAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'one-existing-universal-tx-v1',
    name: 'ONE Existing Universal Translation Chain (Adapter)',
    kind: 'translation',
    provider: 'one-existing-chain',
    version: '1.0.0',
    connectivityTier: 'online_enhanced',
    supportedLanguages: ['*'],
    supportedDialects: ['ar-MSA', 'ar-JO-urban', 'ar-JO-rural', 'ar-PS', 'ar-LEV', 'ar-EG', 'ar-GULF', 'zh-CN', 'en'],
    license: {
      spdxId: 'ONE-EXISTING-CONFIGURED',
      commercialAllowed: true,
      modificationAllowed: true,
      attributionRequired: false,
    },
    estimatedCostUsdPer1kUnits: 0.002,
    maxConcurrency: 32,
  };

  async checkHealth(): Promise<AdapterHealthStatus> {
    return {
      adapterId: this.descriptor.id,
      healthy: true,
      connectivityTier: 'online_enhanced',
      checkedAtMs: Date.now(),
      latencyMs: null,
      consecutiveFailures: 0,
      reason: 'Wraps existing ONE translateTextUniversal fallback chain',
    };
  }

  async translate(req: TranslationAdapterRequest): Promise<TranslationAdapterResponse> {
    const started = performance.now();
    const res = await withTimeoutAndAbort(
      async () =>
        await translateTextUniversal({
          text: req.sourceText,
          sourceLanguage: req.sourceLanguage,
          targetLanguage: req.targetLanguage,
          contextHint: req.multimodalContext,
          glossary: (req.glossary || []).map((g) => ({ source: g.source, target: g.target })),
        }),
      { timeoutMs: req.context.timeoutMs ?? 12_000, parentSignal: req.context.signal, label: 'one.universal.tx' },
    );

    if (!res.ok || !res.translatedText) {
      throw new UliError('UPSTREAM_ERROR', res.error || 'Existing universal translation failed', {
        retryable: true,
      });
    }

    return {
      translatedText: res.translatedText,
      detectedSourceLanguage: res.detectedSourceLanguage || req.sourceLanguage,
      msaEquivalent: req.usir?.msaNormalizedText,
      adapterId: this.descriptor.id,
      modelName: res.provider,
      inferenceMs: Number((performance.now() - started).toFixed(3)),
      estimatedCostUsd: 0.0001,
      confidence: 0.85,
      appliedGlossaryTerms: (req.glossary || [])
        .filter((g) => res.translatedText.toLowerCase().includes(g.target.split('/')[0].trim().toLowerCase()))
        .map((g) => g.source),
    };
  }
}

/**
 * 4. Self-Hosted Open-Source HTTP ASR Sidecar Adapter (Whisper.cpp / Faster-Whisper / Qwen3-ASR).
 */
export class SelfHostedHttpAsrAdapter implements SpeechRecognitionAdapter {
  readonly supportsNativeStreaming = false;
  private readonly endpointUrl: string;
  readonly descriptor: AdapterDescriptor;

  constructor(opts: { id: string; name: string; endpointUrl: string; spdxId?: string }) {
    this.endpointUrl = opts.endpointUrl.replace(/\/+$/, '');
    this.descriptor = {
      id: opts.id,
      name: opts.name,
      kind: 'asr',
      provider: 'self-hosted-http',
      version: '1.0.0',
      connectivityTier: 'full_offline',
      supportedLanguages: ['ar', 'zh', 'en', 'fr', 'es', 'de', 'ja', 'ko', 'ru', 'tr'],
      supportedDialects: ['ar-MSA', 'ar-JO-urban', 'ar-LEV'],
      license: {
        spdxId: opts.spdxId || 'MIT',
        commercialAllowed: true,
        modificationAllowed: true,
        attributionRequired: true,
      },
      estimatedCostUsdPer1kUnits: 0,
      maxConcurrency: 4,
    };
  }

  async checkHealth(): Promise<AdapterHealthStatus> {
    if (!this.endpointUrl) {
      return {
        adapterId: this.descriptor.id,
        healthy: false,
        connectivityTier: 'full_offline',
        checkedAtMs: Date.now(),
        latencyMs: null,
        consecutiveFailures: 0,
        reason: 'Self-hosted ASR sidecar URL not configured',
      };
    }
    const started = Date.now();
    try {
      const resp = await fetch(`${this.endpointUrl}/health`, { signal: AbortSignal.timeout(1500) });
      return {
        adapterId: this.descriptor.id,
        healthy: resp.ok,
        connectivityTier: 'full_offline',
        checkedAtMs: Date.now(),
        latencyMs: Date.now() - started,
        consecutiveFailures: resp.ok ? 0 : 1,
        reason: resp.ok ? 'Self-hosted ASR sidecar healthy' : `HTTP ${resp.status}`,
      };
    } catch (err: any) {
      return {
        adapterId: this.descriptor.id,
        healthy: false,
        connectivityTier: 'full_offline',
        checkedAtMs: Date.now(),
        latencyMs: null,
        consecutiveFailures: 1,
        reason: String(err?.message || 'Sidecar unreachable'),
      };
    }
  }

  async transcribe(req: SpeechRecognitionRequest): Promise<SpeechRecognitionResponse> {
    if (!this.endpointUrl) {
      throw new UliError('ADAPTER_UNAVAILABLE', 'Self-hosted ASR sidecar URL not configured', {
        retryable: false,
      });
    }
    const started = performance.now();
    const data: any = await withTimeoutAndAbort(
      async (signal) => {
        const resp = await fetch(`${this.endpointUrl}/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: req.pcm16.toString('base64'),
            sampleRate: req.sampleRate,
            language: req.languageHint || 'auto',
            prompt: req.promptBiasTerms?.join(', '),
          }),
          signal,
        });
        if (!resp.ok) {
          throw new UliError('UPSTREAM_ERROR', `ASR sidecar HTTP ${resp.status}`, { retryable: true });
        }
        return await resp.json();
      },
      { timeoutMs: req.context.timeoutMs ?? 8000, parentSignal: req.context.signal, label: 'asr.sidecar' },
    );

    return {
      text: String(data?.text || '').trim(),
      detectedLanguage: String(data?.language || req.languageHint || 'auto'),
      confidence: typeof data?.confidence === 'number' ? data.confidence : 0.85,
      isFinal: Boolean(req.isFinalChunk),
      inferenceMs: Number((performance.now() - started).toFixed(3)),
      adapterId: this.descriptor.id,
    };
  }
}

/**
 * Non-commercial reference descriptor (Meta NLLB-200 / SeamlessM4T v2):
 * Registered strictly to demonstrate & enforce ONE-ULI's commercial license gate!
 * AdaptiveModelRouter ALWAYS blocks this adapter unless `allowNonCommercialResearch: true`.
 */
export const RESEARCH_ONLY_NLLB_DESCRIPTOR: AdapterDescriptor = {
  id: 'research-only:nllb-200-distilled-600m',
  name: 'Meta NLLB-200 Distilled 600M (NON-COMMERCIAL RESEARCH ONLY)',
  kind: 'translation',
  provider: 'meta-research-nc',
  version: '200-600M',
  connectivityTier: 'full_offline',
  supportedLanguages: ['ar', 'zh', 'en'],
  supportedDialects: ['ar-MSA', 'ar-JO-urban', 'ar-PS', 'ar-LEV'],
  license: {
    spdxId: 'CC-BY-NC-4.0',
    commercialAllowed: false,
    modificationAllowed: true,
    attributionRequired: true,
    notes: 'BLOCKED in production routing by ONE-ULI commercial license policy.',
  },
  estimatedCostUsdPer1kUnits: 0,
  maxConcurrency: 4,
};

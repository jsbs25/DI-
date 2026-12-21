/**
 * ONE-ULI Layer 8: Local & Offline Intelligence Capability Probe
 *
 * Honestly distinguishes and probes:
 * - `full_offline`: Verified zero-network local capabilities (DSP/VAD, Arabic Morphology & Dialect Lab,
 *   USIR Semantic Engine, Local Knowledge Store, Local Ollama if reachable on loopback, Local ONNX weights if present)
 * - `weak_network`: Local pre-processing + resilient low-bandwidth text translation with TTL backoff
 * - `online_enhanced`: Cloud streaming S2S / high-capacity LLM refinement when configured & authorized
 *
 * STRICT RULE: Never mislabel a cloud-dependent feature as offline!
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ConnectivityTier } from '../types.ts';

export interface CapabilityBoundaryItem {
  capability: string;
  tier: ConnectivityTier;
  availableNow: boolean;
  runtime: string;
  evidence: string;
}

export interface LocalIntelligenceReport {
  probedAtIso: string;
  ollamaReachable: boolean;
  ollamaModels: string[];
  onnxRuntimeInstalled: boolean;
  sherpaZhEnWeightsPresent: boolean;
  tesseractOcrInstalled: boolean;
  pdfJsInstalled: boolean;
  capabilities: CapabilityBoundaryItem[];
}

async function probeLocalOllama(baseUrl: string): Promise<{ reachable: boolean; models: string[] }> {
  try {
    const parsed = new URL(baseUrl);
    if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname.toLowerCase())) {
      return { reachable: false, models: [] };
    }
    const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(1200),
    });
    if (!resp.ok) return { reachable: false, models: [] };
    const data: any = await resp.json();
    const models = Array.isArray(data?.models)
      ? data.models.map((m: any) => String(m?.name || '')).filter(Boolean)
      : [];
    return { reachable: true, models };
  } catch {
    return { reachable: false, models: [] };
  }
}

export async function probeLocalIntelligenceCapabilities(opts?: {
  ollamaUrl?: string;
  cwd?: string;
}): Promise<LocalIntelligenceReport> {
  const cwd = opts?.cwd || process.cwd();
  const ollamaUrl = String(opts?.ollamaUrl || process.env.AI_LOCAL_OLLAMA_URL || 'http://127.0.0.1:11434').trim();

  const ollama = await probeLocalOllama(ollamaUrl);
  const onnxRuntimeInstalled = fs.existsSync(path.join(cwd, 'node_modules', 'onnxruntime-node'));
  const tesseractOcrInstalled = fs.existsSync(path.join(cwd, 'node_modules', 'tesseract.js'));
  const pdfJsInstalled = fs.existsSync(path.join(cwd, 'node_modules', 'pdfjs-dist'));
  const sherpaWeightsDir = path.resolve(
    cwd,
    process.env.ONE_LIVE_ASR_MODEL_DIR ||
      path.join('server', 'live-audio', 'asr', 'models', 'streaming-zipformer-small-bilingual-zh-en'),
  );
  const sherpaZhEnWeightsPresent = fs.existsSync(sherpaWeightsDir);
  const geminiKeyPresent = String(process.env.GEMINI_API_KEY || '').trim().length >= 12;
  const openaiKeyPresent = String(process.env.OPENAI_API_KEY || '').trim().length >= 12;

  const capabilities: CapabilityBoundaryItem[] = [
    {
      capability: 'Audio Perception (Normalization, DC Removal, Noise Gate, VAD, SNR)',
      tier: 'full_offline',
      availableNow: true,
      runtime: 'Node.js native PCM16 DSP',
      evidence: 'Zero network or external binary required',
    },
    {
      capability: 'Arabic Morphology, Root/Wazn Extraction, Jordanian/Levantine Dialect ID & MSA Normalizer',
      tier: 'full_offline',
      availableNow: true,
      runtime: 'ONE-ULI Arabic-Chinese Lab (TypeScript)',
      evidence: 'Pure deterministic in-process linguistic engine',
    },
    {
      capability: 'Universal Semantic Layer (USIR), Negation/Double-Negation & Fidelity Verification',
      tier: 'full_offline',
      availableNow: true,
      runtime: 'ONE-ULI Semantic Engine',
      evidence: 'Zero external dependency',
    },
    {
      capability: 'Local Glossary Cache, Knowledge Store & Privacy-Isolated Semantic Memory',
      tier: 'full_offline',
      availableNow: true,
      runtime: 'ONE-ULI Knowledge Store',
      evidence: 'Local memory/storage with snapshot rollback',
    },
    {
      capability: 'Offline Neural Translation via Local Ollama LLM (e.g. Qwen3-8B Apache-2.0)',
      tier: 'full_offline',
      availableNow: ollama.reachable && ollama.models.length > 0,
      runtime: `Ollama loopback (${ollamaUrl})`,
      evidence: ollama.reachable
        ? `Reachable with ${ollama.models.length} local model(s): ${ollama.models.join(', ')}`
        : 'Ollama HTTP daemon not currently listening on loopback',
    },
    {
      capability: 'Offline Streaming ASR (zh/en Zipformer ONNX — NOT Arabic)',
      tier: 'full_offline',
      availableNow: sherpaZhEnWeightsPresent,
      runtime: 'sherpa-onnx / ONNX Runtime',
      evidence: sherpaZhEnWeightsPresent
        ? `Weights found at ${sherpaWeightsDir}`
        : `ONNX weights not bundled locally (onnxruntime-node installed=${onnxRuntimeInstalled})`,
    },
    {
      capability: 'Offline OCR & PDF Text Extraction (Whiteboard/Slides)',
      tier: 'full_offline',
      availableNow: tesseractOcrInstalled && pdfJsInstalled,
      runtime: 'tesseract.js + pdfjs-dist',
      evidence: `tesseract.js=${tesseractOcrInstalled}, pdfjs-dist=${pdfJsInstalled}`,
    },
    {
      capability: 'Weak-Network Resilient Text Translation + Adaptive Audio TTL Backoff',
      tier: 'weak_network',
      availableNow: true,
      runtime: 'ONE-ULI RingBuffer + AdaptiveModelRouter',
      evidence: 'Drops >1200ms stale frames and degrades gracefully to text/local glossary fallback',
    },
    {
      capability: 'Cloud Real-Time Speech-to-Speech & High-Capacity Refinement (Gemini / OpenAI)',
      tier: 'online_enhanced',
      availableNow: geminiKeyPresent || openaiKeyPresent,
      runtime: 'Existing ONE Interpreter Cloud Adapters',
      evidence: `GEMINI_API_KEY=${geminiKeyPresent ? 'configured' : 'missing'}, OPENAI_API_KEY=${openaiKeyPresent ? 'configured' : 'missing'} (NEVER mislabeled as offline)`,
    },
  ];

  return {
    probedAtIso: new Date().toISOString(),
    ollamaReachable: ollama.reachable,
    ollamaModels: ollama.models,
    onnxRuntimeInstalled,
    sherpaZhEnWeightsPresent,
    tesseractOcrInstalled,
    pdfJsInstalled,
    capabilities,
  };
}

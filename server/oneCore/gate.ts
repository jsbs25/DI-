/**
 * ONE GATE — Unified Token & Provider Gateway
 *
 * Every model invocation in ONE CORE flows through ONE GATE:
 * - Uniform Provider Adapter layer (Gemini Interactions API, OpenAI-compatible,
 *   existing ONE AI Router free pool, AI Gateway, Local Ollama/llama.cpp, ONE Bridge).
 * - Zero API keys exposed to browsers or models; strict SSRF validation on remote endpoints.
 * - Real SSE streaming pass-through (`onDelta`), measured TTFT & latency.
 * - Strict retry ceiling (<= 2), exponential backoff, circuit breaker, and per-user free quota caps
 *   so free quotas can NEVER be silently burned by retry storms.
 */

import crypto from 'node:crypto';
import net from 'node:net';
import { GoogleGenAI } from '@google/genai';
import { oneAiRouter } from '../oneAi/router.ts';
import { aiGateway } from '../aiGateway.ts';
import {
  IMMUTABLE_CORE_INVARIANTS,
  type OneCoreAdapterType,
  type OneCoreErrorCode,
  type OneCoreModelProfile,
  type OneGateAdapter,
  type OneGateRequest,
  type OneGateResponse,
} from './types.ts';
import { OneCoreStore } from './store.ts';

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_TRANSIENT_COOLDOWN_MS = 45_000;
const CIRCUIT_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const CIRCUIT_DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;

interface CircuitEntry {
  failures: number;
  openUntil: number;
  reason: OneCoreErrorCode;
}

function estimateTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 3.4));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPrivateIpOrHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  if (net.isIPv4(h)) {
    const parts = h.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/**
 * Validates provider endpoint URLs:
 * - Remote `openai_compatible` adapters MUST be public https/http hosts (SSRF-safe).
 * - Explicit local adapters (`local_ollama`, `local_llamacpp`) are strictly restricted to loopback
 *   (`127.0.0.1` / `localhost`) so they cannot pivot to cloud metadata or LAN hosts.
 */
export function validateProviderBaseUrl(adapterType: OneCoreAdapterType, rawUrl: string | undefined): { ok: boolean; error?: string } {
  if (!rawUrl) {
    if (adapterType === 'openai_compatible') {
      return { ok: false, error: 'Base URL is required for custom OpenAI-compatible endpoints.' };
    }
    return { ok: true };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Invalid endpoint URL format.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// endpoints are permitted.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (adapterType === 'local_ollama' || adapterType === 'local_llamacpp') {
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return { ok: false, error: 'Local inference adapters must point strictly to 127.0.0.1 or localhost.' };
    }
    return { ok: true };
  }
  if (isPrivateIpOrHost(host)) {
    return { ok: false, error: 'Private, loopback, or metadata IP addresses are blocked for remote model endpoints.' };
  }
  return { ok: true };
}

export function classifyUpstreamError(err: unknown): {
  code: OneCoreErrorCode;
  retryable: boolean;
  cooldownMs: number;
  message: string;
} {
  const msg = err instanceof Error ? err.message : String(err || 'Unknown provider error');
  const lower = msg.toLowerCase();
  const status = Number((err as any)?.status || (err as any)?.code || 0);

  if (status === 401 || status === 403 || lower.includes('api_key_invalid') || lower.includes('unauthorized') || lower.includes('permission_denied')) {
    return { code: 'auth_invalid', retryable: false, cooldownMs: CIRCUIT_QUOTA_COOLDOWN_MS, message: msg };
  }
  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const isDaily = lower.includes('perday') || lower.includes('per day') || lower.includes('daily');
    return {
      code: isDaily ? 'quota_exhausted' : 'rate_limited',
      retryable: false, // Never retry-storm 429; immediately failover to another free/local model
      cooldownMs: isDaily ? CIRCUIT_DAILY_QUOTA_COOLDOWN_MS : CIRCUIT_QUOTA_COOLDOWN_MS,
      message: msg,
    };
  }
  if (lower.includes('timeout') || lower.includes('aborted') || lower.includes('deadline_exceeded')) {
    return { code: 'timeout', retryable: true, cooldownMs: CIRCUIT_TRANSIENT_COOLDOWN_MS, message: msg };
  }
  if (lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('fetch failed') || lower.includes('network')) {
    return { code: 'network_error', retryable: true, cooldownMs: CIRCUIT_TRANSIENT_COOLDOWN_MS, message: msg };
  }
  return { code: 'upstream_error', retryable: status >= 500 || status === 0, cooldownMs: CIRCUIT_TRANSIENT_COOLDOWN_MS, message: msg };
}

// ---- Built-in Provider Adapters ----

const FREE_SAFE_GEMINI_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
]);

class GeminiGateAdapter implements OneGateAdapter {
  readonly type: OneCoreAdapterType = 'gemini';

  async invoke(model: OneCoreModelProfile, decryptedApiKey: string | null, req: OneGateRequest) {
    const apiKey = decryptedApiKey || process.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      throw Object.assign(new Error('GEMINI_API_KEY not configured on server'), { status: 401 });
    }
    // Enforce zero-cost policy: block paid-only Gemini models unless explicitly allowed (invariant is false)
    const targetModel = FREE_SAFE_GEMINI_MODELS.has(model.upstreamModel) ? model.upstreamModel : 'gemini-helium';
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const startedAt = Date.now();
    const transcript = req.messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    const tokensIn = estimateTokens(`${req.systemInstruction || ''}\n${transcript}`);

    if (req.stream && req.onDelta && req.responseMimeType !== 'application/json') {
      const stream = await ai.interactions.create({
        model: targetModel,
        input: transcript,
        system_instruction: req.systemInstruction || undefined,
        generation_config: { thinking_level: targetModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
        stream: true,
        store: false,
      });

      let full = '';
      let ttftMs = 0;
      for await (const event of stream as any) {
        if (req.signal?.aborted) break;
        if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event?.delta?.text) {
          if (!ttftMs) ttftMs = Math.max(1, Date.now() - startedAt);
          full += event.delta.text;
          req.onDelta(event.delta.text);
        }
      }
      return {
        content: full,
        tokensIn,
        tokensOut: estimateTokens(full),
        ttftMs: ttftMs || Math.max(1, Date.now() - startedAt),
      };
    }

    const interaction = await ai.interactions.create({
      model: targetModel,
      input: transcript,
      system_instruction: req.systemInstruction || undefined,
      response_format:
        req.responseMimeType === 'application/json'
          ? { type: 'text', mime_type: 'application/json' }
          : undefined,
      generation_config: { thinking_level: targetModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
      store: false,
    });
    const content = String(interaction.output_text || '');
    const ttftMs = Math.max(1, Date.now() - startedAt);
    if (req.onDelta && content) req.onDelta(content);
    return {
      content,
      tokensIn,
      tokensOut: estimateTokens(content),
      ttftMs,
    };
  }
}

class OpenAiCompatibleGateAdapter implements OneGateAdapter {
  readonly type: OneCoreAdapterType;
  constructor(type: OneCoreAdapterType = 'openai_compatible') {
    this.type = type;
  }

  async invoke(model: OneCoreModelProfile, decryptedApiKey: string | null, req: OneGateRequest) {
    const baseUrl =
      model.baseUrl ||
      (this.type === 'local_ollama'
        ? `${(process.env.AI_LOCAL_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')}/v1`
        : this.type === 'local_llamacpp'
          ? `${(process.env.LOCAL_LLAMACPP_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')}/v1`
          : '');
    const check = validateProviderBaseUrl(this.type, baseUrl);
    if (!check.ok) {
      throw new Error(check.error || 'Invalid provider endpoint URL');
    }

    const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const startedAt = Date.now();
    const timeoutMs = Math.max(3000, Math.min(120_000, req.timeoutMs || 30_000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('ONE GATE upstream timeout')), timeoutMs);
    const onParentAbort = () => controller.abort(new Error('Caller aborted request'));
    req.signal?.addEventListener('abort', onParentAbort, { once: true });

    const messages = [
      ...(req.systemInstruction ? [{ role: 'system', content: req.systemInstruction }] : []),
      ...req.messages.map((m) => ({ role: m.role === 'tool' ? 'user' : m.role, content: m.content })),
    ];
    const tokensIn = estimateTokens(messages.map((m) => m.content).join('\n'));

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (decryptedApiKey) {
        headers['Authorization'] = `Bearer ${decryptedApiKey}`;
      }
      const wantsStream = Boolean(req.stream && req.onDelta && req.responseMimeType !== 'application/json');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: model.upstreamModel,
          messages,
          max_tokens: req.maxTokens || 2048,
          stream: wantsStream,
          ...(req.responseMimeType === 'application/json' ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw Object.assign(new Error(`Upstream HTTP ${res.status}: ${bodyText.slice(0, 200)}`), { status: res.status });
      }

      if (wantsStream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let full = '';
        let ttftMs = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string' && delta) {
                if (!ttftMs) ttftMs = Math.max(1, Date.now() - startedAt);
                full += delta;
                req.onDelta!(delta);
              }
            } catch {}
          }
        }
        return {
          content: full,
          tokensIn,
          tokensOut: estimateTokens(full),
          ttftMs: ttftMs || Math.max(1, Date.now() - startedAt),
        };
      }

      const json = (await res.json()) as any;
      const content = String(json?.choices?.[0]?.message?.content || '');
      const ttftMs = Math.max(1, Date.now() - startedAt);
      if (req.onDelta && content) req.onDelta(content);
      return {
        content,
        tokensIn: Number(json?.usage?.prompt_tokens || tokensIn),
        tokensOut: Number(json?.usage?.completion_tokens || estimateTokens(content)),
        ttftMs,
      };
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onParentAbort);
    }
  }
}

class OneAiRouterGateAdapter implements OneGateAdapter {
  readonly type: OneCoreAdapterType = 'one_ai_router';

  async invoke(model: OneCoreModelProfile, _decryptedApiKey: string | null, req: OneGateRequest) {
    if (!oneAiRouter.hasAnyUsableEngine()) {
      throw new Error('No free upstream provider currently configured in ONE AI Router');
    }
    const startedAt = Date.now();
    let ttftMs = 0;
    const messages = [
      ...(req.systemInstruction ? [{ role: 'system' as const, content: req.systemInstruction }] : []),
      ...req.messages.map((m) => ({
        role: (m.role === 'tool' ? 'user' : m.role) as 'system' | 'user' | 'assistant',
        content: m.content,
      })),
    ];
    const prompt = req.messages[req.messages.length - 1]?.content || '';
    const preferProvider = model.upstreamModel !== 'auto' ? model.upstreamModel : undefined;
    const result = await oneAiRouter.executeUnifiedTurn({
      requestId: req.requestId || `gate_${crypto.randomBytes(5).toString('hex')}`,
      userId: req.callerUserId,
      subjectKey: `onecore:${req.callerUserId}`,
      userTier: req.callerRole === 'governor' ? 'admin' : 'free',
      prompt,
      messages,
      requiresStructuredOutput: req.responseMimeType === 'application/json',
      maxTokens: req.maxTokens || 2048,
      stream: Boolean(req.stream && req.onDelta),
      signal: req.signal,
      preferProviderId: preferProvider,
      onDelta: (delta) => {
        if (!ttftMs) ttftMs = Math.max(1, Date.now() - startedAt);
        req.onDelta?.(delta);
      },
    });
    if (!result.success) {
      throw new Error(result.errorMessage || 'ONE AI Router execution failed');
    }
    return {
      content: result.content,
      tokensIn: result.inputTokens || estimateTokens(prompt),
      tokensOut: result.outputTokens || estimateTokens(result.content),
      ttftMs: ttftMs || result.ttftMs || Math.max(1, Date.now() - startedAt),
    };
  }
}

class AiGatewayAdapter implements OneGateAdapter {
  readonly type: OneCoreAdapterType = 'ai_gateway';

  async invoke(model: OneCoreModelProfile, _decryptedApiKey: string | null, req: OneGateRequest) {
    if (!aiGateway.hasLiveEngine()) {
      throw new Error('AI Gateway has no active local or configured model');
    }
    const startedAt = Date.now();
    const prompt = req.messages[req.messages.length - 1]?.content || '';
    const history = req.messages.slice(0, -1).map((m) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: m.content,
    }));
    const res = await aiGateway.generateContent(
      model.upstreamModel || 'deepseek-v3',
      prompt,
      req.systemInstruction,
      undefined,
      history,
      req.maxTokens || 2048,
      { signal: req.signal },
    );
    if (!res.success) {
      throw new Error(res.errorMessage || 'AI Gateway call failed');
    }
    const ttftMs = Math.max(1, Date.now() - startedAt);
    if (req.onDelta && res.content) req.onDelta(res.content);
    return {
      content: res.content,
      tokensIn: estimateTokens(prompt),
      tokensOut: res.tokens || estimateTokens(res.content),
      ttftMs,
    };
  }
}

/**
 * ONE Bridge Internal Translation Specialist Adapter:
 * Bridges ONE's built-in translation specialist capability into ONE CORE
 * without requiring paid third-party translation APIs.
 */
class OneBridgeGateAdapter implements OneGateAdapter {
  readonly type: OneCoreAdapterType = 'one_bridge';

  constructor(private readonly fallbackGemini: GeminiGateAdapter) {}

  async invoke(model: OneCoreModelProfile, decryptedApiKey: string | null, req: OneGateRequest) {
    const bridgeSystem =
      (req.systemInstruction ? `${req.systemInstruction}\n\n` : '') +
      'You are ONE Bridge, ONE CORE internal translation specialist (Arabic MSA/Jordanian/Levantine, Chinese, English). Output accurate, natural, idiom-aware translations preserving tone and terminology.';
    // Prefer local Ollama if live so translation can run zero-external-API when available
    if (aiGateway.hasLiveEngine()) {
      try {
        const gw = new AiGatewayAdapter();
        return await gw.invoke(
          { ...model, upstreamModel: 'deepseek-v3' },
          null,
          { ...req, systemInstruction: bridgeSystem },
        );
      } catch {
        // Fall through cleanly to Gemini free tier if configured
      }
    }
    if (process.env.GEMINI_API_KEY) {
      return this.fallbackGemini.invoke(
        { ...model, upstreamModel: 'gemini-helium' },
        decryptedApiKey,
        { ...req, systemInstruction: bridgeSystem },
      );
    }
    throw new Error('ONE Bridge has no active local or free translation backend configured');
  }
}

export class OneGate {
  private readonly adapters = new Map<OneCoreAdapterType, OneGateAdapter>();
  private readonly circuits = new Map<string, CircuitEntry>();

  constructor(private readonly store: OneCoreStore) {
    const gemini = new GeminiGateAdapter();
    this.registerAdapter(gemini);
    this.registerAdapter(new OpenAiCompatibleGateAdapter('openai_compatible'));
    this.registerAdapter(new OpenAiCompatibleGateAdapter('local_ollama'));
    this.registerAdapter(new OpenAiCompatibleGateAdapter('local_llamacpp'));
    this.registerAdapter(new OneAiRouterGateAdapter());
    this.registerAdapter(new AiGatewayAdapter());
    this.registerAdapter(new OneBridgeGateAdapter(gemini));
  }

  registerAdapter(adapter: OneGateAdapter): void {
    this.adapters.set(adapter.type, adapter);
  }

  isCircuitOpen(modelId: string): { open: boolean; reason?: OneCoreErrorCode; retryAfterMs?: number } {
    const st = this.circuits.get(modelId);
    if (!st) return { open: false };
    const now = Date.now();
    if (st.openUntil > now) {
      return { open: true, reason: st.reason, retryAfterMs: st.openUntil - now };
    }
    this.circuits.delete(modelId);
    return { open: false };
  }

  resetCircuit(modelId: string): void {
    this.circuits.delete(modelId);
  }

  private recordCircuitFailure(modelId: string, code: OneCoreErrorCode, cooldownMs: number): void {
    const prev = this.circuits.get(modelId);
    const failures = (prev?.failures || 0) + 1;
    const immediatelyOpen = code === 'quota_exhausted' || code === 'rate_limited' || code === 'auth_invalid';
    const openUntil = immediatelyOpen || failures >= CIRCUIT_FAILURE_THRESHOLD ? Date.now() + cooldownMs : 0;
    this.circuits.set(modelId, { failures, openUntil, reason: code });
    if (openUntil > 0) {
      this.store.setModelStatus(modelId, 'cooldown');
    }
  }

  private recordCircuitSuccess(modelId: string): void {
    this.circuits.delete(modelId);
  }

  async invokeModel(req: OneGateRequest): Promise<OneGateResponse> {
    const requestId = req.requestId || `og_${crypto.randomBytes(6).toString('hex')}`;
    const startedAt = Date.now();
    const model = this.store.getModel(req.modelId);

    if (!model) {
      return {
        ok: false,
        requestId,
        modelId: req.modelId,
        provider: 'unknown',
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        retriesUsed: 0,
        errorCode: 'invalid_endpoint',
        errorMessage: `Model '${req.modelId}' is not registered in ONE CORE.`,
      };
    }

    // Block isolated (Tier C) or disabled models from production calls (allowed ONLY for governor re-benchmarking!)
    if (!req.isInternalBenchmark && (!model.enabled || model.tier === 'C')) {
      return {
        ok: false,
        requestId,
        modelId: model.id,
        provider: model.provider,
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        retriesUsed: 0,
        errorCode: 'model_isolated',
        errorMessage: model.tier === 'C'
          ? `Model '${model.id}' is in Tier C (isolated) and blocked from production routing.`
          : `Model '${model.id}' is disabled.`,
      };
    }

    // Zero-cost safeguard: reject non-free models when paid auto-escalation invariant is false
    if (!model.isFree && !IMMUTABLE_CORE_INVARIANTS.ALLOW_PAID_AUTO_ESCALATION) {
      return {
        ok: false,
        requestId,
        modelId: model.id,
        provider: model.provider,
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        retriesUsed: 0,
        errorCode: 'permission_denied',
        errorMessage: 'Paid models are disabled under ONE CORE zero-cost policy.',
      };
    }

    // Role permission check
    const role = req.callerRole || 'user';
    if (!model.allowedRoles.includes('all') && role !== 'governor') {
      return {
        ok: false,
        requestId,
        modelId: model.id,
        provider: model.provider,
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        retriesUsed: 0,
        errorCode: 'permission_denied',
        errorMessage: `Caller lacks permission to invoke model '${model.id}'.`,
      };
    }

    // Circuit breaker check (benchmarks bypass transient cooldown only when explicitly re-testing)
    if (!req.isInternalBenchmark) {
      const cb = this.isCircuitOpen(model.id);
      if (cb.open) {
        return {
          ok: false,
          requestId,
          modelId: model.id,
          provider: model.provider,
          content: '',
          tokensIn: 0,
          tokensOut: 0,
          ttftMs: 0,
          totalMs: Date.now() - startedAt,
          retriesUsed: 0,
          errorCode: 'circuit_open',
          errorMessage: `Circuit open for '${model.id}' (${cb.reason}); cooling down to protect free quota.`,
        };
      }
    }

    // Ordinary user conversations remain quota-limited. The isolated 001 autonomous
    // workspace has its own explicit caller identity and bypasses only this user quota;
    // model eligibility, paid-model policy, role permissions and circuit breakers remain active.
    if (!req.isInternalBenchmark && !req.isAutonomousAgent) {
      const quota = this.store.checkAndConsumeUserQuota(
        req.callerUserId,
        model.id,
        IMMUTABLE_CORE_INVARIANTS.DEFAULT_USER_DAILY_FREE_CALL_CAP,
        IMMUTABLE_CORE_INVARIANTS.DEFAULT_USER_MINUTE_FREE_CALL_CAP,
      );
      if (!quota.allowed) {
        return {
          ok: false,
          requestId,
          modelId: model.id,
          provider: model.provider,
          content: '',
          tokensIn: 0,
          tokensOut: 0,
          ttftMs: 0,
          totalMs: Date.now() - startedAt,
          retriesUsed: 0,
          errorCode: 'quota_exhausted',
          errorMessage: quota.reason || 'Per-user free quota exhausted.',
        };
      }
    }

    const adapter = this.adapters.get(model.adapterType);
    if (!adapter) {
      return {
        ok: false,
        requestId,
        modelId: model.id,
        provider: model.provider,
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: Date.now() - startedAt,
        retriesUsed: 0,
        errorCode: 'invalid_endpoint',
        errorMessage: `Unsupported adapter type '${model.adapterType}'.`,
      };
    }

    const decryptedKey = this.store.getDecryptedModelApiKey(model.id);
    const maxRetries = IMMUTABLE_CORE_INVARIANTS.MAX_RETRIES_PER_MODEL;
    let retriesUsed = 0;
    let lastErrorCode: OneCoreErrorCode = 'upstream_error';
    let lastErrorMessage = 'Provider invocation failed';

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (req.signal?.aborted) {
        return {
          ok: false,
          requestId,
          modelId: model.id,
          provider: model.provider,
          content: '',
          tokensIn: 0,
          tokensOut: 0,
          ttftMs: 0,
          totalMs: Date.now() - startedAt,
          retriesUsed,
          errorCode: 'timeout',
          errorMessage: 'Request aborted by caller.',
        };
      }

      try {
        const res = await adapter.invoke(model, decryptedKey, { ...req, requestId });
        const totalMs = Math.max(1, Date.now() - startedAt);
        this.recordCircuitSuccess(model.id);
        this.store.recordModelCallTelemetry({
          modelId: model.id,
          ok: true,
          ttftMs: res.ttftMs,
          totalMs,
          tokensIn: res.tokensIn,
          tokensOut: res.tokensOut,
        });
        if (!req.isInternalBenchmark) {
          this.store.addUserQuotaTokens(req.callerUserId, model.id, res.tokensIn + res.tokensOut);
        }
        return {
          ok: true,
          requestId,
          modelId: model.id,
          provider: model.provider,
          content: res.content,
          tokensIn: res.tokensIn,
          tokensOut: res.tokensOut,
          ttftMs: res.ttftMs,
          totalMs,
          retriesUsed,
        };
      } catch (err) {
        const classified = classifyUpstreamError(err);
        lastErrorCode = classified.code;
        lastErrorMessage = classified.message;
        this.recordCircuitFailure(model.id, classified.code, classified.cooldownMs);

        if (!classified.retryable || attempt >= maxRetries) {
          break;
        }
        retriesUsed += 1;
        await sleep(Math.min(1200, 220 * Math.pow(2, attempt)));
      }
    }

    const totalMs = Math.max(1, Date.now() - startedAt);
    this.store.recordModelCallTelemetry({
      modelId: model.id,
      ok: false,
      ttftMs: 0,
      totalMs,
      tokensIn: 0,
      tokensOut: 0,
    });

    return {
      ok: false,
      requestId,
      modelId: model.id,
      provider: model.provider,
      content: '',
      tokensIn: 0,
      tokensOut: 0,
      ttftMs: 0,
      totalMs,
      retriesUsed,
      errorCode: lastErrorCode,
      errorMessage: lastErrorMessage,
    };
  }

  /**
   * Executes across an ordered list of candidate models with deterministic failover.
   */
  async invokeWithFailover(
    candidateModelIds: string[],
    baseReq: Omit<OneGateRequest, 'modelId'>,
  ): Promise<OneGateResponse & { failoverCount: number }> {
    const requestId = baseReq.requestId || `og_${crypto.randomBytes(6).toString('hex')}`;
    const maxCandidates = Math.min(candidateModelIds.length, IMMUTABLE_CORE_INVARIANTS.MAX_FAILOVER_ATTEMPTS);
    let lastRes: OneGateResponse | null = null;
    let failovers = 0;

    for (let i = 0; i < maxCandidates; i += 1) {
      const modelId = candidateModelIds[i];
      const res = await this.invokeModel({ ...baseReq, requestId, modelId });
      if (res.ok) {
        return { ...res, failoverCount: failovers };
      }
      lastRes = res;
      if (i < maxCandidates - 1) {
        failovers += 1;
      }
    }

    return {
      ...(lastRes || {
        ok: false,
        requestId,
        modelId: candidateModelIds[0] || 'none',
        provider: 'none',
        content: '',
        tokensIn: 0,
        tokensOut: 0,
        ttftMs: 0,
        totalMs: 0,
        retriesUsed: 0,
        errorCode: 'upstream_error' as OneCoreErrorCode,
        errorMessage: 'No eligible models available for invocation.',
      }),
      failoverCount: failovers,
    };
  }
}

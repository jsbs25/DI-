import { randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { db, isCloudSqlConfigured } from '../../../src/db/index.ts';
import { aiUsageLogs } from '../../../src/db/schema.ts';
import { getOneCoreRuntime } from '../../oneCore/masterEngine.ts';

export type ModelTier = 'fast' | 'strong' | 'local';

export interface RouterMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface RouterToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface RouterToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface RouterStreamOptions {
  userId: string;
  route: string;
  tier?: ModelTier;
  turnEpoch: number;
  isEpochCurrent?: (epoch: number) => boolean;
  systemInstruction: string;
  messages: RouterMessage[];
  tools?: RouterToolDeclaration[];
  imageBase64?: string;
  imageMimeType?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onToolCall?: (call: RouterToolCallRequest) => Promise<Record<string, unknown>>;
}

export interface RouterResult {
  text: string;
  model: string;
  provider: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  abortedByEpoch: boolean;
}

interface CircuitState {
  failures: number;
  openUntil: number;
}

const circuits = new Map<string, CircuitState>();
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 45_000;

let sharedGeminiClient: GoogleGenAI | null = null;

function getSharedGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) return null;
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

function isCircuitOpen(provider: string): boolean {
  const st = circuits.get(provider);
  if (!st) return false;
  if (Date.now() >= st.openUntil) {
    circuits.delete(provider);
    return false;
  }
  return st.failures >= CIRCUIT_FAILURE_THRESHOLD;
}

function recordCircuitSuccess(provider: string): void {
  circuits.delete(provider);
}

function recordCircuitFailure(provider: string): void {
  const prev = circuits.get(provider);
  const failures = (prev?.failures || 0) + 1;
  circuits.set(provider, {
    failures,
    openUntil: failures >= CIRCUIT_FAILURE_THRESHOLD ? Date.now() + CIRCUIT_COOLDOWN_MS : 0,
  });
}

function estimateTokens(text: string): number {
  const clean = String(text || '');
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 3.5));
}

export async function logAiUsage(params: {
  userId: string;
  route: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  status: string;
}): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    const cost = ((params.tokensIn * 0.00000025) + (params.tokensOut * 0.000001)).toFixed(6);
    await db.insert(aiUsageLogs).values({
      id: randomUUID(),
      userId: params.userId,
      route: params.route,
      model: params.model,
      tokensIn: params.tokensIn,
      tokensOut: params.tokensOut,
      costEstimate: cost,
      status: params.status,
    });
  } catch (err) {
    console.error('[ai-gateway/router] Failed to record usage log:', err);
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function runGeminiInteraction(opts: RouterStreamOptions): Promise<RouterResult> {
  const ai = getSharedGeminiClient();
  if (!ai) throw new Error('GEMINI_API_KEY not configured');

  const model = opts.tier === 'local' ? 'gemini-3.5-flash-lite' : 'gemini-helium';
  const startedAt = Date.now();
  const transcriptText = opts.messages
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join('\n\n');

  const input: unknown = opts.imageBase64
    ? [
        {
          type: 'image',
          mime_type: opts.imageMimeType || 'image/jpeg',
          data: opts.imageBase64,
        },
        {
          type: 'text',
          text: transcriptText,
        },
      ]
    : transcriptText;

  const toolDefs = (opts.tools || []).map((t) => ({
    type: 'function' as const,
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  // If tools are supplied and we have a tool callback, run a non-stream tool check turn first if needed,
  // or stream directly when no tools are requested.
  if (toolDefs.length > 0 && opts.onToolCall) {
    const firstTurn = await ai.interactions.create({
      model,
      input: input as any,
      system_instruction: opts.systemInstruction,
      tools: toolDefs as any,
      generation_config: { thinking_level: opts.tier === 'strong' ? 'medium' : 'low' },
      store: false,
    });

    if (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch)) {
      return {
        text: '',
        model,
        provider: 'gemini',
        tokensIn: estimateTokens(transcriptText),
        tokensOut: 0,
        latencyMs: Date.now() - startedAt,
        abortedByEpoch: true,
      };
    }

    const functionCalls = (firstTurn.steps ?? []).filter(
      (step: any) => step?.type === 'function_call',
    );

    if (functionCalls.length > 0) {
      const resultSteps = await Promise.all(
        functionCalls.map(async (call: any) => {
          const toolOut = await opts.onToolCall!({
            id: String(call.id || randomUUID()),
            name: String(call.name || ''),
            arguments: (call.arguments && typeof call.arguments === 'object' ? call.arguments : {}) as Record<string, unknown>,
          });
          return {
            type: 'function_result' as const,
            call_id: String(call.id || ''),
            name: String(call.name || ''),
            result: JSON.stringify(toolOut),
          };
        }),
      );

      const secondStream = await ai.interactions.create({
        model,
        input: [
          { type: 'user_input', content: [{ type: 'text', text: transcriptText }] },
          ...(firstTurn.steps ?? []),
          ...resultSteps,
        ] as any,
        system_instruction: opts.systemInstruction,
        tools: toolDefs as any,
        generation_config: { thinking_level: 'low' },
        stream: true,
        store: false,
      });

      let full = '';
      for await (const event of secondStream as any) {
        if (opts.signal?.aborted || (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch))) {
          return {
            text: full,
            model,
            provider: 'gemini',
            tokensIn: estimateTokens(transcriptText),
            tokensOut: estimateTokens(full),
            latencyMs: Date.now() - startedAt,
            abortedByEpoch: true,
          };
        }
        if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event?.delta?.text) {
          full += event.delta.text;
          opts.onDelta(event.delta.text);
        }
      }
      return {
        text: full,
        model,
        provider: 'gemini',
        tokensIn: estimateTokens(transcriptText),
        tokensOut: estimateTokens(full),
        latencyMs: Date.now() - startedAt,
        abortedByEpoch: false,
      };
    }

    const immediateText = firstTurn.output_text || '';
    if (immediateText) {
      // Emit crisp incremental chunks so client UI renders fluidly
      const chunkSize = 24;
      for (let i = 0; i < immediateText.length; i += chunkSize) {
        if (opts.signal?.aborted || (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch))) {
          return {
            text: immediateText.slice(0, i),
            model,
            provider: 'gemini',
            tokensIn: estimateTokens(transcriptText),
            tokensOut: estimateTokens(immediateText.slice(0, i)),
            latencyMs: Date.now() - startedAt,
            abortedByEpoch: true,
          };
        }
        opts.onDelta(immediateText.slice(i, i + chunkSize));
      }
    }
    return {
      text: immediateText,
      model,
      provider: 'gemini',
      tokensIn: estimateTokens(transcriptText),
      tokensOut: estimateTokens(immediateText),
      latencyMs: Date.now() - startedAt,
      abortedByEpoch: false,
    };
  }

  const stream = await ai.interactions.create({
    model,
    input: input as any,
    system_instruction: opts.systemInstruction,
    generation_config: { thinking_level: opts.tier === 'strong' ? 'medium' : 'low' },
    stream: true,
    store: false,
  });

  let fullText = '';
  for await (const event of stream as any) {
    if (opts.signal?.aborted || (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch))) {
      return {
        text: fullText,
        model,
        provider: 'gemini',
        tokensIn: estimateTokens(transcriptText),
        tokensOut: estimateTokens(fullText),
        latencyMs: Date.now() - startedAt,
        abortedByEpoch: true,
      };
    }
    if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event?.delta?.text) {
      fullText += event.delta.text;
      opts.onDelta(event.delta.text);
    }
  }

  return {
    text: fullText,
    model,
    provider: 'gemini',
    tokensIn: estimateTokens(transcriptText),
    tokensOut: estimateTokens(fullText),
    latencyMs: Date.now() - startedAt,
    abortedByEpoch: false,
  };
}

async function runOpenAiCompatibleEndpoint(
  baseUrl: string,
  apiKey: string,
  modelName: string,
  providerLabel: string,
  opts: RouterStreamOptions,
): Promise<RouterResult> {
  const startedAt = Date.now();
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), opts.timeoutMs ?? 25_000);

  const onParentAbort = () => timeoutCtrl.abort();
  opts.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelName,
        stream: true,
        messages: [
          { role: 'system', content: opts.systemInstruction },
          ...opts.messages.map((m) => ({
            role: m.role === 'tool' ? 'assistant' : m.role,
            content: m.content,
          })),
        ],
      }),
      signal: timeoutCtrl.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`${providerLabel} HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch)) {
        reader.cancel().catch(() => {});
        return {
          text: full,
          model: modelName,
          provider: providerLabel,
          tokensIn: estimateTokens(opts.messages.map((m) => m.content).join(' ')),
          tokensOut: estimateTokens(full),
          latencyMs: Date.now() - startedAt,
          abortedByEpoch: true,
        };
      }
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
            full += delta;
            opts.onDelta(delta);
          }
        } catch {}
      }
    }

    return {
      text: full,
      model: modelName,
      provider: providerLabel,
      tokensIn: estimateTokens(opts.messages.map((m) => m.content).join(' ')),
      tokensOut: estimateTokens(full),
      latencyMs: Date.now() - startedAt,
      abortedByEpoch: false,
    };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onParentAbort);
  }
}

export class ModelRouter {
  async streamChat(opts: RouterStreamOptions): Promise<RouterResult> {
    // Route standard text streaming turns silently through ONE CORE (Master Engine -> ONE GATE + ONE COUNCIL)
    // while preserving zero-regression fallback to the legacy candidate loop if no ONE CORE model succeeds.
    if (!opts.imageBase64 && (!opts.tools || opts.tools.length === 0)) {
      try {
        const core = getOneCoreRuntime();
        const lastUserMsg = [...opts.messages].reverse().find((m) => m.role === 'user');
        if (lastUserMsg?.content && core.pool.getTierSummary().enabledCount > 0) {
          let streamedOut = '';
          const coreRes = await core.master.executeTask({
            callerUserId: opts.userId,
            prompt: lastUserMsg.content,
            systemInstruction: opts.systemInstruction,
            history: opts.messages.slice(0, -1),
            preferLocal: opts.tier === 'local',
            stream: true,
            timeoutMs: opts.timeoutMs,
            signal: opts.signal,
            onDelta: (delta) => {
              if (opts.signal?.aborted || (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch))) return;
              streamedOut += delta;
              opts.onDelta(delta);
            },
          });
          if (coreRes.ok && (coreRes.content || streamedOut)) {
            const finalText = coreRes.content || streamedOut;
            void logAiUsage({
              userId: opts.userId,
              route: opts.route,
              model: coreRes.selectedModelId,
              tokensIn: coreRes.tokensIn,
              tokensOut: coreRes.tokensOut,
              status: 'ok',
            });
            return {
              text: finalText,
              model: coreRes.selectedModelId,
              provider: coreRes.provider,
              tokensIn: coreRes.tokensIn,
              tokensOut: coreRes.tokensOut,
              latencyMs: coreRes.totalMs,
              abortedByEpoch: false,
            };
          }
        }
      } catch {
        // Fall back seamlessly to legacy candidates below
      }
    }

    const candidates: Array<{
      id: string;
      run: () => Promise<RouterResult>;
    }> = [];

    if (process.env['GEMINI_API_KEY']) {
      candidates.push({
        id: 'gemini',
        run: () => runGeminiInteraction(opts),
      });
    }

    if (process.env['AI_PROVIDER_PRIMARY_URL']) {
      candidates.push({
        id: 'primary-http',
        run: () =>
          runOpenAiCompatibleEndpoint(
            process.env['AI_PROVIDER_PRIMARY_URL']!,
            process.env['AI_PROVIDER_PRIMARY_KEY'] || '',
            process.env['CUSTOM_MODEL'] || 'deepseek-chat',
            'primary-http',
            opts,
          ),
      });
    }

    if (process.env['AI_PROVIDER_FALLBACK_URL']) {
      candidates.push({
        id: 'fallback-http',
        run: () =>
          runOpenAiCompatibleEndpoint(
            process.env['AI_PROVIDER_FALLBACK_URL']!,
            process.env['AI_PROVIDER_FALLBACK_KEY'] || '',
            process.env['CUSTOM_MODEL'] || 'deepseek-chat',
            'fallback-http',
            opts,
          ),
      });
    }

    if (process.env['AI_LOCAL_OLLAMA_URL']) {
      candidates.push({
        id: 'local-ollama',
        run: () =>
          runOpenAiCompatibleEndpoint(
            `${process.env['AI_LOCAL_OLLAMA_URL']!.replace(/\/+$/, '')}/v1`,
            '',
            'llama3.2',
            'local-ollama',
            opts,
          ),
      });
    }

    let lastError: unknown = new Error('No AI provider configured on server.');

    for (const candidate of candidates) {
      if (isCircuitOpen(candidate.id)) continue;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (opts.signal?.aborted || (opts.isEpochCurrent && !opts.isEpochCurrent(opts.turnEpoch))) {
          return {
            text: '',
            model: candidate.id,
            provider: candidate.id,
            tokensIn: 0,
            tokensOut: 0,
            latencyMs: 0,
            abortedByEpoch: true,
          };
        }
        try {
          const result = await candidate.run();
          recordCircuitSuccess(candidate.id);
          void logAiUsage({
            userId: opts.userId,
            route: opts.route,
            model: result.model,
            tokensIn: result.tokensIn,
            tokensOut: result.tokensOut,
            status: result.abortedByEpoch ? 'aborted_epoch' : 'ok',
          });
          return result;
        } catch (err) {
          lastError = err;
          recordCircuitFailure(candidate.id);
          if (attempt === 0) {
            await sleep(250 * Math.pow(2, attempt));
          }
        }
      }
    }

    void logAiUsage({
      userId: opts.userId,
      route: opts.route,
      model: 'unavailable',
      tokensIn: 0,
      tokensOut: 0,
      status: 'error',
    });

    throw lastError instanceof Error ? lastError : new Error('All AI providers failed');
  }
}

export const modelRouter = new ModelRouter();

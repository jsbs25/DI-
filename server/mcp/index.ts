/**
 * ONE AUTONOMOUS RUNTIME · M3 Standard MCP Tool Layer & Unified Streaming Protocol
 *
 * Exposes ONE's 60+ unified ToolRegistry descriptors as standard JSON-RPC 2.0
 * Model Context Protocol (MCP) tools (`initialize`, `tools/list`, `tools/call`),
 * enforces strict schema validation + Sentinel confirmation gates for high-risk
 * writes, sanitizes external tool outputs against prompt injection, and provides
 * an SSRF-guarded generic HTTP JSON-RPC MCP client for plugging in external
 * MCP tool servers without duplicate glue code.
 */
import {
  getToolDef,
  listUnifiedToolCatalog,
  validateToolCallByName,
  type ToolCategory,
  type ToolChannel,
  type ToolJsonSchema,
  type UnifiedToolDescriptor,
} from '../ai/toolRegistry.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';
import { sanitizeUntrustedPageText } from '../agentBrowser/perception.ts';

export const MCP_PROTOCOL_VERSION = '2024-11-05';

export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
  requiresConfirm: boolean;
  category: ToolCategory;
  sideEffect: UnifiedToolDescriptor['permissions']['sideEffect'];
  available: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolJsonSchema;
  annotations: McpToolAnnotations;
}

export interface McpJsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: Record<string, unknown>;
  };
}

export interface McpCallContext {
  userId: string;
  isBoss?: boolean;
  confirmed?: boolean;
  channel?: ToolChannel;
  executeTool?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
}

/**
 * Canonical streaming event envelope shared across chat, voice, browser,
 * MCP tool execution, and persistent memory recall.
 */
export type UnifiedAgentStreamEvent =
  | { type: 'status'; taskId?: string; phase: string; message: string; ts: number }
  | { type: 'delta'; taskId?: string; text: string; ts: number }
  | { type: 'tool_start'; taskId?: string; callId: string; tool: string; argsPreview?: string; ts: number }
  | { type: 'tool_result'; taskId?: string; callId: string; tool: string; ok: boolean; summary: string; ts: number }
  | { type: 'browser_step'; taskId?: string; runId: string; step: number; phase: string; url: string; ts: number }
  | { type: 'confirm_required'; taskId?: string; tool: string; reason: string; riskLevel: 'medium' | 'high'; ts: number }
  | { type: 'memory_cited'; taskId?: string; factId: string; source: string; excerpt: string; ts: number }
  | { type: 'done'; taskId?: string; summary?: string; ts: number }
  | { type: 'error'; taskId?: string; code: string; message: string; ts: number };

export function formatUnifiedSseEvent(ev: UnifiedAgentStreamEvent): string {
  return `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
}

export function descriptorToMcpTool(d: UnifiedToolDescriptor): McpToolDefinition {
  const isRead = d.permissions.sideEffect === 'read';
  const isExternal = d.permissions.sideEffect === 'external';
  return {
    name: d.name,
    description: d.description,
    inputSchema: d.inputSchema || { type: 'object', properties: {} },
    annotations: {
      title: d.id || d.name,
      readOnlyHint: isRead,
      destructiveHint: d.permissions.requiresConfirm || (!isRead && d.permissions.sideEffect === 'write'),
      idempotentHint: isRead,
      openWorldHint: isExternal || d.category === 'browser' || d.category === 'research',
      requiresConfirm: d.permissions.requiresConfirm,
      category: d.category,
      sideEffect: d.permissions.sideEffect,
      available: d.availability.available,
    },
  };
}

export function listMcpTools(opts?: {
  channel?: ToolChannel;
  category?: ToolCategory;
  onlyAvailable?: boolean;
  includeBossOnly?: boolean;
}): McpToolDefinition[] {
  const catalog = listUnifiedToolCatalog({
    channel: opts?.channel,
    category: opts?.category,
    onlyAvailable: opts?.onlyAvailable,
  });
  return catalog
    // MCP is a server execution surface. Browser/device/client-only actions must not be
    // advertised as callable server tools; those remain available through their native client channel.
    .filter((d) => d.executor === 'server')
    .filter((d) => opts?.includeBossOnly || !d.permissions.bossOnly)
    .map(descriptorToMcpTool);
}

/**
 * Standard JSON-RPC 2.0 MCP Server handler backed by ONE's ToolRegistry.
 */
export async function handleMcpJsonRpc(
  req: McpJsonRpcRequest,
  ctx: McpCallContext,
): Promise<McpJsonRpcResponse> {
  const id = req?.id ?? null;
  if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  switch (req.method) {
    case 'initialize': {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'one-autonomous-mcp',
            version: '1.0.0',
          },
        },
      };
    }

    case 'ping': {
      return { jsonrpc: '2.0', id, result: { ok: true, ts: Date.now() } };
    }

    case 'tools/list': {
      const params = req.params || {};
      const channel = params.channel === 'voice' || params.channel === 'text' ? params.channel : undefined;
      const category = typeof params.category === 'string' ? (params.category as ToolCategory) : undefined;
      const onlyAvailable = params.onlyAvailable === true;
      const tools = listMcpTools({
        channel,
        category,
        onlyAvailable,
        includeBossOnly: Boolean(ctx.isBoss),
      });
      return {
        jsonrpc: '2.0',
        id,
        result: { tools, count: tools.length },
      };
    }

    case 'tools/call': {
      const params = req.params || {};
      const name = typeof params.name === 'string' ? params.name.trim() : '';
      const rawArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (!name) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing required parameter: name' },
        };
      }

      const def = getToolDef(name);
      if (!def || !def.enabled) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown or disabled MCP tool: ${name}` },
        };
      }

      if ((def.bossOnly || def.name === 'github_write') && !ctx.isBoss) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32003, message: 'Forbidden: tool requires elevated owner permission' },
        };
      }

      const validation = validateToolCallByName(name, rawArgs);
      if (!validation.ok) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Invalid tool arguments: ${validation.errors.join(', ')}`,
            data: { errors: validation.errors },
          },
        };
      }

      const needsConfirm =
        Boolean(def.requiresConfirm) ||
        (typeof def.requiresConfirmFor === 'function' && def.requiresConfirmFor(rawArgs));
      if (needsConfirm && !ctx.confirmed) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32004,
            message: `Confirmation required before executing ${name}`,
            data: {
              confirmRequired: true,
              tool: name,
              sideEffect: def.sideEffect,
            },
          },
        };
      }

      // Never report validation as execution. A missing runtime executor is an explicit error.
      if (!ctx.executeTool) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32005,
            message: `No server-side executor is configured for MCP tool: ${name}`,
            data: { tool: name, executionStarted: false },
          },
        };
      }

      if (def.executor !== 'server') {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32006,
            message: `MCP cannot execute client-side tool: ${name}`,
            data: { tool: name, executor: def.executor, executionStarted: false },
          },
        };
      }

      if (ctx.executeTool) {
        try {
          const rawResult = await ctx.executeTool(name, rawArgs);
          const serialized = sanitizeUntrustedPageText(JSON.stringify(rawResult)).clean.slice(0, 16000);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: serialized }],
              isError: rawResult?.ok === false,
              structuredContent: rawResult,
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : 'Tool execution failed',
            },
          };
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: true,
                validated: true,
                tool: name,
                executor: def.executor,
                sideEffect: def.sideEffect,
              }),
            },
          ],
          isError: false,
        },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unsupported MCP method: ${req.method}` },
      };
  }
}

/**
 * Generic SSRF-guarded HTTP JSON-RPC 2.0 MCP client so external MCP servers
 * can be invoked with strict URL safety, timeout, and output sanitization.
 */
export async function callExternalMcpTool(opts: {
  serverUrl: string;
  toolName: string;
  args?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeoutMs?: number;
}): Promise<{ ok: boolean; text: string; raw?: unknown; error?: string }> {
  try {
    await assertSafePublicUrl(opts.serverUrl);
  } catch (err) {
    return {
      ok: false,
      text: '',
      error: `SSRF blocked: ${err instanceof Error ? err.message : 'unsafe_url'}`,
    };
  }

  const timeoutMs = Math.max(1500, Math.min(20000, opts.timeoutMs ?? 12000));
  const payload = {
    jsonrpc: '2.0',
    id: `ext_${Date.now().toString(36)}`,
    method: 'tools/call',
    params: {
      name: opts.toolName,
      arguments: opts.args || {},
    },
  };

  try {
    const res = await fetch(opts.serverUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(opts.headers || {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return { ok: false, text: '', error: `External MCP HTTP ${res.status}` };
    }

    const data = (await res.json()) as McpJsonRpcResponse;
    if (data.error) {
      return { ok: false, text: '', error: data.error.message || 'External MCP error', raw: data };
    }

    const text = sanitizeUntrustedPageText(JSON.stringify(data.result ?? {})).clean.slice(0, 16000);
    return { ok: true, text, raw: data.result };
  } catch (err) {
    return {
      ok: false,
      text: '',
      error: err instanceof Error ? err.message : 'External MCP network error',
    };
  }
}

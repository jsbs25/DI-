/**
 * ONE Sovereign AI — Frontend Shared Types & SSE Client Helpers
 */
import { apiUrl } from '../../../apiBase.ts';
import { aiMemoryTokenHeaders, getAiProfileKey } from '../../../utils/aiProfile.ts';

export type SovereignMode = 'auto' | 'think' | 'research' | 'sandbox' | 'ecosystem';
export type EnginePreference = 'auto' | 'gemini' | 'own_gateway';
export type ArtifactKind = 'html' | 'svg' | 'mermaid' | 'code' | 'markdown_report' | 'quiz';
export type MemoryCategory = 'preference' | 'fact' | 'project' | 'learning' | 'workflow';
export type SkillStatus = 'active' | 'proposed' | 'disabled';

export interface ExecutionStep {
  id: string;
  kind: 'route' | 'thought' | 'search' | 'url_read' | 'code' | 'tool' | 'mcp' | 'research' | 'approval' | 'evolution';
  title: string;
  status: 'running' | 'done' | 'waiting_approval' | 'error';
  detail?: string;
  inputPreview?: string;
  outputPreview?: string;
  startedAt: number;
  endedAt?: number;
}

export interface CitationSource {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface ResearchPlan {
  id: string;
  topic: string;
  objective: string;
  angles: string[];
  deliverableFormat: string;
  approved: boolean;
  executed?: boolean;
}

export interface PendingApproval {
  id: string;
  sessionId: string;
  messageId: string;
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel: 'medium' | 'high';
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  interactionId: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface SovereignSession {
  id: string;
  title: string;
  mode: SovereignMode;
  enginePref: EnginePreference;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SovereignMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  thoughtSummary: string;
  steps: ExecutionStep[];
  sources: CitationSource[];
  artifactIds: string[];
  pendingApproval: PendingApproval | null;
  researchPlan: ResearchPlan | null;
  routeMeta: {
    mode?: string;
    engine?: string;
    model?: string;
    thinkingLevel?: string;
    durationMs?: number;
    matchedSkills?: string[];
    recalledMemoriesCount?: number;
  } | null;
  createdAt: number;
  isStreaming?: boolean;
  errorText?: string;
}

export interface SovereignArtifact {
  id: string;
  sessionId: string;
  groupId: string;
  version: number;
  kind: ArtifactKind;
  title: string;
  language: string;
  content: string;
  createdAt: number;
}

export interface SovereignMemory {
  id: string;
  category: MemoryCategory;
  summary: string;
  keywords: string;
  confidence: number;
  enabled: boolean;
  timesRecalled: number;
  createdAt: number;
  updatedAt: number;
}

export interface SovereignSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  triggerHint: string;
  systemDirective: string;
  tools: string[];
  requiresApproval: boolean;
  status: SkillStatus;
  usageCount: number;
  isBuiltin: boolean;
}

export interface SovereignMcpServer {
  id: string;
  name: string;
  url: string;
  authHeaderName: string;
  hasAuthSecret: boolean;
  enabled: boolean;
  tools: Array<{ name: string; description?: string }>;
  createdAt: number;
}

export interface SovereignBackgroundTask {
  id: string;
  userId: string;
  title: string;
  prompt: string;
  kind: string;
  payload: Record<string, unknown> | null;
  status: 'queued' | 'running' | 'paused' | 'waiting_confirm' | 'succeeded' | 'failed' | 'cancelled';
  priority: number;
  attempts: number;
  maxAttempts: number;
  runAfter: number;
  leaseOwner: string | null;
  leaseExpiresAt: number | null;
  heartbeatAt: number | null;
  result: unknown;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface SovereignBackgroundTaskLog {
  id: string;
  taskId: string;
  ts: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  data: unknown;
}

export interface EnginesSnapshot {
  geminiReady: boolean;
  ownModels: Array<{ id: string; name: string; provider: string; status: string }>;
}

export interface DraftAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  base64Data?: string;
  textContent?: string;
  previewUrl?: string;
}

export function buildSovereignHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'X-Requested-With': 'XMLHttpRequest',
    'X-One-Profile-Key': getAiProfileKey(),
    ...aiMemoryTokenHeaders(),
    ...(extra || {}),
  };
}

export async function sovereignJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    credentials: 'include',
    ...init,
    headers: buildSovereignHeaders({
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...((init?.headers as Record<string, string>) || {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof (data as any)?.error === 'string' ? (data as any).error : `HTTP ${res.status}`);
  }
  return data as T;
}

export async function streamSovereignSse(
  path: string,
  payload: Record<string, unknown>,
  onEvent: (event: Record<string, any>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(apiUrl(path), {
    method: 'POST',
    credentials: 'include',
    headers: buildSovereignHeaders({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(typeof (errBody as any)?.error === 'string' ? (errBody as any).error : `请求失败 (${res.status})`);
  }
  if (!res.body) {
    throw new Error('服务端未返回流式响应');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushChunk = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let dataStr = '';
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataStr += line.slice(5).trim();
      }
    }
    if (!dataStr) return;
    try {
      const parsed = JSON.parse(dataStr);
      if (parsed && typeof parsed === 'object') onEvent(parsed);
    } catch {
      // ignore malformed SSE fragment
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const block = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (block) flushChunk(block);
      idx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) flushChunk(buffer.trim());
}

export const MODE_META: Record<SovereignMode, { label: string; short: string; hint: string }> = {
  auto: { label: '自动智枢', short: '自动', hint: '零延迟意图校准，自动匹配推理深度与工具链' },
  think: { label: '深度推演', short: '深思', hint: '极限思维深度（xhigh），第一性原理拆解与验证' },
  research: { label: '深度研究', short: '深研', hint: '协同研究规划 + 多信源实时检索 + 可信引用研报' },
  sandbox: { label: '沙盒工坊', short: '沙盒', hint: '代码运行验证 + 交互式 HTML / SVG / 图表画布' },
  ecosystem: { label: '站内生态', short: '生态', hint: '跨库调阅图书馆、FSRS 词卡、翻译与 MCP 插件' },
};

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: '偏好',
  fact: '事实',
  project: '项目',
  learning: '学习',
  workflow: '工作流',
};

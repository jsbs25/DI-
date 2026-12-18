import { apiUrl } from '../../apiBase.ts';
import { aiMemoryTokenHeaders } from '../../utils/aiProfile.ts';

/**
 * ONE AI 自主智能体工作台 —— 前端接口层。
 *
 * 后端由独立子任务实现，接口可能尚不存在。所有请求都返回统一结果，
 * 调用方按 status 优雅降级：404/501 显示「未启用」，其它错误显示重试，
 * 绝不白屏。不记录任何密钥，只称 ONE AI。
 */

export interface AgentApiResult<T = any> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

async function agentFetch<T = any>(path: string, init?: RequestInit): Promise<AgentApiResult<T>> {
  try {
    const res = await fetch(apiUrl(path), {
      credentials: 'include',
      ...init,
      headers: {
        ...aiMemoryTokenHeaders(),
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
    });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg =
        (data && typeof data === 'object' && (data.error || data.message)) ||
        `HTTP ${res.status}`;
      return { ok: false, status: res.status, data, error: String(msg) };
    }
    return { ok: true, status: res.status, data, error: null };
  } catch (err: any) {
    return { ok: false, status: 0, data: null, error: err?.message || '网络请求失败' };
  }
}

/** 后端未上线 / 开关关闭时的典型状态码：界面显示「未启用」而不是报错。 */
export function isNotEnabledStatus(status: number): boolean {
  return status === 404 || status === 501;
}

/** 从各种可能的返回形状里取出数组（容忍后端字段差异）。 */
export function pickArray(data: any, keys: string[]): any[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const k of keys) {
      if (Array.isArray(data[k])) return data[k];
    }
  }
  return [];
}

/** 从各种可能的返回形状里取出对象。 */
export function pickObject(data: any, keys: string[]): any {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const k of keys) {
      if (data[k] && typeof data[k] === 'object') return data[k];
    }
    return data;
  }
  return {};
}

// ── Runtime：后台任务引擎 ─────────────────────────────────────────────

export function getRuntimeHealth() {
  return agentFetch('/api/agent-runtime/health');
}

export function listRuntimeTasks() {
  return agentFetch('/api/agent-runtime/tasks');
}

export interface CreateRuntimeTaskInput {
  title: string;
  prompt: string;
  kind: string;
  /** 后端为数字优先级（越大越先做，默认 0）。 */
  priority: number;
}

export function createRuntimeTask(input: CreateRuntimeTaskInput) {
  return agentFetch('/api/agent-runtime/tasks', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export type RuntimeTaskAction = 'pause' | 'resume' | 'cancel' | 'retry';

export function runtimeTaskAction(id: string, action: RuntimeTaskAction) {
  return agentFetch(`/api/agent-runtime/tasks/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function getRuntimeTask(id: string) {
  return agentFetch(`/api/agent-runtime/tasks/${encodeURIComponent(id)}`);
}

export function listRuntimeSchedules() {
  return agentFetch('/api/agent-runtime/schedules');
}

export interface CreateScheduleInput {
  name: string;
  kind: 'once' | 'interval' | 'cron';
  /** once: { at: 毫秒时间戳 }；interval: { everyMs }；cron: { expr } */
  spec: { at?: number; everyMs?: number; expr?: string };
  taskTemplate: { title?: string; prompt: string; kind?: string };
}

export function createRuntimeSchedule(input: CreateScheduleInput) {
  return agentFetch('/api/agent-runtime/schedules', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function deleteRuntimeSchedule(id: string) {
  return agentFetch(`/api/agent-runtime/schedules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listRuntimeNotifications() {
  return agentFetch('/api/agent-runtime/notifications');
}

export function markNotificationRead(id: string) {
  return agentFetch(`/api/agent-runtime/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// ── Orchestrator：子智能体协作 ────────────────────────────────────────

export function listOrchestratorRoles() {
  return agentFetch('/api/agent-orchestrator/roles');
}

export function listOrchestratorRuns() {
  return agentFetch('/api/agent-orchestrator/runs');
}

export function getOrchestratorRun(id: string) {
  return agentFetch(`/api/agent-orchestrator/runs/${encodeURIComponent(id)}`);
}

export interface RunOrchestratorInput {
  goal: string;
  sessionId?: string;
  lang?: string;
  maxSubtasks?: number;
  /** 前端预生成 runId：并行轮询 getOrchestratorRun(runId) 看子任务进度 */
  runId?: string;
}

export function runOrchestratorTask(input: RunOrchestratorInput) {
  return agentFetch('/api/agent-orchestrator/run', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// ── Browser：浏览器操作 ───────────────────────────────────────────────

export function getBrowserCapabilities() {
  return agentFetch('/api/agent-browser/capabilities');
}

export function listBrowserTasks() {
  return agentFetch('/api/agent-browser/tasks');
}

export function captureBrowserScreenshot(url: string) {
  return agentFetch('/api/agent-browser/screenshot', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

// ── Workspace：云端工作空间 ───────────────────────────────────────────

export function listWorkspaceFiles(path = '', recursive = false) {
  const qs = new URLSearchParams();
  if (path) qs.set('path', path);
  if (recursive) qs.set('recursive', '1');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return agentFetch(`/api/agent-workspace/files${suffix}`);
}

export function readWorkspaceFile(path: string) {
  return agentFetch(`/api/agent-workspace/file?path=${encodeURIComponent(path)}`);
}

export function writeWorkspaceFile(path: string, content: string) {
  return agentFetch('/api/agent-workspace/file', {
    method: 'PUT',
    body: JSON.stringify({ path, content }),
  });
}

export function deleteWorkspaceFile(path: string) {
  return agentFetch(`/api/agent-workspace/file?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
  });
}

export function runWorkspaceCommand(cmd: string, args: string[] = [], timeoutMs = 30000) {
  return agentFetch('/api/agent-workspace/run', {
    method: 'POST',
    body: JSON.stringify({ cmd, args, timeoutMs }),
  });
}

export function getWorkspaceUsage() {
  return agentFetch('/api/agent-workspace/usage');
}

export function listWorkspaceJobs() {
  return agentFetch('/api/agent-workspace/jobs');
}

// ── Memory：长期记忆 ──────────────────────────────────────────────────

export function listAgentMemories(params?: { q?: string; category?: string; status?: string }) {
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.category) qs.set('category', params.category);
  if (params?.status) qs.set('status', params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return agentFetch(`/api/agent-memory/list${suffix}`);
}

export function getAgentMemoryStatus() {
  return agentFetch('/api/agent-memory/status');
}

export function updateAgentMemory(
  id: string,
  patch: { summary?: string; category?: string; importance?: number; status?: string }
) {
  return agentFetch(`/api/agent-memory/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteAgentMemory(id: string) {
  return agentFetch(`/api/agent-memory/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listAgentPlaybooks() {
  return agentFetch('/api/agent-playbooks');
}

export function setAgentPlaybookEnabled(id: string, enabled: boolean) {
  return agentFetch(`/api/agent-playbooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

export function deleteAgentPlaybook(id: string) {
  return agentFetch(`/api/agent-playbooks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function dedupAgentMemories(dryRun = true) {
  return agentFetch('/api/agent-memory/dedup', {
    method: 'POST',
    body: JSON.stringify({ dryRun }),
  });
}

export function exportAgentMemories() {
  return agentFetch('/api/agent-memory/export');
}

// ── Security / Tools：安全与工具 ──────────────────────────────────────

export function getSecurityStatus() {
  return agentFetch('/api/agent-security/status');
}

export function getSecurityMatrix() {
  return agentFetch('/api/agent-security/matrix');
}

export function getSecurityAudit(pageSize = 50) {
  return agentFetch(`/api/agent-security/audit?pageSize=${pageSize}`);
}

export function setEmergencyStop(on: boolean) {
  return agentFetch('/api/agent-security/emergency-stop', {
    method: 'POST',
    body: JSON.stringify({ on }),
  });
}

export function getToolsHealth() {
  return agentFetch('/api/agent-tools/health');
}

export function getToolsCatalog() {
  return agentFetch('/api/agent-tools/catalog');
}

// ── Developer：自主开发 ───────────────────────────────────────────────

export function listDeveloperRuns() {
  return agentFetch('/api/agent-developer/runs');
}

// ── Learning Loop：图书馆 ↔ 语言中心 ↔ AI 中心学习闭环 ────────────────

export function getLearningLoopSummary() {
  return agentFetch('/api/learning-loop/summary');
}

export function generateLearningReviewPapers(count = 3, lang: 'zh' | 'en' = 'zh') {
  return agentFetch('/api/learning-loop/papers/generate', {
    method: 'POST',
    body: JSON.stringify({ count, lang }),
  });
}

export function submitLearningReviewPaper(paperId: string, answers: Record<string, string>) {
  return agentFetch(`/api/learning-loop/papers/${encodeURIComponent(paperId)}/submit`, {
    method: 'POST',
    body: JSON.stringify({ answers }),
  });
}

export function updateLearningQuizSchedule(patch: {
  enabled?: boolean;
  cadence?: 'daily' | 'every_2_days' | 'every_3_days' | 'weekly';
  hourOfDay?: number;
  papersPerBatch?: number;
}) {
  return agentFetch('/api/learning-loop/schedule', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

// ── Muse State：专属微应用 Spaces 与多线程会话服务端持久化 ─────────────

export function listMuseSpaces() {
  return agentFetch('/api/muse/spaces');
}

export function saveMuseSpaceBackend(space: {
  id: string;
  title: string;
  subtitle?: string;
  prompt?: string;
  mode?: string;
  kind?: 'app' | 'routine';
  html?: string;
  pinned?: boolean;
  builtIn?: boolean;
}) {
  return agentFetch(`/api/muse/spaces/${encodeURIComponent(space.id)}`, {
    method: 'PUT',
    body: JSON.stringify(space),
  });
}

export function deleteMuseSpaceBackend(id: string) {
  return agentFetch(`/api/muse/spaces/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function generateMuseSpaceBackend(input: {
  prompt: string;
  title?: string;
  spaceId?: string;
  previousHtml?: string;
  lang?: 'zh' | 'en';
}) {
  return agentFetch('/api/muse/spaces/generate', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function listMuseThreads() {
  return agentFetch('/api/muse/threads');
}

export function upsertMuseThreadBackend(thread: {
  id: string;
  title?: string;
  preview?: string;
  mode?: string;
  pinned?: boolean;
  messages?: unknown[];
  createdAt?: number;
  updatedAt?: number;
}) {
  return agentFetch(`/api/muse/threads/${encodeURIComponent(thread.id)}`, {
    method: 'PUT',
    body: JSON.stringify(thread),
  });
}

export function deleteMuseThreadBackend(id: string) {
  return agentFetch(`/api/muse/threads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}


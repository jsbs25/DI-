import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { AgentRunInput, AgentRunResult, ExtraServerToolHandler } from '../ai/agentExecutor.ts';
import type { VoiceToolContext } from '../ai/toolExecutor.ts';
import { getTierPolicy } from '../oneAi/quotaAndSecurity.ts';
import { isTextToolsEnabled } from '../ai/reasoningEngine.ts';
import { fetchAndExtract } from '../webFetcher.ts';
import type { SovereignPlanStep } from './cognitivePlanner.ts';
import type { SovereignPrincipal } from './types.ts';
import { DEFAULT_GITHUB_REPO } from '../agentDeveloper/githubFlow.ts';

export type SovereignAgentEvidenceType = 'agent_output' | 'tool_output' | 'source_citation';

export interface SovereignAgentEvidence {
  summary: string;
  evidenceType: SovereignAgentEvidenceType;
  verified: boolean;
  artifacts: string[];
  confidence: number;
}

export interface SovereignAgentStepInput {
  taskId: string;
  sessionId: string;
  principal: SovereignPrincipal;
  step: SovereignPlanStep;
  goal: string;
  enableLiveWeb?: boolean;
  lang?: 'zh' | 'en';
  signal?: AbortSignal;
  onEvent?: (event: { step: number; tool?: string; status: string; label?: string }) => void;
}

export type SovereignAgentRunner = (input: AgentRunInput) => Promise<AgentRunResult>;
export type SafeAgentServerToolExecutor = (
  args: Record<string, unknown>,
  ctx: VoiceToolContext,
) => Promise<Record<string, unknown> | null>;

/**
 * Personal workspace writes are append-only from the Sovereign bridge.
 * Existing files are never silently overwritten, even though the underlying
 * create_file tool supports replacing a same-name file.
 */
export function createOwnerRepositoryReadHandler(
  execute: SafeAgentServerToolExecutor,
  allowedRepository = DEFAULT_GITHUB_REPO,
): ExtraServerToolHandler {
  return async (args, ctx) => {
    const requestedRepository = String(args.repo || '').trim();
    if (requestedRepository !== allowedRepository) {
      return {
        ok: false,
        error: `Sovereign sub-agents may only read the owner's configured project repository (${allowedRepository}); access to other repositories is blocked.`,
      };
    }
    const action = String(args.action || 'repo').trim().toLowerCase();
    if (!['repo', 'commits', 'prs', 'file'].includes(action)) {
      return { ok: false, error: 'Unsupported read-only repository action.' };
    }
    const result = await execute(args, ctx);
    return result || { ok: false, error: 'The GitHub read-only executor returned no receipt.' };
  };
}

export function createNoOverwriteWorkspaceFileHandler(
  execute: SafeAgentServerToolExecutor,
  exists: (filePath: string) => boolean = fs.existsSync,
): ExtraServerToolHandler {
  return async (args, ctx) => {
    const name = String(args.name || '').trim();
    if (
      !name ||
      name.length > 120 ||
      name !== path.basename(name) ||
      name.includes('/') ||
      name.includes('\\') ||
      name.startsWith('.') ||
      /\.env(?:\.|$)/i.test(name)
    ) {
      return { ok: false, error: "Only a new, plain filename in the current user's private workspace is allowed." };
    }

    const scopeId = ctx.authUserId
      ? `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
      : (() => {
          const profileKey = String(ctx.urlProfileKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
          return profileKey.length >= 8 ? (profileKey.startsWith('anon_') ? profileKey : `anon_${profileKey}`) : '';
        })();
    if (!scopeId) return { ok: false, error: 'No private workspace scope is available for this session.' };

    const root = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = path.resolve(root, name);
    if (!target.startsWith(`${root}${path.sep}`)) {
      return { ok: false, error: 'The requested file path is outside the private workspace.' };
    }
    if (exists(target)) {
      return { ok: false, error: 'That file already exists. Choose a new filename; existing workspace files are never overwritten by this bridge.' };
    }

    // The underlying create_file handler uses an atomic wx write when this private
    // bridge flag is present; this closes the exists-check/write race and prevents overwrite.
    const result = await execute(args, { ...ctx, exclusiveFileCreate: true });
    return result || { ok: false, error: 'The workspace file executor returned no receipt.' };
  };
}

function makeSubtaskId(taskId: string, stepId: string): string {
  const digest = createHash('sha256').update(`${taskId}: ${stepId}`).digest('hex').slice(0, 28);
  return `agt_sov_${digest}`;
}

function allowedToolsFor(step: SovereignPlanStep, enableLiveWeb: boolean): string[] {
  const readTools = ['lookup_live_knowledge', 'fetch_page_text', 'read_workspace_document', 'github_read', 'memory_search'];
  const tools = new Set<string>(readTools);
  if (enableLiveWeb) tools.add('web_research');

  switch (step.assignedArchetype) {
    case 'ResearchAgent':
      return [...tools];
    case 'AnalystAgent':
      return [...tools];
    case 'ArchitectAgent':
      return ['github_read', 'read_workspace_document', 'fetch_page_text', 'memory_search', ...(enableLiveWeb ? ['web_research'] : [])];
    case 'DeveloperAgent':
      return ['github_read', 'read_workspace_document', 'fetch_page_text', 'memory_search', 'create_file', ...(enableLiveWeb ? ['web_research'] : [])];
    default:
      return [];
  }
}

function privateIdentity(principal: SovereignPrincipal): { authUserId?: string; urlProfileKey: string } {
  if (principal.userId === 'guest') return { urlProfileKey: '' };
  if (principal.userId.startsWith('profile:')) {
    return { urlProfileKey: principal.userId.slice('profile:'.length) };
  }
  return { authUserId: principal.userId, urlProfileKey: '' };
}

function describeSuccessfulTools(result: AgentRunResult): string[] {
  return result.steps
    .filter((step) => step.ok)
    .map((step) => `agent-tool:${result.taskId}:${step.step}:${step.tool}`);
}

export async function runSovereignAgentSubtask(
  input: SovereignAgentStepInput,
  deps: {
    runner?: SovereignAgentRunner;
    fetchPage?: typeof fetchAndExtract;
    executeCreateFile?: SafeAgentServerToolExecutor;
    fileExists?: (filePath: string) => boolean;
  } = {},
): Promise<SovereignAgentEvidence> {
  if (!isTextToolsEnabled()) {
    throw new Error('The existing ONE AI text execution engine is disabled; Sovereign delegation was not started.');
  }

  // Sovereign background work is hard-gated to the free endpoint policy.
  // If an administrator ever enables paid endpoints globally, this bridge fails closed.
  if (getTierPolicy('free').allowPaid) {
    throw new Error('Sovereign AgentExecutor delegation is paused because paid model endpoints are enabled; this subsystem requires the free-only policy.');
  }

  const allowedTools = allowedToolsFor(input.step, input.enableLiveWeb === true);
  if (allowedTools.length === 0) {
    throw new Error(`No safe AgentExecutor tool scope is defined for ${input.step.assignedArchetype}.`);
  }

  const identity = privateIdentity(input.principal);
  const taskId = makeSubtaskId(input.taskId, input.step.stepId);
  const language = input.lang === 'en' ? 'en' : 'zh';
  const isDeveloper = input.step.assignedArchetype === 'DeveloperAgent';
  const executeGithubRead: SafeAgentServerToolExecutor = async (args, ctx) => {
    const { executeVoiceServerTool } = await import('../ai/toolExecutor.ts');
    const result = await executeVoiceServerTool('github_read', args, ctx);
    return result || { ok: false, error: 'The GitHub read-only executor is unavailable.' };
  };
  const executeCreateFile: SafeAgentServerToolExecutor = deps.executeCreateFile || (async (args, ctx) => {
    const { executeVoiceServerTool } = await import('../ai/toolExecutor.ts');
    const result = await executeVoiceServerTool('create_file', args, ctx);
    return result || { ok: false, error: 'The private workspace file executor is unavailable.' };
  });
  const extraServerHandlers: AgentRunInput['extraServerHandlers'] = {
    github_read: createOwnerRepositoryReadHandler(executeGithubRead),
    ...(isDeveloper
      ? {
          create_file: createNoOverwriteWorkspaceFileHandler(
            executeCreateFile,
            deps.fileExists || fs.existsSync,
          ),
        }
      : {}),
  };

  const systemPrompt = [
    'You are ONE, acting as a governed sub-agent inside the J.A.R.V.I.S. personal operating system.',
    'Complete only the assigned sub-goal. Use the provided tools for real observations; never invent tool outputs, files, citations, or actions.',
    "Only tools listed in allowedTools are permitted. Do not send messages, contact people, purchase, publish, deploy, modify production repositories, delete files, or operate a user's device.",
    "Respect the authenticated user scope. Never request or inspect another user's private workspace, bookshelf, messages, memories, or couple namespace.",
    'If a needed capability is unavailable or the evidence cannot be obtained, stop and report the precise gap.',
    isDeveloper
      ? 'For code or document artifacts, you may create one new file in the authenticated user’s private workspace using create_file. Use a new filename; existing files cannot be overwritten. This does not modify the production repository or create a GitHub commit.'
      : 'This task is read-only. Do not create, modify, delete, or publish files.',
    'Use Chinese unless the task explicitly requests English.',
  ].join('\n');

  const prompt = [
    `Sub-goal: ${input.step.title}`,
    input.step.description,
    `Original user objective: ${input.goal}`,
    `Acceptance criterion: ${input.step.verificationCriterion}`,
    isDeveloper
      ? `For any new artifact, use a unique filename beginning with JARVIS-${taskId.slice(-10)}-${input.step.stepId.replace(/[^a-zA-Z0-9_-]/g, '_')}.`
      : '',
  ].filter(Boolean).join('\n\n');

  const runner: SovereignAgentRunner = deps.runner || (async (args) => {
    const { runAgentTask } = await import('../ai/agentExecutor.ts');
    return runAgentTask(args);
  });

  const result = await runner({
    userId: input.principal.userId,
    subjectKey: `sovereign:${input.principal.userId}`,
    userTier: 'free',
    memberNumber: input.principal.memberNumber,
    authUserId: identity.authUserId,
    urlProfileKey: identity.urlProfileKey,
    lang: language,
    sessionId: input.sessionId,
    prompt,
    systemPrompt,
    history: [],
    signal: input.signal,
    maxSteps: 8,
    deadlineMs: 120_000,
    taskId,
    allowedTools,
    extraServerHandlers,
    onEvent: (event) => input.onEvent?.({
      step: event.step,
      tool: event.tool,
      status: event.status,
      label: event.label,
    }),
  });

  if (result.confirmRequest || result.stoppedReason === 'confirm_required' || result.taskStatus === 'paused') {
    throw new Error(
      'The delegated sub-agent reached a human-confirmation gate. No approval was assumed and the Sovereign task is not marked complete; this approval handoff must be resolved by the owner.',
    );
  }
  if (!result.success || result.taskStatus !== 'completed' || result.stoppedReason !== 'completed') {
    throw new Error(result.reply || `AgentExecutor subtask ended without completion (${result.stoppedReason}).`);
  }
  if (!result.verification?.verified || result.verification.checks.length === 0 || result.verification.checks.some((check) => !check.pass)) {
    throw new Error('AgentExecutor returned no passing deterministic verification checks; the subtask remains unverified.');
  }

  const toolArtifacts = describeSuccessfulTools(result);
  if (toolArtifacts.length === 0) {
    throw new Error('AgentExecutor produced no successful server-tool execution receipt.');
  }

  if (input.step.assignedArchetype === 'ResearchAgent') {
    const sourceUrls = [...new Set(result.researchSources.map((source) => source.url).filter(Boolean))].slice(0, 3);
    if (sourceUrls.length === 0) throw new Error('The research sub-agent returned no traceable source URLs.');
    const fetchPage = deps.fetchPage || fetchAndExtract;
    const pages = await Promise.allSettled(sourceUrls.map((url) => fetchPage(url)));
    const inspected = pages
      .filter((page): page is PromiseFulfilledResult<Awaited<ReturnType<typeof fetchAndExtract>>> =>
        page.status === 'fulfilled' && String(page.value.content || '').trim().length >= 80,
      )
      .map((page) => page.value);
    if (input.signal?.aborted) throw input.signal.reason || new Error('Sovereign research was interrupted.');
    if (inspected.length === 0) throw new Error('Research search results were not independently readable; no source is accepted as evidence.');
    return {
      summary: `AgentExecutor completed the research sub-goal and independently fetched ${inspected.length} source page(s). ${result.reply.slice(0, 700)}`,
      evidenceType: 'source_citation',
      verified: true,
      artifacts: [...toolArtifacts, ...inspected.map((page) => page.url)],
      confidence: result.verification.modelCheck?.achieved ? 0.97 : 0.92,
    };
  }

  if (input.step.assignedArchetype === 'DeveloperAgent') {
    if (!result.createdFile?.name || !result.createdFile.downloadUrl || !toolArtifacts.some((artifact) => artifact.includes(':create_file'))) {
      throw new Error('The developer sub-agent did not create a verified new file in the owner-scoped workspace.');
    }
    return {
      summary: `AgentExecutor created the private workspace artifact ${result.createdFile.name}. The production repository was not modified. ${result.reply.slice(0, 700)}`,
      evidenceType: 'tool_output',
      verified: true,
      artifacts: [...toolArtifacts, result.createdFile.downloadUrl],
      confidence: 0.95,
    };
  }

  if (input.step.assignedArchetype === 'ArchitectAgent' && !toolArtifacts.some((artifact) => /:(github_read|read_workspace_document|fetch_page_text)$/.test(artifact))) {
    throw new Error('The architecture sub-agent completed without a successful repository or document read receipt.');
  }

  return {
    summary: `AgentExecutor completed the delegated sub-goal with ${toolArtifacts.length} successful server-tool receipt(s). ${result.reply.slice(0, 900)}`,
    evidenceType: 'agent_output',
    verified: true,
    artifacts: toolArtifacts,
    confidence: result.verification.modelCheck?.achieved ? 0.96 : 0.9,
  };
}

/**
 * ONE Sovereign AI — Dual-Engine Orchestrator, Collaborative Deep Research & Self-Evolution
 *
 * Uses ONLY zero-cost / user-owned engines (ZERO paid-tier API key walls):
 *  - Native Gemini 4 Hydrogen Interactions API (`v1`, dynamic `thinking_level` up to `"xhigh"`,
 *    `google_search`, `url_context`, `code_execution`, multi-turn `function_call`/`function_result`)
 *  - Seamless bridge to the user's own configured AI Gateway (`aiGateway`: DeepSeek, Local Ollama,
 *    Custom OpenAI-compatible endpoints, OpenRouter Free)
 *  - Post-turn asynchronous Self-Evolution Reflector (auto-distills durable memories & proposes
 *    reusable Skills with human approval).
 */
import crypto from 'node:crypto';
import { getGeminiClient } from '../geminiClient.ts';
import { aiGateway } from '../aiGateway.ts';
import {
  sovereignDb,
  type CitationSource,
  type EnginePreference,
  type ExecutionStepRecord,
  type PendingApprovalRecord,
  type ResearchPlan,
  type SovereignArtifact,
  type SovereignMemory,
  type SovereignMode,
  type SovereignSkill,
} from './db.ts';
import { routeSovereignIntent, type RouteDecision } from './router.ts';
import {
  SOVEREIGN_FUNCTION_TOOLS,
  evaluateToolApprovalGate,
  executeSovereignTool,
} from './tools.ts';

export interface UploadedAttachment {
  name: string;
  mimeType: string;
  base64Data?: string;
  textContent?: string;
}

export type SovereignSseEvent =
  | {
      type: 'session';
      sessionId: string;
      messageId: string;
      title: string;
    }
  | {
      type: 'route';
      decision: RouteDecision;
      matchedSkills: Array<{ id: string; slug: string; name: string }>;
      recalledMemories: Array<{ id: string; category: string; summary: string }>;
    }
  | { type: 'step'; step: ExecutionStepRecord }
  | { type: 'thought'; delta: string }
  | { type: 'delta'; text: string }
  | { type: 'source'; source: CitationSource }
  | { type: 'artifact'; artifact: SovereignArtifact }
  | { type: 'research_plan'; plan: ResearchPlan }
  | { type: 'approval_required'; approval: PendingApprovalRecord }
  | {
      type: 'evolution';
      memoriesAdded: Array<{ id: string; category: string; summary: string }>;
      skillProposed: { id: string; slug: string; name: string; description: string } | null;
    }
  | {
      type: 'done';
      sessionId: string;
      messageId: string;
      durationMs: number;
      routeMeta: Record<string, unknown>;
    }
  | { type: 'error'; message: string; code?: string };

function stepId(): string {
  return `stp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function safeDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractSourcesFromSearchResult(raw: unknown, existing: CitationSource[]): CitationSource[] {
  const added: CitationSource[] = [];
  const seen = new Set(existing.map((s) => s.url));

  const pushCandidate = (url: unknown, title?: unknown, snippet?: unknown) => {
    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    if (!cleanUrl || !isSafeHttpUrl(cleanUrl) || seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    const src: CitationSource = {
      index: existing.length + added.length + 1,
      title: (typeof title === 'string' && title.trim()) || safeDomain(cleanUrl),
      url: cleanUrl,
      domain: safeDomain(cleanUrl),
      snippet: typeof snippet === 'string' ? snippet.trim().slice(0, 220) : undefined,
    };
    added.push(src);
  };

  const walk = (node: unknown, depth = 0) => {
    if (!node || depth > 5) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      if (typeof rec.url === 'string') {
        pushCandidate(rec.url, rec.title || rec.name || rec.site_name, rec.snippet || rec.rendered_content || rec.description);
      } else if (typeof rec.uri === 'string') {
        pushCandidate(rec.uri, rec.title || rec.name, rec.snippet);
      }
      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object') walk(val, depth + 1);
      }
    }
  };

  walk(raw, 0);
  return added;
}

function buildSovereignSystemInstruction(opts: {
  mode: RouteDecision['resolvedMode'];
  memories: SovereignMemory[];
  skills: SovereignSkill[];
  mcpServers: Array<{ id: string; name: string; tools: Array<{ name: string; description?: string }> }>;
  artifactContext?: SovereignArtifact | null;
}): string {
  const sections: string[] = [
    '你是 ONE AI（独一智枢）—— EARTH ONE 自主旗舰智能体。你拥有独立原创的理性克制气质，精准、坦诚、行动力强，绝不提及任何底层供应商或外部 AI 产品名称，始终以 ONE AI 身份协作。',
    '核心工作原则：',
    '1. 先直击本质，结构清晰，事实严密；不确定时坦诚说明并主动检索验证，绝不编造数据或链接。',
    '2. 当用户需要网页原型、SVG 图示、Mermaid 流程图、完整代码模块、深度研究简报或互动练习卷时，务必调用 publish_artifact 将完整可运行产物直接发布到右侧工作台画布，同时在正文中给出简洁导览与关键说明。',
    '3. 当需要站内书籍、FSRS 生词卡或高精度翻译时，主动调度 search_library、read_book_info、list_due_vocab_cards、save_vocab_cards_batch 或 translate_passage。',
    '4. 如果有联网检索来源，使用清晰的引用标注（如 [1]、[2]）对应事实来源。',
  ];

  if (opts.mode === 'think') {
    sections.push('当前处于【深度思考模式】：充分拆解第一性原理、边界条件与反例，输出高密度、可执行、无废话的深度推演。');
  } else if (opts.mode === 'research') {
    sections.push('当前处于【深度研究模式】：多角度检索权威一手资料，交叉验证数据与时间线，最终输出带 [1][2] 来源引用与结构化对比表的研究简报，并调用 publish_artifact(kind="markdown_report") 发布完整报告到画布。');
  } else if (opts.mode === 'sandbox') {
    sections.push('当前处于【沙盒与画布工坊模式】：优先使用代码执行环境进行真实数值/逻辑验证，并通过 publish_artifact 输出可直接交互运行的高质量 HTML/SVG/代码产物。');
  } else if (opts.mode === 'ecosystem') {
    sections.push('当前处于【站内生态协同模式】：优先调度 EARTH ONE 图书馆、FSRS 词卡系统、翻译引擎与用户配置的 MCP 插件。');
  }

  if (opts.memories.length > 0) {
    sections.push(
      '【已召回的用户长期记忆（仅作个性化参考，不生硬复述）】：\n' +
        opts.memories.map((m, i) => `${i + 1}. [${m.category}] ${m.summary}`).join('\n'),
    );
  }

  if (opts.skills.length > 0) {
    sections.push(
      '【当前已加载的个人技能指令】：\n' +
        opts.skills.map((s) => `- /${s.slug} (${s.name}): ${s.systemDirective}`).join('\n'),
    );
  }

  if (opts.mcpServers.length > 0) {
    const lines = opts.mcpServers.map((s) => {
      const toolSummary = s.tools.slice(0, 8).map((t) => t.name).join(', ') || '按需调用';
      return `- server_id="${s.id}" (${s.name}): 可用工具 [${toolSummary}]`;
    });
    sections.push(
      '【用户已绑定的外部 MCP 服务（调用需经 call_external_mcp_tool 触发人工确认）】：\n' + lines.join('\n'),
    );
  }

  if (opts.artifactContext) {
    sections.push(
      `【用户正在基于现有画布产物继续迭代】\n标题：${opts.artifactContext.title} (v${opts.artifactContext.version}, kind=${opts.artifactContext.kind}, group_id=${opts.artifactContext.groupId})\n当前内容片段：\n${opts.artifactContext.content.slice(0, 6000)}\n修改完成后请务必使用相同 group_id="${opts.artifactContext.groupId}" 调用 publish_artifact 发布新版本。`,
    );
  }

  return sections.join('\n\n');
}

function buildInteractionsInput(prompt: string, attachments?: UploadedAttachment[]): string | Array<Record<string, unknown>> {
  const cleanAttachments = Array.isArray(attachments) ? attachments.slice(0, 4) : [];
  if (cleanAttachments.length === 0) return prompt;

  const blocks: Array<Record<string, unknown>> = [];
  for (const att of cleanAttachments) {
    if (att.textContent && att.textContent.trim()) {
      blocks.push({
        type: 'text',
        text: `[附件文件：${att.name}]\n${att.textContent.slice(0, 24000)}\n`,
      });
    } else if (att.base64Data && att.mimeType) {
      if (att.mimeType.startsWith('image/')) {
        blocks.push({ type: 'image', data: att.base64Data, mime_type: att.mimeType });
      } else if (att.mimeType.startsWith('audio/')) {
        blocks.push({ type: 'audio', data: att.base64Data, mime_type: att.mimeType });
      } else if (att.mimeType === 'application/pdf') {
        blocks.push({ type: 'document', data: att.base64Data, mime_type: 'application/pdf' });
      }
    }
  }
  blocks.push({ type: 'text', text: prompt });
  return blocks;
}

function autoExtractFencedArtifacts(
  markdown: string,
  ownerId: string,
  sessionId: string,
  alreadyPublishedCount: number,
  onArtifact: (art: SovereignArtifact) => void,
): SovereignArtifact[] {
  if (alreadyPublishedCount > 0) return [];
  const created: SovereignArtifact[] = [];
  const regex = /```(html|svg|mermaid)\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const lang = match[1].toLowerCase() as 'html' | 'svg' | 'mermaid';
    const body = match[2].trim();
    if (body.length < 80) continue;
    const titleMatch = body.match(/<title>([^<]{2,60})<\/title>/i);
    const title =
      titleMatch?.[1]?.trim() ||
      (lang === 'html' ? '交互式网页画布' : lang === 'svg' ? 'SVG 矢量图示' : 'Mermaid 结构图');
    const art = sovereignDb.createArtifact({
      sessionId,
      ownerId,
      kind: lang,
      title,
      language: lang,
      content: body,
    });
    created.push(art);
    onArtifact(art);
    if (created.length >= 2) break;
  }
  return created;
}

/**
 * Post-turn asynchronous Self-Evolution Reflector:
 * Extracts durable user preferences/facts (auto-saved) and detects repeatable multi-step
 * workflows to propose as a `proposed` skill (user clicks Approve to activate).
 */
async function runSelfEvolutionReflection(opts: {
  ownerId: string;
  sessionId: string;
  userPrompt: string;
  assistantReply: string;
  usedTools: string[];
}): Promise<{
  memoriesAdded: Array<{ id: string; category: string; summary: string }>;
  skillProposed: { id: string; slug: string; name: string; description: string } | null;
}> {
  const ai = getGeminiClient();
  if (!ai) return { memoriesAdded: [], skillProposed: null };
  if (opts.userPrompt.trim().length < 18 || opts.assistantReply.trim().length < 60) {
    return { memoriesAdded: [], skillProposed: null };
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      generation_config: { thinking_level: 'low' },
      input: [
        'Analyze this single dialogue turn for durable long-term memory and repeatable workflow skills.',
        'Rules:',
        '- Only extract memories that are genuinely durable across future sessions (user preferences, ongoing projects, study goals, preferred language/style). Return [] if none.',
        '- Only propose a reusable skill if the user asked for a clearly repeatable structured workflow (or 2+ tools were combined). Return null otherwise.',
        '- Output concise Chinese.',
        `User: ${opts.userPrompt.slice(0, 1200)}`,
        `Tools used: ${opts.usedTools.join(', ') || 'none'}`,
        `Assistant summary: ${opts.assistantReply.slice(0, 1600)}`,
      ].join('\n'),
      response_format: {
        type: 'object',
        properties: {
          memories: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                category: { type: 'string', enum: ['preference', 'fact', 'project', 'learning', 'workflow'] },
                summary: { type: 'string' },
                keywords: { type: 'string' },
                confidence: { type: 'number' },
              },
              required: ['category', 'summary'],
            },
          },
          proposed_skill: {
            type: 'object',
            nullable: true,
            properties: {
              slug: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              trigger_hint: { type: 'string' },
              system_directive: { type: 'string' },
              tools: { type: 'array', items: { type: 'string' } },
            },
            required: ['slug', 'name', 'description', 'system_directive'],
          },
        },
        required: ['memories'],
      },
    });

    const raw = interaction.output_text || '';
    if (!raw.trim()) return { memoriesAdded: [], skillProposed: null };
    const parsed = JSON.parse(raw) as {
      memories?: Array<{ category: string; summary: string; keywords?: string; confidence?: number }>;
      proposed_skill?: {
        slug: string;
        name: string;
        description: string;
        trigger_hint?: string;
        system_directive: string;
        tools?: string[];
      } | null;
    };

    const memoriesAdded: Array<{ id: string; category: string; summary: string }> = [];
    if (Array.isArray(parsed.memories)) {
      for (const m of parsed.memories.slice(0, 2)) {
        const summary = String(m?.summary || '').trim();
        if (summary.length < 8 || summary.length > 220) continue;
        const cat = (['preference', 'fact', 'project', 'learning', 'workflow'].includes(m.category)
          ? m.category
          : 'fact') as SovereignMemory['category'];
        const { record, created } = sovereignDb.upsertMemory({
          ownerId: opts.ownerId,
          category: cat,
          summary,
          keywords: String(m.keywords || ''),
          confidence: typeof m.confidence === 'number' ? m.confidence : 0.85,
          sourceSessionId: opts.sessionId,
        });
        if (created) {
          memoriesAdded.push({ id: record.id, category: record.category, summary: record.summary });
        }
      }
    }

    let skillProposed: { id: string; slug: string; name: string; description: string } | null = null;
    if (parsed.proposed_skill && parsed.proposed_skill.slug && parsed.proposed_skill.name && parsed.proposed_skill.system_directive) {
      const existing = sovereignDb
        .listSkills(opts.ownerId)
        .find((s) => s.slug === parsed.proposed_skill!.slug.toLowerCase());
      if (!existing) {
        const sk = sovereignDb.upsertSkill({
          ownerId: opts.ownerId,
          slug: parsed.proposed_skill.slug,
          name: parsed.proposed_skill.name,
          description: parsed.proposed_skill.description || parsed.proposed_skill.name,
          triggerHint: parsed.proposed_skill.trigger_hint || '',
          systemDirective: parsed.proposed_skill.system_directive,
          tools: Array.isArray(parsed.proposed_skill.tools) ? parsed.proposed_skill.tools : opts.usedTools,
          status: 'proposed',
        });
        skillProposed = { id: sk.id, slug: sk.slug, name: sk.name, description: sk.description };
      }
    }

    return { memoriesAdded, skillProposed };
  } catch (err) {
    console.warn('[SovereignEvolution] reflection skipped:', String((err as any)?.message || err).slice(0, 140));
    return { memoriesAdded: [], skillProposed: null };
  }
}

/**
 * Generates an editable collaborative Research Plan before launching full multi-source Deep Research.
 */
export async function generateCollaborativeResearchPlan(opts: {
  ownerId: string;
  sessionId: string;
  topic: string;
  emit: (ev: SovereignSseEvent) => void;
}): Promise<{ messageId: string; plan: ResearchPlan }> {
  const ai = getGeminiClient();
  const userMsg = sovereignDb.addMessage({
    sessionId: opts.sessionId,
    ownerId: opts.ownerId,
    role: 'user',
    content: opts.topic,
  });
  void userMsg;

  const session = sovereignDb.getSession(opts.ownerId, opts.sessionId);
  if (session && session.title === '新对话') {
    sovereignDb.updateSession(opts.ownerId, opts.sessionId, { title: opts.topic.slice(0, 36) });
  }

  const assistantMsg = sovereignDb.addMessage({
    sessionId: opts.sessionId,
    ownerId: opts.ownerId,
    role: 'assistant',
    content: '',
  });
  opts.emit({
    type: 'session',
    sessionId: opts.sessionId,
    messageId: assistantMsg.id,
    title: opts.topic.slice(0, 36),
  });

  const planStep: ExecutionStepRecord = {
    id: stepId(),
    kind: 'research',
    title: '正在起草深度研究大纲与检索维度',
    status: 'running',
    startedAt: Date.now(),
  };
  opts.emit({ type: 'step', step: planStep });

  let plan: ResearchPlan;
  if (ai) {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      generation_config: { thinking_level: 'medium' },
      input: `为以下研究课题制定一份清晰、可编辑的深度研究规划（4-5个核心调研维度），使用简体中文：\n课题：${opts.topic}`,
      response_format: {
        type: 'object',
        properties: {
          objective: { type: 'string' },
          angles: { type: 'array', items: { type: 'string' } },
          deliverableFormat: { type: 'string' },
        },
        required: ['objective', 'angles', 'deliverableFormat'],
      },
    });
    const parsed = JSON.parse(interaction.output_text || '{}') as {
      objective?: string;
      angles?: string[];
      deliverableFormat?: string;
    };
    plan = {
      id: `pln_${Date.now().toString(36)}`,
      topic: opts.topic,
      objective: String(parsed.objective || `围绕「${opts.topic}」开展多信源事实核查与结构化综合研判`),
      angles:
        Array.isArray(parsed.angles) && parsed.angles.length > 0
          ? parsed.angles.slice(0, 6).map((a) => String(a))
          : ['核心现状与最新动态', '关键技术或方法路径对比', '主流代表与真实数据证据', '风险挑战与未来趋势判断'],
      deliverableFormat: String(parsed.deliverableFormat || '带 [1][2] 权威来源引用的结构化 Markdown 深度研报（同步发布到右侧画布）'),
      approved: false,
      executed: false,
    };
  } else {
    // Use user's own gateway to draft plan if Gemini key is absent
    const res = await aiGateway.generateContent(
      'default',
      `请用简洁 JSON 返回研究规划 {"objective":"...","angles":["维度1","维度2","维度3","维度4"],"deliverableFormat":"..."}。课题：${opts.topic}`,
      '你是 ONE AI 研究规划师，只输出 JSON。',
    );
    if (!res.success) {
      throw new Error(res.errorMessage || '暂无可用 AI 引擎生成研究规划');
    }
    const jsonMatch = res.content.match(/\{[\s\S]*\}/);
    const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
    plan = {
      id: `pln_${Date.now().toString(36)}`,
      topic: opts.topic,
      objective: String(parsed.objective || `围绕「${opts.topic}」开展综合研究`),
      angles: Array.isArray(parsed.angles) && parsed.angles.length > 0 ? parsed.angles.slice(0, 6) : ['背景与现状', '关键方案对比', '数据与案例验证', '结论与行动建议'],
      deliverableFormat: String(parsed.deliverableFormat || '结构化 Markdown 研报（同步发布到右侧画布）'),
      approved: false,
      executed: false,
    };
  }

  planStep.status = 'done';
  planStep.endedAt = Date.now();
  planStep.detail = `已规划 ${plan.angles.length} 个核心调研维度，等待你的审阅与批准`;
  opts.emit({ type: 'step', step: planStep });

  const intro = `我已为「**${opts.topic}**」起草了研究规划。你可以直接修改下方的调研维度，确认无误后点击 **「批准并启动深度研究」**，我将并发检索最新信源并在右侧画布生成带完整引用的研报。`;
  opts.emit({ type: 'delta', text: intro });
  opts.emit({ type: 'research_plan', plan });

  sovereignDb.updateMessage(opts.ownerId, assistantMsg.id, {
    content: intro,
    steps: [planStep],
    researchPlan: plan,
    routeMeta: { mode: 'research', model: ai ? 'Gemini 4 Hydrogen' : 'ONE 自有引擎', thinkingLevel: 'medium' },
  });

  opts.emit({
    type: 'done',
    sessionId: opts.sessionId,
    messageId: assistantMsg.id,
    durationMs: planStep.endedAt - planStep.startedAt,
    routeMeta: { mode: 'research', phase: 'planning' },
  });

  return { messageId: assistantMsg.id, plan };
}

/**
 * Main streamed turn orchestrator supporting:
 * - Zero-token Gemini Decision 2 routing
 * - Gemini 4 Hydrogen Interactions API (`thinking_level` up to `"xhigh"`, native `google_search`, `url_context`, `code_execution`, custom function calling loop with HITL pause)
 * - Seamless user own-gateway (`aiGateway`) execution
 * - Automatic artifact publishing & post-turn self-evolution
 */
export async function runSovereignTurn(opts: {
  ownerId: string;
  sessionId?: string;
  prompt: string;
  mode?: SovereignMode;
  enginePref?: EnginePreference;
  attachments?: UploadedAttachment[];
  artifactId?: string;
  skipUserMessageSave?: boolean;
  resumeApproval?: {
    approval: PendingApprovalRecord;
    approved: boolean;
  };
  emit: (ev: SovereignSseEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const startedAt = Date.now();
  const requestedMode: SovereignMode = opts.mode || 'auto';
  const enginePref: EnginePreference = opts.enginePref || 'auto';

  let session = opts.sessionId ? sovereignDb.getSession(opts.ownerId, opts.sessionId) : null;
  if (!session) {
    session = sovereignDb.createSession(opts.ownerId, {
      title: opts.prompt.trim().slice(0, 36) || '新对话',
      mode: requestedMode,
      enginePref,
    });
  } else {
    const patch: { title?: string; mode?: SovereignMode; enginePref?: EnginePreference } = {
      mode: requestedMode,
      enginePref,
    };
    if (session.title === '新对话' && opts.prompt.trim()) {
      patch.title = opts.prompt.trim().slice(0, 36);
    }
    session = sovereignDb.updateSession(opts.ownerId, session.id, patch) || session;
  }

  if (!opts.skipUserMessageSave && !opts.resumeApproval) {
    sovereignDb.addMessage({
      sessionId: session.id,
      ownerId: opts.ownerId,
      role: 'user',
      content: opts.prompt,
    });
  }

  const assistantMsg = opts.resumeApproval
    ? sovereignDb.listMessages(opts.ownerId, session.id).find((m) => m.id === opts.resumeApproval!.approval.messageId) ||
      sovereignDb.addMessage({ sessionId: session.id, ownerId: opts.ownerId, role: 'assistant', content: '' })
    : sovereignDb.addMessage({ sessionId: session.id, ownerId: opts.ownerId, role: 'assistant', content: '' });

  opts.emit({
    type: 'session',
    sessionId: session.id,
    messageId: assistantMsg.id,
    title: session.title,
  });

  const steps: ExecutionStepRecord[] = opts.resumeApproval ? [...assistantMsg.steps] : [];
  const sources: CitationSource[] = opts.resumeApproval ? [...assistantMsg.sources] : [];
  const artifactIds: string[] = opts.resumeApproval ? [...assistantMsg.artifactIds] : [];
  const usedTools: string[] = [];
  let fullAnswer = opts.resumeApproval ? assistantMsg.content : '';
  let fullThought = opts.resumeApproval ? assistantMsg.thoughtSummary : '';

  const pushStep = (s: ExecutionStepRecord) => {
    const idx = steps.findIndex((x) => x.id === s.id);
    if (idx >= 0) steps[idx] = s;
    else steps.push(s);
    opts.emit({ type: 'step', step: s });
  };

  // Step 1: Calibrated Routing + Memory & Skill Recall
  const routeStep: ExecutionStepRecord = {
    id: stepId(),
    kind: 'route',
    title: opts.resumeApproval ? '恢复人工审批后的工具执行链' : '研判任务复杂度并召回长期记忆与技能',
    status: 'running',
    startedAt: Date.now(),
  };
  pushStep(routeStep);

  const decision = await routeSovereignIntent({
    prompt: opts.prompt,
    requestedMode,
    enginePref,
    hasAttachments: Boolean(opts.attachments?.length),
  });

  const recalledMemories = sovereignDb.recallMemories(opts.ownerId, opts.prompt, 6);
  const matchedSkills = sovereignDb.matchSkillsForPrompt(opts.ownerId, opts.prompt);
  for (const sk of matchedSkills) sovereignDb.incrementSkillUsage(opts.ownerId, sk.id);
  const mcpServers = sovereignDb.listMcpServers(opts.ownerId).filter((s) => s.enabled);
  const artifactContext = opts.artifactId ? sovereignDb.getArtifact(opts.ownerId, opts.artifactId) : null;

  routeStep.status = 'done';
  routeStep.endedAt = Date.now();
  routeStep.detail = `${decision.modelLabel} · ${decision.resolvedMode} · thinking=${decision.thinkingLevel} · 召回 ${recalledMemories.length} 条记忆 / ${matchedSkills.length} 项技能`;
  pushStep(routeStep);

  opts.emit({
    type: 'route',
    decision,
    matchedSkills: matchedSkills.map((s) => ({ id: s.id, slug: s.slug, name: s.name })),
    recalledMemories: recalledMemories.map((m) => ({ id: m.id, category: m.category, summary: m.summary })),
  });

  const systemInstruction = buildSovereignSystemInstruction({
    mode: decision.resolvedMode,
    memories: recalledMemories,
    skills: matchedSkills,
    mcpServers: mcpServers.map((s) => ({ id: s.id, name: s.name, tools: s.tools })),
    artifactContext,
  });

  // Path A: User's Own Gateway (DeepSeek / Local Ollama / Custom / OpenRouter Free)
  if (decision.engine === 'own_gateway') {
    const history = sovereignDb
      .listMessages(opts.ownerId, session.id, 24)
      .filter((m) => m.id !== assistantMsg.id && m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }));

    const gwStep: ExecutionStepRecord = {
      id: stepId(),
      kind: 'thought',
      title: `调用自有引擎「${decision.modelLabel}」流式生成`,
      status: 'running',
      startedAt: Date.now(),
    };
    pushStep(gwStep);

    const res = await aiGateway.generateContent(
      'default',
      opts.prompt,
      systemInstruction,
      (token) => {
        fullAnswer += token;
        opts.emit({ type: 'delta', text: token });
      },
      history.slice(0, -1),
      4096,
      { signal: opts.signal, mode: decision.resolvedMode },
    );

    if (!res.success) {
      gwStep.status = 'error';
      gwStep.endedAt = Date.now();
      gwStep.detail = res.errorMessage || '自有引擎调用失败';
      pushStep(gwStep);
      throw new Error(res.errorMessage || '自有模型引擎调用失败，请检查模型状态或切换至 Gemini 4 引擎。');
    }

    if (!fullAnswer && res.content) {
      fullAnswer = res.content;
      opts.emit({ type: 'delta', text: fullAnswer });
    }
    gwStep.status = 'done';
    gwStep.endedAt = Date.now();
    pushStep(gwStep);

    autoExtractFencedArtifacts(fullAnswer, opts.ownerId, session.id, artifactIds.length, (art) => {
      artifactIds.push(art.id);
      opts.emit({ type: 'artifact', artifact: art });
    });

    const durationMs = Date.now() - startedAt;
    const routeMeta = {
      mode: decision.resolvedMode,
      engine: 'own_gateway',
      model: decision.modelLabel,
      thinkingLevel: decision.thinkingLevel,
      durationMs,
      matchedSkills: matchedSkills.map((s) => s.slug),
      recalledMemoriesCount: recalledMemories.length,
    };
    sovereignDb.updateMessage(opts.ownerId, assistantMsg.id, {
      content: fullAnswer,
      thoughtSummary: fullThought,
      steps,
      sources,
      artifactIds,
      routeMeta,
    });
    opts.emit({ type: 'done', sessionId: session.id, messageId: assistantMsg.id, durationMs, routeMeta });
    return;
  }

  // Path B: Native Gemini 4 Hydrogen Interactions API (v1, zero paid-tier gate!)
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('服务端未检测到可用的 GEMINI_API_KEY 或自有模型引擎。请在环境变量中配置密钥或启用自有模型。');
  }

  // Assemble native + custom tools dynamically per lane
  // Note: Interactions API allows combining google_search/url_context/code_execution with function tools cleanly
  const toolsList: Array<unknown> = [...SOVEREIGN_FUNCTION_TOOLS];
  if (decision.needsWeb || decision.resolvedMode === 'research') {
    toolsList.push({ type: 'google_search' }, { type: 'url_context' });
  }
  if (decision.needsCodeSandbox || decision.resolvedMode === 'sandbox' || decision.resolvedMode === 'think') {
    toolsList.push({ type: 'code_execution' });
  }

  let currentInput: string | Array<Record<string, unknown>> = buildInteractionsInput(opts.prompt, opts.attachments);
  let previousInteractionId: string | undefined = session.previousInteractionId || undefined;

  // If resuming from a Human-in-the-Loop approval card, execute or reject the paused function_call first
  if (opts.resumeApproval) {
    const { approval, approved } = opts.resumeApproval;
    previousInteractionId = approval.interactionId || previousInteractionId;
    const aprStep: ExecutionStepRecord = {
      id: stepId(),
      kind: 'approval',
      title: approved ? `已批准执行：${approval.toolName}` : `已拒绝执行：${approval.toolName}`,
      status: 'running',
      startedAt: Date.now(),
    };
    pushStep(aprStep);

    let toolResultPayload: Record<string, unknown>;
    if (approved) {
      usedTools.push(approval.toolName);
      const execOut = await executeSovereignTool(approval.toolName, approval.args, {
        ownerId: opts.ownerId,
        sessionId: session.id,
        onArtifact: (art) => {
          artifactIds.push(art.id);
          opts.emit({ type: 'artifact', artifact: art });
        },
      });
      aprStep.status = execOut.ok ? 'done' : 'error';
      aprStep.detail = execOut.summary;
      aprStep.endedAt = Date.now();
      pushStep(aprStep);
      toolResultPayload = { ok: execOut.ok, summary: execOut.summary, ...execOut.data };
    } else {
      aprStep.status = 'done';
      aprStep.detail = '用户已拒绝该高权限操作，将继续提供替代建议';
      aprStep.endedAt = Date.now();
      pushStep(aprStep);
      toolResultPayload = { ok: false, rejectedByUser: true, message: 'User declined this action. Acknowledge politely and offer a safe alternative.' };
    }

    sovereignDb.updateMessage(opts.ownerId, assistantMsg.id, {
      pendingApproval: { ...approval, status: approved ? 'approved' : 'rejected', resolvedAt: Date.now() },
      steps,
    });

    currentInput = [
      {
        type: 'function_result',
        name: approval.toolName,
        call_id: approval.callId,
        result: JSON.stringify(toolResultPayload),
      },
    ];
  }

  // Iterative Interactions tool loop (max 5 autonomous tool rounds per user turn)
  let pendingApprovalPause: PendingApprovalRecord | null = null;
  let lastInteractionId: string | null = previousInteractionId || null;

  for (let round = 0; round < 5; round += 1) {
    if (opts.signal?.aborted) break;

    const roundFunctionCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
    const activeStepsByIndex = new Map<number, ExecutionStepRecord>();

    const stream = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: currentInput as any,
      previous_interaction_id: previousInteractionId,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: decision.thinkingLevel,
      },
      tools: toolsList as any,
      stream: true,
    });

    for await (const event of stream as AsyncIterable<any>) {
      if (opts.signal?.aborted) break;

      if (event.event_type === 'interaction.start' && event.interaction?.id) {
        lastInteractionId = String(event.interaction.id);
      } else if (event.event_type === 'step.start') {
        const idx = typeof event.index === 'number' ? event.index : -1;
        const st = event.step;
        if (st?.type === 'thought') {
          const s: ExecutionStepRecord = {
            id: stepId(),
            kind: 'thought',
            title: '深度推演与策略规划',
            status: 'running',
            startedAt: Date.now(),
          };
          activeStepsByIndex.set(idx, s);
          pushStep(s);
        } else if (st?.type === 'google_search_call') {
          const queries = Array.isArray(st.arguments?.queries) ? st.arguments.queries.join(' · ') : '';
          const s: ExecutionStepRecord = {
            id: stepId(),
            kind: 'search',
            title: '全网实时检索',
            status: 'running',
            detail: queries || '正在检索最新信源',
            startedAt: Date.now(),
          };
          activeStepsByIndex.set(idx, s);
          pushStep(s);
        } else if (st?.type === 'url_context_call') {
          const urls = Array.isArray(st.arguments?.urls) ? st.arguments.urls.join(', ') : '';
          const s: ExecutionStepRecord = {
            id: stepId(),
            kind: 'url_read',
            title: '深度研读网页原文',
            status: 'running',
            detail: urls.slice(0, 140),
            startedAt: Date.now(),
          };
          activeStepsByIndex.set(idx, s);
          pushStep(s);
        } else if (st?.type === 'code_execution_call') {
          const s: ExecutionStepRecord = {
            id: stepId(),
            kind: 'code',
            title: '沙盒运行 Python 验证代码',
            status: 'running',
            inputPreview: typeof st.arguments?.code === 'string' ? st.arguments.code.slice(0, 800) : '',
            startedAt: Date.now(),
          };
          activeStepsByIndex.set(idx, s);
          pushStep(s);
        } else if (st?.type === 'function_call') {
          const callName = String(st.name || 'tool');
          const callId = String(st.id || stepId());
          const callArgs = st.arguments && typeof st.arguments === 'object' ? (st.arguments as Record<string, unknown>) : {};
          roundFunctionCalls.push({ id: callId, name: callName, arguments: callArgs });
        }
      } else if (event.event_type === 'step.delta') {
        const delta = event.delta;
        if (delta?.type === 'text' && typeof delta.text === 'string') {
          fullAnswer += delta.text;
          opts.emit({ type: 'delta', text: delta.text });
        } else if (delta?.type === 'thought_summary') {
          const summaryChunk =
            typeof delta.content === 'string'
              ? delta.content
              : delta.content?.type === 'text' && typeof delta.content.text === 'string'
                ? delta.content.text
                : '';
          if (summaryChunk) {
            fullThought += summaryChunk;
            opts.emit({ type: 'thought', delta: summaryChunk });
          }
        }
      } else if (event.event_type === 'step.complete') {
        const idx = typeof event.index === 'number' ? event.index : -1;
        const st = event.step;
        const tracked = activeStepsByIndex.get(idx);
        if (tracked) {
          tracked.status = 'done';
          tracked.endedAt = Date.now();
          if (st?.type === 'thought' && Array.isArray(st.summary)) {
            const textSummary = st.summary
              .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
              .map((c: any) => c.text)
              .join('');
            if (textSummary && !fullThought.includes(textSummary.slice(0, 40))) {
              fullThought += (fullThought ? '\n' : '') + textSummary;
            }
            tracked.detail = textSummary.slice(0, 220) || '推理完成';
          }
          pushStep(tracked);
        }

        if (st?.type === 'google_search_result' || st?.type === 'url_context_result') {
          const newlyFound = extractSourcesFromSearchResult(st.result, sources);
          for (const src of newlyFound) {
            sources.push(src);
            opts.emit({ type: 'source', source: src });
          }
          const doneStep: ExecutionStepRecord = {
            id: stepId(),
            kind: st.type === 'google_search_result' ? 'search' : 'url_read',
            title: st.type === 'google_search_result' ? `已核验 ${newlyFound.length} 条网络信源` : '网页正文抽取完成',
            status: 'done',
            detail: newlyFound.map((s) => s.domain).slice(0, 4).join(' · '),
            startedAt: Date.now(),
            endedAt: Date.now(),
          };
          if (newlyFound.length > 0) pushStep(doneStep);
        } else if (st?.type === 'code_execution_result') {
          const outText =
            typeof st.result === 'string'
              ? st.result
              : Array.isArray(st.result)
                ? st.result.map((c: any) => (c?.type === 'text' ? c.text : '')).join('\n')
                : '';
          const codeDone: ExecutionStepRecord = {
            id: stepId(),
            kind: 'code',
            title: st.is_error ? '沙盒代码返回异常' : '沙盒代码执行完成',
            status: st.is_error ? 'error' : 'done',
            outputPreview: outText.slice(0, 1000),
            detail: outText.slice(0, 140) || '执行结束',
            startedAt: Date.now(),
            endedAt: Date.now(),
          };
          pushStep(codeDone);
        } else if (st?.type === 'function_call') {
          const callId = String(st.id || '');
          const callName = String(st.name || '');
          const callArgs = st.arguments && typeof st.arguments === 'object' ? (st.arguments as Record<string, unknown>) : {};
          if (callId && callName && !roundFunctionCalls.some((c) => c.id === callId)) {
            roundFunctionCalls.push({ id: callId, name: callName, arguments: callArgs });
          }
        }
      } else if (event.event_type === 'interaction.complete' && event.interaction?.id) {
        lastInteractionId = String(event.interaction.id);
        // Backfill any missed sources or function_calls from final steps snapshot
        const finalSteps = Array.isArray(event.interaction.steps) ? event.interaction.steps : [];
        for (const st of finalSteps) {
          if (st?.type === 'function_call' && st.id && st.name) {
            if (!roundFunctionCalls.some((c) => c.id === String(st.id))) {
              roundFunctionCalls.push({
                id: String(st.id),
                name: String(st.name),
                arguments: st.arguments && typeof st.arguments === 'object' ? (st.arguments as Record<string, unknown>) : {},
              });
            }
          } else if (st?.type === 'google_search_result' || st?.type === 'url_context_result') {
            const newlyFound = extractSourcesFromSearchResult(st.result, sources);
            for (const src of newlyFound) {
              sources.push(src);
              opts.emit({ type: 'source', source: src });
            }
          }
        }
      } else if (event.event_type === 'error') {
        throw new Error(String(event.error?.message || 'Gemini Interactions stream error'));
      }
    }

    if (lastInteractionId) {
      previousInteractionId = lastInteractionId;
      sovereignDb.updateSession(opts.ownerId, session.id, { previousInteractionId: lastInteractionId });
    }

    if (roundFunctionCalls.length === 0) break;

    // Execute safe tools immediately; pause cleanly if any call hits the HITL Sovereignty Gate
    const functionResultBlocks: Array<Record<string, unknown>> = [];
    for (const call of roundFunctionCalls) {
      const gate = evaluateToolApprovalGate(call.name, call.arguments, opts.ownerId);
      if (gate.requiresApproval) {
        const approval = sovereignDb.createApproval({
          ownerId: opts.ownerId,
          sessionId: session.id,
          messageId: assistantMsg.id,
          callId: call.id,
          toolName: call.name,
          args: call.arguments,
          riskLevel: gate.riskLevel,
          reason: gate.reason,
          interactionId: lastInteractionId,
        });
        pendingApprovalPause = approval;
        pushStep({
          id: stepId(),
          kind: 'approval',
          title: `等待你的确认：${call.name}`,
          status: 'waiting_approval',
          detail: gate.reason,
          inputPreview: JSON.stringify(call.arguments, null, 2).slice(0, 600),
          startedAt: Date.now(),
        });
        opts.emit({ type: 'approval_required', approval });
        break;
      }

      const tStep: ExecutionStepRecord = {
        id: stepId(),
        kind: call.name === 'call_external_mcp_tool' ? 'mcp' : 'tool',
        title: `执行工具：${call.name}`,
        status: 'running',
        inputPreview: JSON.stringify(call.arguments).slice(0, 400),
        startedAt: Date.now(),
      };
      pushStep(tStep);
      usedTools.push(call.name);

      const execOut = await executeSovereignTool(call.name, call.arguments, {
        ownerId: opts.ownerId,
        sessionId: session.id,
        onArtifact: (art) => {
          artifactIds.push(art.id);
          opts.emit({ type: 'artifact', artifact: art });
        },
      });
      tStep.status = execOut.ok ? 'done' : 'error';
      tStep.detail = execOut.summary;
      tStep.outputPreview = JSON.stringify(execOut.data).slice(0, 500);
      tStep.endedAt = Date.now();
      pushStep(tStep);

      functionResultBlocks.push({
        type: 'function_result',
        name: call.name,
        call_id: call.id,
        result: JSON.stringify({ ok: execOut.ok, summary: execOut.summary, ...execOut.data }),
      });
    }

    if (pendingApprovalPause) break;
    currentInput = functionResultBlocks;
  }

  // Fallback artifact auto-capture if model emitted a fenced html/svg/mermaid block directly in markdown
  if (!pendingApprovalPause) {
    autoExtractFencedArtifacts(fullAnswer, opts.ownerId, session.id, artifactIds.length, (art) => {
      artifactIds.push(art.id);
      opts.emit({ type: 'artifact', artifact: art });
    });
  }

  const durationMs = Date.now() - startedAt;
  const routeMeta = {
    mode: decision.resolvedMode,
    engine: 'gemini',
    model: 'Gemini 4 Hydrogen',
    thinkingLevel: decision.thinkingLevel,
    durationMs,
    matchedSkills: matchedSkills.map((s) => s.slug),
    recalledMemoriesCount: recalledMemories.length,
  };

  sovereignDb.updateMessage(opts.ownerId, assistantMsg.id, {
    content: fullAnswer,
    thoughtSummary: fullThought,
    steps,
    sources,
    artifactIds,
    pendingApproval: pendingApprovalPause,
    routeMeta,
  });

  // Post-turn self-evolution (runs silently before closing SSE when turn finished cleanly)
  if (!pendingApprovalPause && !opts.signal?.aborted) {
    const evo = await runSelfEvolutionReflection({
      ownerId: opts.ownerId,
      sessionId: session.id,
      userPrompt: opts.prompt,
      assistantReply: fullAnswer,
      usedTools,
    });
    if (evo.memoriesAdded.length > 0 || evo.skillProposed) {
      opts.emit({
        type: 'evolution',
        memoriesAdded: evo.memoriesAdded,
        skillProposed: evo.skillProposed,
      });
    }
  }

  opts.emit({
    type: 'done',
    sessionId: session.id,
    messageId: assistantMsg.id,
    durationMs,
    routeMeta,
  });
}

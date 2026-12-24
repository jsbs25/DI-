/**
 * ONE Sovereign AI — Express API Routes (/api/sovereign-ai/*)
 *
 * Enforces:
 * - Strict per-user ownership isolation on all sessions, artifacts, memories, skills, MCP servers & approvals
 * - Origin verification on all state-changing routes
 * - Server-side Gemini API key confinement (never exposed to browser)
 * - Clean SSE streaming and real upstream error propagation (never faking AI replies)
 */
import type { Express, Request, Response } from 'express';
import { getGeminiBetaClient } from '../geminiClient.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';
import {
  sovereignDb,
  type EnginePreference,
  type MemoryCategory,
  type SkillStatus,
  type SovereignMode,
} from './db.ts';
import {
  generateCollaborativeResearchPlan,
  runSovereignTurn,
  type SovereignSseEvent,
  type UploadedAttachment,
} from './engine.ts';
import { getAvailableEnginesSnapshot } from './router.ts';
import { discoverExternalMcpTools } from './tools.ts';

export interface SovereignRoutesDeps {
  getSessionUser: (req: Request) => { id: string; username?: string; memberNumber?: string } | null | undefined;
  resolveGuestOwnerId: (req: Request) => string;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

function sendSse(res: Response, ev: SovereignSseEvent) {
  if (res.writableEnded) return;
  res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
}

function initSse(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

export function registerSovereignAiRoutes(app: Express, deps: SovereignRoutesDeps): void {
  const resolveOwner = (req: Request): string => {
    const user = deps.getSessionUser(req);
    if (user?.id) return String(user.id);
    return deps.resolveGuestOwnerId(req);
  };

  // ---------------- Bootstrap & Capabilities ----------------

  app.get('/api/sovereign-ai/bootstrap', (req, res) => {
    const ownerId = resolveOwner(req);
    const sessions = sovereignDb.listSessions(ownerId, 50);
    const memories = sovereignDb.listMemories(ownerId, { limit: 100 });
    const skills = sovereignDb.listSkills(ownerId);
    const mcpServers = sovereignDb.listMcpServers(ownerId);
    const artifacts = sovereignDb.listArtifacts(ownerId, { limit: 40 });
    const engines = getAvailableEnginesSnapshot();
    res.json({
      ok: true,
      engines,
      sessions,
      memories,
      skills,
      mcpServers,
      artifacts,
    });
  });

  // ---------------- Sessions & Messages ----------------

  app.get('/api/sovereign-ai/sessions', (req, res) => {
    const ownerId = resolveOwner(req);
    res.json({ ok: true, sessions: sovereignDb.listSessions(ownerId, 60) });
  });

  app.post('/api/sovereign-ai/sessions', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const session = sovereignDb.createSession(ownerId, {
      title: typeof body.title === 'string' ? body.title : undefined,
      mode: body.mode as SovereignMode | undefined,
      enginePref: body.enginePref as EnginePreference | undefined,
    });
    res.status(201).json({ ok: true, session });
  });

  app.get('/api/sovereign-ai/sessions/:id', (req, res) => {
    const ownerId = resolveOwner(req);
    const session = sovereignDb.getSession(ownerId, String(req.params.id || ''));
    if (!session) return res.status(404).json({ ok: false, error: '会话不存在' });
    const messages = sovereignDb.listMessages(ownerId, session.id, 150);
    const artifacts = sovereignDb.listArtifacts(ownerId, { sessionId: session.id, limit: 60 });
    res.json({ ok: true, session, messages, artifacts });
  });

  app.patch('/api/sovereign-ai/sessions/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = sovereignDb.updateSession(ownerId, String(req.params.id || ''), {
      title: typeof body.title === 'string' ? body.title : undefined,
      mode: body.mode as SovereignMode | undefined,
      enginePref: body.enginePref as EnginePreference | undefined,
      pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
    });
    if (!updated) return res.status(404).json({ ok: false, error: '会话不存在' });
    res.json({ ok: true, session: updated });
  });

  app.delete('/api/sovereign-ai/sessions/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const deleted = sovereignDb.deleteSession(ownerId, String(req.params.id || ''));
    res.json({ ok: true, deleted });
  });

  // ---------------- Flagship Streaming Chat & Research ----------------

  app.post('/api/sovereign-ai/chat/stream', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return res.status(400).json({ ok: false, error: '请输入指令或问题' });
    }

    const mode: SovereignMode = ['auto', 'think', 'research', 'sandbox', 'ecosystem'].includes(body.mode)
      ? body.mode
      : 'auto';
    const enginePref: EnginePreference = ['auto', 'gemini', 'own_gateway'].includes(body.enginePref)
      ? body.enginePref
      : 'auto';
    const collaborativePlan = body.collaborativePlan === true && mode === 'research';
    const attachments: UploadedAttachment[] = Array.isArray(body.attachments)
      ? body.attachments.slice(0, 4).map((a: any) => ({
          name: String(a?.name || 'file').slice(0, 120),
          mimeType: String(a?.mimeType || 'text/plain').slice(0, 80),
          base64Data: typeof a?.base64Data === 'string' ? a.base64Data.slice(0, 12_000_000) : undefined,
          textContent: typeof a?.textContent === 'string' ? a.textContent.slice(0, 40_000) : undefined,
        }))
      : [];

    initSse(res);
    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.on('aborted', onDisconnect);
    res.on('close', onDisconnect);

    try {
      if (collaborativePlan) {
        let session = typeof body.sessionId === 'string' ? sovereignDb.getSession(ownerId, body.sessionId) : null;
        if (!session) {
          session = sovereignDb.createSession(ownerId, {
            title: prompt.slice(0, 36),
            mode: 'research',
            enginePref,
          });
        }
        await generateCollaborativeResearchPlan({
          ownerId,
          sessionId: session.id,
          topic: prompt,
          emit: (ev) => sendSse(res, ev),
        });
      } else {
        await runSovereignTurn({
          ownerId,
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
          prompt,
          mode,
          enginePref,
          attachments,
          artifactId: typeof body.artifactId === 'string' ? body.artifactId : undefined,
          emit: (ev) => sendSse(res, ev),
          signal: abortController.signal,
        });
      }
    } catch (err) {
      sendSse(res, {
        type: 'error',
        message: err instanceof Error ? err.message : '执行过程中出现异常，请重试。',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  app.post('/api/sovereign-ai/research/execute', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
    const angles: string[] = Array.isArray(body.angles)
      ? body.angles.map((a: unknown) => String(a || '').trim()).filter(Boolean).slice(0, 8)
      : [];
    const enginePref: EnginePreference = ['auto', 'gemini', 'own_gateway'].includes(body.enginePref)
      ? body.enginePref
      : 'auto';

    if (!sessionId || !topic) {
      return res.status(400).json({ ok: false, error: '缺少研究会话或课题参数' });
    }
    const session = sovereignDb.getSession(ownerId, sessionId);
    if (!session) return res.status(404).json({ ok: false, error: '会话不存在' });

    if (messageId) {
      const msg = sovereignDb.listMessages(ownerId, sessionId).find((m) => m.id === messageId);
      if (msg?.researchPlan) {
        sovereignDb.updateMessage(ownerId, messageId, {
          researchPlan: {
            ...msg.researchPlan,
            objective: objective || msg.researchPlan.objective,
            angles: angles.length > 0 ? angles : msg.researchPlan.angles,
            approved: true,
            executed: true,
          },
        });
      }
    }

    initSse(res);
    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.on('aborted', onDisconnect);
    res.on('close', onDisconnect);

    const compiledPrompt = [
      `请严格按照已批准的深度研究规划执行全网检索与交叉核验：`,
      `研究课题：${topic}`,
      objective ? `核心目标：${objective}` : '',
      angles.length > 0 ? `必查维度：\n${angles.map((a, i) => `${i + 1}. ${a}`).join('\n')}` : '',
      `交付要求：先在对话中给出精炼的核心发现摘要，同时调用 publish_artifact(kind="markdown_report") 发布一份结构严谨、含对比表格、数据证据与 [1][2] 权威来源引用的完整深度研报。`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      await runSovereignTurn({
        ownerId,
        sessionId,
        prompt: compiledPrompt,
        mode: 'research',
        enginePref,
        skipUserMessageSave: true,
        emit: (ev) => sendSse(res, ev),
        signal: abortController.signal,
      });
    } catch (err) {
      sendSse(res, {
        type: 'error',
        message: err instanceof Error ? err.message : '深度研究执行失败，请重试。',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // ---------------- Human-in-the-Loop (HITL) Approval Resolution ----------------

  app.post('/api/sovereign-ai/approvals/:id/resolve', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const approvalId = String(req.params.id || '');
    const approved = req.body?.approved === true;
    const existing = sovereignDb.getApproval(ownerId, approvalId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: '审批记录不存在或无权操作' });
    }
    if (existing.status !== 'pending') {
      return res.status(409).json({ ok: false, error: '该审批已处理完成' });
    }

    const resolved = sovereignDb.resolveApproval(ownerId, approvalId, approved ? 'approved' : 'rejected');
    if (!resolved) {
      return res.status(409).json({ ok: false, error: '审批状态更新冲突' });
    }

    initSse(res);
    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.on('aborted', onDisconnect);
    res.on('close', onDisconnect);

    try {
      const session = sovereignDb.getSession(ownerId, existing.sessionId);
      await runSovereignTurn({
        ownerId,
        sessionId: existing.sessionId,
        prompt: '',
        mode: session?.mode || 'auto',
        enginePref: session?.enginePref || 'auto',
        skipUserMessageSave: true,
        resumeApproval: { approval: resolved, approved },
        emit: (ev) => sendSse(res, ev),
        signal: abortController.signal,
      });
    } catch (err) {
      sendSse(res, {
        type: 'error',
        message: err instanceof Error ? err.message : '恢复执行失败，请重试。',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // ---------------- Artifacts Vault ----------------

  app.get('/api/sovereign-ai/artifacts', (req, res) => {
    const ownerId = resolveOwner(req);
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
    res.json({ ok: true, artifacts: sovereignDb.listArtifacts(ownerId, { sessionId, limit: 80 }) });
  });

  app.delete('/api/sovereign-ai/artifacts/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    res.json({ ok: true, deleted: sovereignDb.deleteArtifact(ownerId, String(req.params.id || '')) });
  });

  // ---------------- Long-Term Memory Ledger ----------------

  app.get('/api/sovereign-ai/memories', (req, res) => {
    const ownerId = resolveOwner(req);
    res.json({ ok: true, memories: sovereignDb.listMemories(ownerId, { limit: 150 }) });
  });

  app.post('/api/sovereign-ai/memories', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
    if (summary.length < 3) return res.status(400).json({ ok: false, error: '记忆内容过短' });
    const category: MemoryCategory = ['preference', 'fact', 'project', 'learning', 'workflow'].includes(body.category)
      ? body.category
      : 'preference';
    const { record } = sovereignDb.upsertMemory({
      ownerId,
      category,
      summary,
      keywords: typeof body.keywords === 'string' ? body.keywords : '',
    });
    res.status(201).json({ ok: true, memory: record });
  });

  app.patch('/api/sovereign-ai/memories/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = sovereignDb.updateMemory(ownerId, String(req.params.id || ''), {
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      category: ['preference', 'fact', 'project', 'learning', 'workflow'].includes(body.category)
        ? body.category
        : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    });
    if (!updated) return res.status(404).json({ ok: false, error: '记忆条目不存在' });
    res.json({ ok: true, memory: updated });
  });

  app.delete('/api/sovereign-ai/memories/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    res.json({ ok: true, deleted: sovereignDb.deleteMemory(ownerId, String(req.params.id || '')) });
  });

  // ---------------- Self-Evolved Skills ----------------

  app.get('/api/sovereign-ai/skills', (req, res) => {
    const ownerId = resolveOwner(req);
    res.json({ ok: true, skills: sovereignDb.listSkills(ownerId) });
  });

  app.post('/api/sovereign-ai/skills', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
    const systemDirective = typeof body.systemDirective === 'string' ? body.systemDirective.trim() : '';
    if (!name || !systemDirective) {
      return res.status(400).json({ ok: false, error: '技能名称和执行指令不能为空' });
    }
    const skill = sovereignDb.upsertSkill({
      ownerId,
      slug: slug || name,
      name,
      description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : name,
      triggerHint: typeof body.triggerHint === 'string' ? body.triggerHint : '',
      systemDirective,
      tools: Array.isArray(body.tools) ? body.tools.map((t: unknown) => String(t)) : [],
      requiresApproval: body.requiresApproval === true,
      status: 'active',
    });
    res.status(201).json({ ok: true, skill });
  });

  app.patch('/api/sovereign-ai/skills/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const status = req.body?.status as SkillStatus;
    if (!['active', 'proposed', 'disabled'].includes(status)) {
      return res.status(400).json({ ok: false, error: '无效的技能状态' });
    }
    const updated = sovereignDb.updateSkillStatus(ownerId, String(req.params.id || ''), status);
    if (!updated) return res.status(404).json({ ok: false, error: '技能不存在' });
    res.json({ ok: true, skill: updated });
  });

  app.delete('/api/sovereign-ai/skills/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    res.json({ ok: true, deleted: sovereignDb.deleteSkill(ownerId, String(req.params.id || '')) });
  });

  // ---------------- External MCP Servers ----------------

  app.get('/api/sovereign-ai/mcp', (req, res) => {
    const ownerId = resolveOwner(req);
    res.json({ ok: true, mcpServers: sovereignDb.listMcpServers(ownerId) });
  });

  app.post('/api/sovereign-ai/mcp', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!name || !url) return res.status(400).json({ ok: false, error: '请填写 MCP 服务名称与 HTTPS 地址' });
    try {
      await assertSafePublicUrl(url);
    } catch (err) {
      return res.status(400).json({ ok: false, error: `地址安全校验未通过：${err instanceof Error ? err.message : 'invalid_url'}` });
    }
    const authHeaderName = typeof body.authHeaderName === 'string' ? body.authHeaderName : 'Authorization';
    const authSecret = typeof body.authSecret === 'string' ? body.authSecret : '';
    const probe = await discoverExternalMcpTools({ url, authHeaderName, authSecret });
    const server = sovereignDb.createMcpServer({
      ownerId,
      name,
      url,
      authHeaderName,
      authSecret,
      tools: probe.ok ? probe.tools : [],
    });
    res.status(201).json({
      ok: true,
      server,
      discoveredToolsCount: probe.tools.length,
      probeWarning: probe.ok ? undefined : probe.error,
    });
  });

  app.post('/api/sovereign-ai/mcp/:id/discover', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    const server = sovereignDb.getMcpServerWithSecret(ownerId, String(req.params.id || ''));
    if (!server) return res.status(404).json({ ok: false, error: 'MCP 服务不存在' });
    const probe = await discoverExternalMcpTools({
      url: server.url,
      authHeaderName: server.authHeaderName,
      authSecret: server.authSecret,
    });
    if (!probe.ok) {
      return res.status(502).json({ ok: false, error: probe.error || '拉取 MCP 工具清单失败' });
    }
    const updated = sovereignDb.updateMcpServer(ownerId, server.id, { tools: probe.tools });
    res.json({ ok: true, server: updated, toolsCount: probe.tools.length });
  });

  app.delete('/api/sovereign-ai/mcp/:id', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const ownerId = resolveOwner(req);
    res.json({ ok: true, deleted: sovereignDb.deleteMcpServer(ownerId, String(req.params.id || '')) });
  });

  // ---------------- Studio Speech & Transcription (v1beta, free tier) ----------------

  app.post('/api/sovereign-ai/tts', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    const voice = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(req.body?.voice) ? req.body.voice : 'Kore';
    if (!text) return res.status(400).json({ ok: false, error: '朗读文本不能为空' });

    const audioAi = getGeminiBetaClient();
    if (!audioAi) {
      return res.status(503).json({ ok: false, error: '语音合成引擎尚未配置密钥' });
    }
    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [{ type: 'speech_metadata', style: 'Calm, articulate, editorial Chinese/bilingual studio voice' }],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ voice }],
        },
      } as any);
      const audio = interaction.output_audio;
      if (!audio?.data) {
        return res.status(502).json({ ok: false, error: '语音模型未返回音频数据' });
      }
      const wavBuffer = Buffer.from(audio.data, 'base64');
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(wavBuffer.length));
      res.send(wavBuffer);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : '语音合成失败',
      });
    }
  });

  app.post('/api/sovereign-ai/transcribe', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const base64Audio = typeof req.body?.base64Audio === 'string' ? req.body.base64Audio.trim() : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
    if (!base64Audio) return res.status(400).json({ ok: false, error: '音频数据不能为空' });

    const audioAi = getGeminiBetaClient();
    if (!audioAi) {
      return res.status(503).json({ ok: false, error: '语音转写引擎尚未配置密钥' });
    }
    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          { type: 'audio', data: base64Audio, mime_type: mimeType },
          { type: 'text', text: '准确转写这段语音内容，直接输出纯文本，不要添加多余解释。' },
        ],
      } as any);
      res.json({ ok: true, text: (interaction.output_text || '').trim() });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : '语音转写失败',
      });
    }
  });
}

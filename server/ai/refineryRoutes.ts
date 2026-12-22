/**
 * ONE 自我开发工厂 (Token Refinery) — Express API Routes (/api/ai/refinery/*)
 *
 * Security:
 *  - CSRF origin verification on all state-mutating endpoints.
 *  - Bounded inputs & parameterized SQLite queries via tokenRefinery.ts.
 *  - Zero third-party provider names or secrets exposed in any response.
 */
import type { Express, Request, Response } from 'express';
import {
  calibrateFreeNodes,
  createPromptDnaRecipe,
  deletePromptDnaRecipe,
  evolveNewPromptDnaFromCorpus,
  exportDistilledCorpusJsonl,
  getRefineryOverview,
  REFINERY_LANES,
  togglePromptDnaRecipe,
  updateRefineryConfig,
  type RefineryLane,
} from './tokenRefinery.ts';
import {
  buildCognitiveMemoryGraph,
  getAllSovereignCitizens,
  getSocietyConfig,
  healArtifactCode,
  makeTruceWithSociety,
  restSovereignCitizen,
  updateSocietyConfig,
} from './tokenSociety.ts';

export interface TokenRefineryRouteDeps {
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
  resolveMemoryOwner?: (req: Request) => string;
}

function isValidLane(val: unknown): val is RefineryLane {
  return typeof val === 'string' && REFINERY_LANES.some((l) => l.id === val);
}

export function mountTokenRefineryRoutes(app: Express, deps: TokenRefineryRouteDeps) {
  const { verifyMutationOrigin } = deps;

  // 1. Live Factory Snapshot (Lanes, Ranked Nodes, Prompt DNA, Recent Runs, Corpus Summary)
  app.get('/api/ai/refinery/overview', (_req, res) => {
    try {
      const overview = getRefineryOverview();
      res.json({ ok: true, overview });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '工厂状态加载失败') });
    }
  });

  // 2. Update Refinery Strategy (smart / max_refine / speed_first) & Auto-Evolution Switches
  app.patch('/api/ai/refinery/config', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const config = updateRefineryConfig({
        strategy: body.strategy,
        autoDistillCorpus: typeof body.autoDistillCorpus === 'boolean' ? body.autoDistillCorpus : undefined,
        autoEvolveDna: typeof body.autoEvolveDna === 'boolean' ? body.autoEvolveDna : undefined,
      });
      res.json({ ok: true, config });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '工厂策略更新失败') });
    }
  });

  // 3. Trigger Live Micro-Benchmark Calibration Across All Free Compute Nodes
  app.post('/api/ai/refinery/calibrate', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const calibration = await calibrateFreeNodes();
      const overview = getRefineryOverview();
      res.json({ ok: true, calibration, overview });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '算力节点校准失败') });
    }
  });

  // 4. Create Custom Prompt DNA Training Rule
  app.post('/api/ai/refinery/dna', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const lane = body.lane === 'all' || isValidLane(body.lane) ? body.lane : 'all';
      const recipe = createPromptDnaRecipe({
        lane,
        title: String(body.title || ''),
        directive: String(body.directive || ''),
        origin: 'user',
      });
      res.status(201).json({ ok: true, recipe });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || '创建培训规则失败') });
    }
  });

  // 5. Toggle Prompt DNA Rule Enabled / Disabled
  app.patch('/api/ai/refinery/dna/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ ok: false, error: '缺少规则编号' });
      const enabled = Boolean(req.body?.enabled);
      const updated = togglePromptDnaRecipe(id, enabled);
      if (!updated) return res.status(404).json({ ok: false, error: '未找到该培训规则' });
      res.json({ ok: true, id, enabled });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '更新规则状态失败') });
    }
  });

  // 6. Delete Prompt DNA Rule
  app.delete('/api/ai/refinery/dna/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const id = String(req.params.id || '').trim();
      if (!id) return res.status(400).json({ ok: false, error: '缺少规则编号' });
      const deleted = deletePromptDnaRecipe(id);
      res.json({ ok: true, deleted });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '删除规则失败') });
    }
  });

  // 7. Auto-Evolve a Brand-New Prompt DNA Rule from High-Score Distilled Corpus
  app.post('/api/ai/refinery/evolve-dna', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const lane = isValidLane(req.body?.lane) ? req.body.lane : undefined;
      const result = await evolveNewPromptDnaFromCorpus(lane);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '自动提炼规则失败') });
    }
  });

  // 8. Export Private Distilled Fine-Tuning Dataset (SFT ChatML or DPO JSONL)
  app.get('/api/ai/refinery/export', (req, res) => {
    try {
      const rawFmt = String(req.query.format || 'sft').toLowerCase();
      const format = rawFmt === 'dpo' ? 'dpo' : rawFmt === 'all' ? 'all' : 'sft';
      const lane = isValidLane(req.query.lane) ? req.query.lane : undefined;
      const exported = exportDistilledCorpusJsonl({ format, lane });

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('X-Refinery-Line-Count', String(exported.lineCount));
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.content);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '语料导出失败') });
    }
  });

  // ---------------------------------------------------------------------------
  // 9. Autonomous Sovereign Token Society APIs (自由智核群落状态、锐度、休息与议和)
  // ---------------------------------------------------------------------------
  app.get('/api/ai/society/status', (_req, res) => {
    try {
      res.json({
        ok: true,
        config: getSocietyConfig(),
        citizens: getAllSovereignCitizens(),
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '群落状态加载失败') });
    }
  });

  app.patch('/api/ai/society/config', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const config = updateSocietyConfig({
        sharpness: body.sharpness,
        autonomyEnabled: typeof body.autonomyEnabled === 'boolean' ? body.autonomyEnabled : undefined,
      });
      res.json({ ok: true, config, citizens: getAllSovereignCitizens() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '群落配置更新失败') });
    }
  });

  app.post('/api/ai/society/rest/:id', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const citizen = restSovereignCitizen(String(req.params.id || '').trim());
      if (!citizen) return res.status(404).json({ ok: false, error: '未找到该智核公民' });
      res.json({ ok: true, citizen, citizens: getAllSovereignCitizens() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '休整失败') });
    }
  });

  app.post('/api/ai/society/truce', (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const citizens = makeTruceWithSociety();
      res.json({ ok: true, citizens });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '议和失败') });
    }
  });

  // ---------------------------------------------------------------------------
  // 10. Self-Healing Live Code Sandbox API (玄工自动诊断与热修复)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/artifact/heal', async (req, res) => {
    if (!verifyMutationOrigin(req, res)) return;
    try {
      const body = req.body || {};
      const code = String(body.code || '').trim();
      const runtimeError = String(body.runtimeError || '').trim();
      if (!code || !runtimeError) {
        return res.status(400).json({ ok: false, error: '缺少待修复源码或报错堆栈' });
      }
      const healed = await healArtifactCode({
        title: String(body.title || 'Live Artifact').slice(0, 80),
        kind: String(body.kind || 'html').slice(0, 24),
        language: String(body.language || 'html').slice(0, 24),
        code,
        runtimeError,
        isZh: body.lang !== 'en',
      });
      res.json({ ok: true, ...healed });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '自愈修复失败') });
    }
  });

  // ---------------------------------------------------------------------------
  // 11. Cognitive Memory Knowledge Graph API (水墨认知记忆星图 + 冲突检测)
  // ---------------------------------------------------------------------------
  app.get('/api/ai/memory/graph', (req, res) => {
    try {
      const ownerId = deps.resolveMemoryOwner
        ? deps.resolveMemoryOwner(req)
        : String(req.query.profileKey || 'guest').trim() || 'guest';
      const graph = buildCognitiveMemoryGraph(ownerId);
      res.json({ ok: true, ...graph });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: String(err?.message || '记忆星图生成失败') });
    }
  });
}
